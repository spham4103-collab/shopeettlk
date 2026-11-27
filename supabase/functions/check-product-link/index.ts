import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SHOPEE_GRAPHQL_URL = "https://open-api.affiliate.shopee.vn/graphql";
const ALLOWED_SHOPEE_HOSTS = [
  "shopee.vn",
  "www.shopee.vn",
  "vn.shp.ee",
  "shp.ee",
  "s.shopee.vn",
  "shope.ee",
];
const VIEW_ACTIVATION_THRESHOLD = 5;
const REFRESH_COOLDOWN_MS = 60 * 60 * 1000; // 1 giờ

interface CheckProductLinkRequest {
  url?: string;
  item_id?: number | string;
  action?: "lookup" | "refresh";
}

interface ShopeeProductOffer {
  itemId?: string | number;
  shopId?: string | number;
  productName?: string;
  price?: string | number;
  priceMin?: string | number;
  priceMax?: string | number;
  imageUrl?: string;
  productLink?: string;
  offerLink?: string;
  commissionRate?: string | number;
  shopName?: string;
  ratingStar?: string | number;
  sales?: string | number;
  soldCount?: string | number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function resolveServiceKey(): string {
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS") ?? "";
  if (secretKeysRaw) {
    try {
      const parsed = JSON.parse(secretKeysRaw);
      if (Array.isArray(parsed) && parsed[0]) return String(parsed[0]);
      if (parsed && typeof parsed === "object") {
        const firstVal = Object.values(parsed)[0];
        if (firstVal) return String(firstVal);
      }
    } catch {
      const firstToken = secretKeysRaw.split(",")[0]?.trim();
      if (firstToken) return firstToken;
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function isAllowedShopeeHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ALLOWED_SHOPEE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120) || "san-pham-shopee";
}

function parseNumericPrice(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(String(val).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function extractShopAndItemId(rawUrl: string): { shopId: number; itemId: number } | null {
  const matchDot = rawUrl.match(/-i\.(\d+)\.(\d+)/i);
  if (matchDot) {
    return { shopId: Number(matchDot[1]), itemId: Number(matchDot[2]) };
  }
  const matchPath = rawUrl.match(/\/product\/(\d+)\/(\d+)/i);
  if (matchPath) {
    return { shopId: Number(matchPath[1]), itemId: Number(matchPath[2]) };
  }
  try {
    const parsed = new URL(rawUrl);
    const shopIdParam = parsed.searchParams.get("shopid") ?? parsed.searchParams.get("shopId");
    const itemIdParam = parsed.searchParams.get("itemid") ?? parsed.searchParams.get("itemId");
    if (shopIdParam && itemIdParam && /^\d+$/.test(shopIdParam) && /^\d+$/.test(itemIdParam)) {
      return { shopId: Number(shopIdParam), itemId: Number(itemIdParam) };
    }
  } catch {
    // ignore
  }
  return null;
}

async function resolveShopeeUrl(inputUrl: string): Promise<{ resolvedUrl: string; shopId: number; itemId: number }> {
  let currentUrl = inputUrl.trim();
  if (!/^https?:\/\//i.test(currentUrl)) {
    currentUrl = `https://${currentUrl}`;
  }

  const parsed = new URL(currentUrl);
  if (!isAllowedShopeeHost(parsed.hostname)) {
    throw new Error("Chỉ hỗ trợ link thuộc Shopee Việt Nam (shopee.vn, s.shopee.vn, shp.ee, vn.shp.ee).");
  }

  const directIds = extractShopAndItemId(currentUrl);
  if (directIds) {
    return {
      resolvedUrl: `https://shopee.vn/product/${directIds.shopId}/${directIds.itemId}`,
      ...directIds,
    };
  }

  // Theo dõi redirect cho link ngắn (s.shopee.vn / shp.ee / vn.shp.ee)
  const res = await fetch(currentUrl, {
    method: "GET",
    redirect: "follow",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
  });

  if (res.url) {
    const finalHost = new URL(res.url).hostname;
    if (!isAllowedShopeeHost(finalHost)) {
      throw new Error(`Link chuyển hướng tới domain không hợp lệ: ${finalHost}`);
    }
    const maybeRedir = new URL(res.url).searchParams.get("redir");
    if (maybeRedir) {
      const idsFromRedir = extractShopAndItemId(decodeURIComponent(maybeRedir));
      if (idsFromRedir) {
        return {
          resolvedUrl: `https://shopee.vn/product/${idsFromRedir.shopId}/${idsFromRedir.itemId}`,
          ...idsFromRedir,
        };
      }
    }
    const idsFromUrl = extractShopAndItemId(res.url);
    if (idsFromUrl) {
      return {
        resolvedUrl: `https://shopee.vn/product/${idsFromUrl.shopId}/${idsFromUrl.itemId}`,
        ...idsFromUrl,
      };
    }
  }

  const html = await res.text();
  const idsFromHtml = extractShopAndItemId(html);
  if (idsFromHtml) {
    return {
      resolvedUrl: `https://shopee.vn/product/${idsFromHtml.shopId}/${idsFromHtml.itemId}`,
      ...idsFromHtml,
    };
  }

  throw new Error(
    "Không tách được shop_id và item_id từ link Shopee này. Hãy kiểm tra lại đường dẫn sản phẩm.",
  );
}

async function sha256Hex(message: string): Promise<string> {
  const encoded = new TextEncoder().encode(message);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function callShopeeGraphQL<T = Record<string, unknown>>(
  appId: string,
  appSecret: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const payloadStr = JSON.stringify({ query, variables });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await sha256Hex(`${appId}${timestamp}${payloadStr}${appSecret}`);

  const response = await fetch(SHOPEE_GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
    },
    body: payloadStr,
  });

  if (!response.ok) {
    throw new Error(`Shopee API HTTP ${response.status}: ${await response.text()}`);
  }

  const json = await response.json();
  if (json.errors?.length) {
    throw new Error(json.errors.map((e: { message?: string }) => e.message).join("; "));
  }
  return json.data as T;
}

async function fetchProductOffer(
  appId: string,
  appSecret: string,
  itemId: number,
  shopId: number,
): Promise<ShopeeProductOffer | null> {
  const query = `query LookupOffer($itemId: Int64, $shopId: Int64) {
    productOfferV2(itemId: $itemId, shopId: $shopId, page: 1, limit: 1) {
      nodes {
        itemId
        shopId
        productName
        priceMin
        priceMax
        imageUrl
        productLink
        offerLink
        commissionRate
        shopName
        ratingStar
        sales
      }
    }
  }`;

  try {
    const data = await callShopeeGraphQL<{ productOfferV2?: { nodes?: ShopeeProductOffer[] } }>(
      appId,
      appSecret,
      query,
      { itemId, shopId },
    );
    if (data?.productOfferV2?.nodes?.length) return data.productOfferV2.nodes[0];
  } catch (err) {
    console.warn("Primary productOfferV2 lookup failed, trying fallback:", err);
  }

  const fallbackQuery = `query LookupOfferFallback($itemId: Int64, $shopId: Int64) {
    productOfferV2(itemId: $itemId, shopId: $shopId, page: 1, limit: 1) {
      nodes {
        itemId
        shopId
        productName
        price
        priceMin
        priceMax
        imageUrl
        productLink
        offerLink
        commissionRate
        shopName
        ratingStar
        soldCount
      }
    }
  }`;
  const fallbackData = await callShopeeGraphQL<{ productOfferV2?: { nodes?: ShopeeProductOffer[] } }>(
    appId,
    appSecret,
    fallbackQuery,
    { itemId, shopId },
  );
  return fallbackData?.productOfferV2?.nodes?.[0] ?? null;
}

async function generateAffiliateShortLink(
  appId: string,
  appSecret: string,
  originUrl: string,
): Promise<string> {
  const mutation = `mutation GenUserLookupShortLink($input: ShortLinkInput!) {
    generateShortLink(input: $input) {
      shortLink
    }
  }`;
  const data = await callShopeeGraphQL<{ generateShortLink?: { shortLink?: string } }>(
    appId,
    appSecret,
    mutation,
    {
      input: {
        originUrl,
        subIds: ["user_lookup"],
      },
    },
  );
  const shortLink = data?.generateShortLink?.shortLink;
  if (!shortLink) {
    throw new Error("Không tạo được link Affiliate rút gọn từ Shopee.");
  }
  return shortLink;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = resolveServiceKey();
    const shopeeAppId = Deno.env.get("SHOPEE_APP_ID") ?? "";
    const shopeeAppSecret = Deno.env.get("SHOPEE_APP_SECRET") ?? "";

    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: "Thiếu cấu hình SUPABASE_URL hoặc Service Key trên server." }, 500);
    }

    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = (await req.json()) as CheckProductLinkRequest;
    const action = body?.action === "refresh" ? "refresh" : "lookup";

    // Mode 1: Làm mới giá trực tiếp theo item_id từ trang chi tiết (giới hạn 1 lần/giờ)
    if (action === "refresh") {
      const targetItemId = Number(body?.item_id);
      if (!Number.isFinite(targetItemId) || targetItemId <= 0) {
        return jsonResponse({ error: "Thiếu item_id hợp lệ để kiểm tra lại giá." }, 400);
      }

      const { data: existing, error: findErr } = await adminClient
        .from("products")
        .select("*")
        .eq("item_id", targetItemId)
        .maybeSingle();

      if (findErr) throw findErr;
      if (!existing) {
        return jsonResponse({ error: "Không tìm thấy sản phẩm trong hệ thống." }, 404);
      }

      const lastSyncedMs = existing.last_synced_at ? new Date(existing.last_synced_at).getTime() : 0;
      const elapsedMs = Date.now() - lastSyncedMs;
      if (lastSyncedMs > 0 && elapsedMs < REFRESH_COOLDOWN_MS) {
        const retryAfterMinutes = Math.max(1, Math.ceil((REFRESH_COOLDOWN_MS - elapsedMs) / 60000));
        const { data: history } = await adminClient
          .from("price_history")
          .select("id, price, original_price, recorded_at")
          .eq("product_id", existing.id)
          .order("recorded_at", { ascending: true });

        return jsonResponse({
          success: true,
          rate_limited: true,
          retry_after_minutes: retryAfterMinutes,
          message: `Sản phẩm vừa được cập nhật gần đây. Vui lòng thử lại sau ${retryAfterMinutes} phút.`,
          product: existing,
          price_history: history ?? [],
        });
      }

      if (!shopeeAppId || !shopeeAppSecret) {
        return jsonResponse(
          { error: "Chưa cấu hình SHOPEE_APP_ID / SHOPEE_APP_SECRET để làm mới giá từ Shopee API." },
          503,
        );
      }

      const offer = await fetchProductOffer(shopeeAppId, shopeeAppSecret, existing.item_id, existing.shop_id);
      if (!offer) {
        return jsonResponse({ error: "Không lấy được dữ liệu mới từ Shopee Affiliate API." }, 422);
      }

      const newPrice = parseNumericPrice(offer.priceMin ?? offer.price);
      if (newPrice === null) {
        return jsonResponse({ error: "Giá mới trả về từ Shopee không hợp lệ." }, 422);
      }

      const maxPrice = parseNumericPrice(offer.priceMax);
      const newOriginalPrice =
        maxPrice && maxPrice > newPrice ? maxPrice : existing.original_price;

      const { error: updateMetaErr } = await adminClient
        .from("products")
        .update({
          title: offer.productName?.trim() || existing.title,
          image_url: offer.imageUrl || existing.image_url,
          shop_name: offer.shopName || existing.shop_name,
          commission_rate: Number(offer.commissionRate ?? existing.commission_rate ?? 0) || 0,
          rating_star: Number(offer.ratingStar ?? existing.rating_star ?? 0) || 0,
          sold_count: parseNumericPrice(offer.sales ?? offer.soldCount) ?? existing.sold_count ?? 0,
          last_synced_at: new Date().toISOString(),
        })
        .eq("id", existing.id);

      if (updateMetaErr) throw updateMetaErr;

      const { error: histErr } = await adminClient.from("price_history").insert({
        product_id: existing.id,
        price: newPrice,
        original_price: newOriginalPrice,
      });
      if (histErr) throw histErr;

      const [{ data: updatedProduct }, { data: history }] = await Promise.all([
        adminClient.from("products").select("*").eq("id", existing.id).single(),
        adminClient
          .from("price_history")
          .select("id, price, original_price, recorded_at")
          .eq("product_id", existing.id)
          .order("recorded_at", { ascending: true }),
      ]);

      return jsonResponse({
        success: true,
        rate_limited: false,
        refreshed: true,
        product: updatedProduct,
        price_history: history ?? [],
      });
    }

    // Mode 2: Khách dán link Shopee tra cứu trên trang chủ
    if (!body?.url || typeof body.url !== "string") {
      return jsonResponse({ error: "Vui lòng dán link sản phẩm Shopee hợp lệ." }, 400);
    }

    const { resolvedUrl, shopId, itemId } = await resolveShopeeUrl(body.url);

    // Kiểm tra Cache-first theo item_id
    const { data: existing, error: lookupErr } = await adminClient
      .from("products")
      .select("*")
      .eq("item_id", itemId)
      .maybeSingle();

    if (lookupErr) throw lookupErr;

    // Trường hợp A: Đã tồn tại trong DB -> gọi RPC increment_product_view + trả kết quả ngay
    if (existing) {
      const { error: rpcErr } = await adminClient.rpc("increment_product_view", {
        p_item_id: itemId,
        p_threshold: VIEW_ACTIVATION_THRESHOLD,
      });
      if (rpcErr) {
        console.error("increment_product_view error:", rpcErr);
      }

      const [{ data: updatedProduct }, { data: history }] = await Promise.all([
        adminClient.from("products").select("*").eq("id", existing.id).single(),
        adminClient
          .from("price_history")
          .select("id, price, original_price, recorded_at")
          .eq("product_id", existing.id)
          .order("recorded_at", { ascending: true }),
      ]);

      return jsonResponse({
        success: true,
        is_new: false,
        product: updatedProduct ?? existing,
        affiliate_url: (updatedProduct ?? existing).affiliate_url,
        price_history: history ?? [],
      });
    }

    // Trường hợp B: Sản phẩm mới chưa có trong DB -> gọi Shopee API + tạo link Affiliate
    if (!shopeeAppId || !shopeeAppSecret) {
      return jsonResponse(
        {
          error:
            "Sản phẩm chưa có sẵn trong hệ thống và server chưa cấu hình SHOPEE_APP_ID / SHOPEE_APP_SECRET để tra cứu trực tiếp từ Shopee.",
          item_id: itemId,
          shop_id: shopId,
        },
        503,
      );
    }

    const offer = await fetchProductOffer(shopeeAppId, shopeeAppSecret, itemId, shopId);
    if (!offer || !offer.productName) {
      return jsonResponse(
        {
          error:
            "Không tìm thấy thông tin sản phẩm này trên Shopee Affiliate Open API (có thể shop chưa tham gia Affiliate).",
          item_id: itemId,
          shop_id: shopId,
        },
        422,
      );
    }

    const currentPrice = parseNumericPrice(offer.priceMin ?? offer.price);
    if (currentPrice === null) {
      return jsonResponse({ error: "Không đọc được giá sản phẩm từ Shopee API." }, 422);
    }

    const maxPrice = parseNumericPrice(offer.priceMax);
    const originalPrice = maxPrice && maxPrice > currentPrice ? maxPrice : null;

    let affiliateUrl = offer.offerLink || resolvedUrl;
    try {
      affiliateUrl = await generateAffiliateShortLink(shopeeAppId, shopeeAppSecret, resolvedUrl);
    } catch (linkErr) {
      console.warn("generateShortLink fallback:", linkErr);
    }

    const { data: inserted, error: insertErr } = await adminClient
      .from("products")
      .insert({
        shop_id: shopId,
        item_id: itemId,
        title: offer.productName.trim(),
        slug: slugify(offer.productName),
        category: "Tổng hợp",
        shop_name: offer.shopName || null,
        image_url: offer.imageUrl || null,
        original_url: resolvedUrl,
        affiliate_url: affiliateUrl,
        sub_id: "user_lookup",
        current_price: currentPrice,
        original_price: originalPrice,
        min_price: currentPrice,
        max_price: currentPrice,
        avg_price: currentPrice,
        commission_rate: Number(offer.commissionRate ?? 0) || 0,
        rating_star: Number(offer.ratingStar ?? 0) || 0,
        sold_count: parseNumericPrice(offer.sales ?? offer.soldCount) ?? 0,
        source: "user_lookup",
        view_count: 1,
        is_active: false,
        is_featured: false,
      })
      .select("*")
      .single();

    if (insertErr) throw insertErr;

    const { error: historyErr } = await adminClient.from("price_history").insert({
      product_id: inserted.id,
      price: currentPrice,
      original_price: originalPrice,
    });
    if (historyErr) throw historyErr;

    const [{ data: finalProduct }, { data: history }] = await Promise.all([
      adminClient.from("products").select("*").eq("id", inserted.id).single(),
      adminClient
        .from("price_history")
        .select("id, price, original_price, recorded_at")
        .eq("product_id", inserted.id)
        .order("recorded_at", { ascending: true }),
    ]);

    return jsonResponse({
      success: true,
      is_new: true,
      product: finalProduct ?? inserted,
      affiliate_url: (finalProduct ?? inserted).affiliate_url,
      price_history: history ?? [],
    });
  } catch (err) {
    console.error("check-product-link error:", err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Không thể kiểm tra link sản phẩm." },
      400,
    );
  }
});
