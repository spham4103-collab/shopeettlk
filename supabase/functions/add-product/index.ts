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

interface AddProductRequest {
  url: string;
  category?: string;
  is_featured?: boolean;
  sub_id?: string;
  // Optional fallback fields if Shopee API doesn't return an item or during local testing
  manual_title?: string;
  manual_price?: number;
  manual_original_price?: number;
  manual_image_url?: string;
  manual_shop_name?: string;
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
  // Format 1: https://shopee.vn/<slug>-i.<shopId>.<itemId>
  const matchDot = rawUrl.match(/-i\.(\d+)\.(\d+)/i);
  if (matchDot) {
    return { shopId: Number(matchDot[1]), itemId: Number(matchDot[2]) };
  }
  // Format 2: https://shopee.vn/product/<shopId>/<itemId>
  const matchPath = rawUrl.match(/\/product\/(\d+)\/(\d+)/i);
  if (matchPath) {
    return { shopId: Number(matchPath[1]), itemId: Number(matchPath[2]) };
  }
  // Format 3: query params shopid/itemid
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

  let parsed = new URL(currentUrl);
  if (!isAllowedShopeeHost(parsed.hostname)) {
    throw new Error("Chỉ hỗ trợ URL thuộc hệ thống Shopee (shopee.vn, shp.ee, s.shopee.vn).");
  }

  // Kiểm tra trực tiếp trước nếu là link đầy đủ
  const directIds = extractShopAndItemId(currentUrl);
  if (directIds) {
    const cleanUrl = `https://shopee.vn/product/${directIds.shopId}/${directIds.itemId}`;
    return { resolvedUrl: cleanUrl, ...directIds };
  }

  // Theo dõi redirect tối đa 6 bước (xử lý link rút gọn shp.ee / s.shopee.vn)
  for (let hop = 0; hop < 6; hop++) {
    const res = await fetch(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    const location = res.headers.get("location");
    if (location) {
      const nextUrl = new URL(location, currentUrl).toString();
      const nextHost = new URL(nextUrl).hostname;
      if (!isAllowedShopeeHost(nextHost)) {
        throw new Error(`Redirect tới domain không hợp lệ: ${nextHost}`);
      }
      currentUrl = nextUrl;

      // Xử lý universal-link (?redir=...)
      const maybeRedir = new URL(currentUrl).searchParams.get("redir");
      if (maybeRedir) {
        const decodedRedir = decodeURIComponent(maybeRedir);
        const idsFromRedir = extractShopAndItemId(decodedRedir);
        if (idsFromRedir) {
          return {
            resolvedUrl: `https://shopee.vn/product/${idsFromRedir.shopId}/${idsFromRedir.itemId}`,
            ...idsFromRedir,
          };
        }
      }

      const ids = extractShopAndItemId(currentUrl);
      if (ids) {
        return {
          resolvedUrl: `https://shopee.vn/product/${ids.shopId}/${ids.itemId}`,
          ...ids,
        };
      }
      continue;
    }

    // Nếu không có header Location, thử đọc link canonical/og:url trong HTML
    if (res.ok) {
      const html = await res.text();
      const idsInHtml = extractShopAndItemId(html);
      if (idsInHtml) {
        return {
          resolvedUrl: `https://shopee.vn/product/${idsInHtml.shopId}/${idsInHtml.itemId}`,
          ...idsInHtml,
        };
      }
    }
    break;
  }

  const finalIds = extractShopAndItemId(currentUrl);
  if (!finalIds) {
    throw new Error(
      "Không tách được shopId và itemId từ link Shopee. Hãy dán link sản phẩm dạng shopee.vn/...-i.SHOP_ID.ITEM_ID hoặc link s.shopee.vn hợp lệ.",
    );
  }

  return {
    resolvedUrl: `https://shopee.vn/product/${finalIds.shopId}/${finalIds.itemId}`,
    ...finalIds,
  };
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
  const factor = `${appId}${timestamp}${payloadStr}${appSecret}`;
  const signature = await sha256Hex(factor);

  const response = await fetch(SHOPEE_GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
    },
    body: payloadStr,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Shopee API HTTP ${response.status}: ${errText}`);
  }

  const json = await response.json();
  if (json.errors?.length) {
    const msg = json.errors.map((e: { message?: string }) => e.message ?? JSON.stringify(e)).join("; ");
    throw new Error(`Shopee GraphQL Error: ${msg}`);
  }
  return json.data as T;
}

async function fetchProductOffer(
  appId: string,
  appSecret: string,
  itemId: number,
  shopId: number,
): Promise<ShopeeProductOffer | null> {
  const primaryQuery = `query GetOffer($itemId: Int64, $shopId: Int64) {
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
      primaryQuery,
      { itemId, shopId },
    );
    if (data?.productOfferV2?.nodes?.length) {
      return data.productOfferV2.nodes[0];
    }
  } catch (err) {
    console.warn("Primary productOfferV2 query failed, trying fallback field set:", err);
  }

  // Fallback nếu schema vùng dùng `price` hoặc `soldCount`
  const fallbackQuery = `query GetOfferFallback($itemId: Int64, $shopId: Int64) {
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
  subId?: string,
): Promise<string> {
  const subIds = subId && subId.trim() ? [subId.trim()] : ["web_tracker"];
  const mutation = `mutation GenShortLink($input: ShortLinkInput!) {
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
        subIds,
      },
    },
  );

  const shortLink = data?.generateShortLink?.shortLink;
  if (!shortLink) {
    throw new Error("Không nhận được shortLink từ Shopee generateShortLink.");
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
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const shopeeAppId = Deno.env.get("SHOPEE_APP_ID") ?? "";
    const shopeeAppSecret = Deno.env.get("SHOPEE_APP_SECRET") ?? "";

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      return jsonResponse({ error: "Thiếu biến môi trường Supabase trong Edge Function." }, 500);
    }

    // 1. Xác thực Admin JWT
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({ error: "Thiếu Authorization header." }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return jsonResponse({ error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." }, 401);
    }

    // Kiểm tra quyền Admin bằng chính userClient (RLS cho phép user tự đọc dòng của mình trong admin_users)
    const { data: adminRow, error: adminCheckErr } = await userClient
      .from("admin_users")
      .select("user_id")
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (adminCheckErr) {
      console.error("admin_users lookup error:", adminCheckErr);
    }

    const isAppMetaAdmin = userData.user.app_metadata?.role === "admin";
    if (!adminRow && !isAppMetaAdmin) {
      return jsonResponse({ error: "Tài khoản không có quyền Admin (chưa nằm trong public.admin_users)." }, 403);
    }

    // Dùng userClient (đã pass private.is_admin() trong RLS) để ghi products & price_history
    const dbClient = userClient;

    // 2. Parse payload
    const body = (await req.json()) as AddProductRequest;
    if (!body?.url || typeof body.url !== "string") {
      return jsonResponse({ error: "Vui lòng cung cấp URL sản phẩm Shopee." }, 400);
    }

    // 3. Giải mã URL Shopee -> shopId & itemId
    const { resolvedUrl, shopId, itemId } = await resolveShopeeUrl(body.url);

    // 4. Gọi Shopee Affiliate Open API (nếu đã cấu hình keys)
    let offer: ShopeeProductOffer | null = null;
    let affiliateUrl = resolvedUrl;

    if (shopeeAppId && shopeeAppSecret) {
      offer = await fetchProductOffer(shopeeAppId, shopeeAppSecret, itemId, shopId);
      if (offer?.offerLink) {
        affiliateUrl = offer.offerLink;
      }
      try {
        affiliateUrl = await generateAffiliateShortLink(
          shopeeAppId,
          shopeeAppSecret,
          resolvedUrl,
          body.sub_id,
        );
      } catch (linkErr) {
        console.warn("generateShortLink fallback to offerLink/resolvedUrl:", linkErr);
      }
    } else if (!body.manual_title || body.manual_price === undefined) {
      return jsonResponse(
        {
          error:
            "Chưa cấu hình SHOPEE_APP_ID / SHOPEE_APP_SECRET trong Supabase Secrets. Hãy thêm Secrets hoặc nhập thông tin thủ công.",
        },
        400,
      );
    }

    const title = (body.manual_title?.trim() || offer?.productName?.trim() || "").trim();
    const currentPrice =
      body.manual_price !== undefined
        ? parseNumericPrice(body.manual_price)
        : parseNumericPrice(offer?.priceMin ?? offer?.price);
    const maxPriceFromApi = parseNumericPrice(offer?.priceMax);
    const originalPrice =
      body.manual_original_price !== undefined
        ? parseNumericPrice(body.manual_original_price)
        : maxPriceFromApi && currentPrice && maxPriceFromApi > currentPrice
          ? maxPriceFromApi
          : null;

    if (!title || currentPrice === null) {
      return jsonResponse(
        {
          error:
            "Sản phẩm không có trong danh mục Shopee Affiliate Open API hoặc thiếu tên/giá. Hãy thử nhập thông tin thủ công bổ sung.",
          shop_id: shopId,
          item_id: itemId,
        },
        422,
      );
    }

    const category = body.category?.trim() || "Tổng hợp";
    const imageUrl = body.manual_image_url?.trim() || offer?.imageUrl || null;
    const shopName = body.manual_shop_name?.trim() || offer?.shopName || null;
    const commissionRate = Number(offer?.commissionRate ?? 0) || 0;
    const ratingStar = Number(offer?.ratingStar ?? 0) || 0;
    const soldCount = parseNumericPrice(offer?.sales ?? offer?.soldCount) ?? 0;

    // 5. Upsert sản phẩm vào bảng products
    const { data: existingProduct } = await dbClient
      .from("products")
      .select("id, min_price, max_price, avg_price")
      .eq("shop_id", shopId)
      .eq("item_id", itemId)
      .maybeSingle();

    let productId = existingProduct?.id as string | undefined;

    if (!productId) {
      const { data: inserted, error: insertError } = await dbClient
        .from("products")
        .insert({
          shop_id: shopId,
          item_id: itemId,
          title,
          slug: slugify(title),
          category,
          shop_name: shopName,
          image_url: imageUrl,
          original_url: resolvedUrl,
          affiliate_url: affiliateUrl,
          sub_id: body.sub_id?.trim() || null,
          current_price: currentPrice,
          original_price: originalPrice,
          min_price: currentPrice,
          max_price: currentPrice,
          avg_price: currentPrice,
          commission_rate: commissionRate,
          rating_star: ratingStar,
          sold_count: soldCount,
          source: "admin",
          is_featured: Boolean(body.is_featured),
          is_active: true,
        })
        .select("id")
        .single();

      if (insertError) throw insertError;
      productId = inserted.id;
    } else {
      const { error: updateError } = await dbClient
        .from("products")
        .update({
          title,
          slug: slugify(title),
          category,
          shop_name: shopName,
          image_url: imageUrl,
          original_url: resolvedUrl,
          affiliate_url: affiliateUrl,
          sub_id: body.sub_id?.trim() || null,
          commission_rate: commissionRate,
          rating_star: ratingStar,
          sold_count: soldCount,
          source: "admin",
          is_featured: Boolean(body.is_featured),
          is_active: true,
        })
        .eq("id", productId);

      if (updateError) throw updateError;
    }

    // 6. Ghi điểm giá vào price_history (trigger SQL sẽ tự cập nhật min/max/avg/discount/trend)
    const { error: historyError } = await dbClient.from("price_history").insert({
      product_id: productId,
      price: currentPrice,
      original_price: originalPrice,
    });

    if (historyError) throw historyError;

    const { data: finalProduct, error: fetchError } = await dbClient
      .from("products")
      .select("*")
      .eq("id", productId)
      .single();

    if (fetchError) throw fetchError;

    return jsonResponse({
      success: true,
      mode: existingProduct ? "updated" : "created",
      product: finalProduct,
    });
  } catch (err) {
    console.error("add-product error:", err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Lỗi không xác định khi thêm sản phẩm." },
      400,
    );
  }
});
