import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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
  sub_id?: string;
  action?: "lookup" | "refresh" | "resolve";
}

interface ScrapedMetadata {
  title: string | null;
  image_url: string | null;
  price: number | null;
  shop_name: string | null;
  sold_count?: number | null;
  rating_star?: number | null;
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

function sanitizeSubId(rawSubId?: string, fallback = "user_lookup"): string {
  if (!rawSubId || typeof rawSubId !== "string") return fallback;
  const cleaned = rawSubId
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .split("-")
    .map((part) => part.trim().replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, ""))
    .filter(Boolean)
    .slice(0, 5)
    .join("-");
  return cleaned || fallback;
}

function buildAnRedirUrl(cleanUrl: string, affiliateId: string, subId = "user_lookup"): string {
  const safeSubId = sanitizeSubId(subId, "user_lookup");
  const cleanAffId = (affiliateId || "").trim();
  if (!cleanAffId || cleanAffId === "THAY_AFFILIATE_ID_CUA_BAN_VAO_DAY") {
    return cleanUrl;
  }
  return `https://s.shopee.vn/an_redir?origin_link=${encodeURIComponent(cleanUrl)}&affiliate_id=${encodeURIComponent(cleanAffId)}&sub_id=${encodeURIComponent(safeSubId)}`;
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

function extractTitleFromSlug(rawUrl: string): string | null {
  const match = rawUrl.match(/shopee\.vn\/([^/?#]+)-i\.\d+\.\d+/i);
  if (!match || !match[1]) return null;
  let slug = match[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // ignore malformed percent encoding
  }
  const words = slug
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words || /^product$/i.test(words)) return null;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function parseNumericPrice(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(String(val).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(num) || num <= 0) return null;
  const normalized = num >= 100_000_000 ? num / 100_000 : num;
  return Math.round(normalized);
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

async function resolveShopeeUrl(
  inputUrl: string,
): Promise<{ cleanUrl: string; shopId: number; itemId: number; slugTitle: string | null }> {
  let currentUrl = inputUrl.trim();
  if (!/^https?:\/\//i.test(currentUrl)) {
    currentUrl = `https://${currentUrl}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(currentUrl);
  } catch {
    throw new Error("Đường dẫn không hợp lệ. Vui lòng dán link sản phẩm Shopee Việt Nam.");
  }

  if (!isAllowedShopeeHost(parsed.hostname)) {
    throw new Error("Chỉ hỗ trợ link thuộc Shopee Việt Nam (shopee.vn, s.shopee.vn, shp.ee, vn.shp.ee).");
  }

  const nestedOrigin = parsed.searchParams.get("origin_link");
  if (nestedOrigin) {
    const decodedOrigin = decodeURIComponent(nestedOrigin);
    const nestedIds = extractShopAndItemId(decodedOrigin);
    if (nestedIds) {
      return {
        cleanUrl: `https://shopee.vn/product/${nestedIds.shopId}/${nestedIds.itemId}`,
        slugTitle: extractTitleFromSlug(decodedOrigin),
        ...nestedIds,
      };
    }
  }

  const directIds = extractShopAndItemId(currentUrl);
  if (directIds) {
    return {
      cleanUrl: `https://shopee.vn/product/${directIds.shopId}/${directIds.itemId}`,
      slugTitle: extractTitleFromSlug(currentUrl),
      ...directIds,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(currentUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "vi-VN,vi;q=0.9",
      },
    });

    if (res.url) {
      const finalParsed = new URL(res.url);
      if (!isAllowedShopeeHost(finalParsed.hostname)) {
        throw new Error(`Link chuyển hướng tới domain không hợp lệ: ${finalParsed.hostname}`);
      }
      const maybeRedir = finalParsed.searchParams.get("redir") ?? finalParsed.searchParams.get("origin_link");
      if (maybeRedir) {
        const decodedRedir = decodeURIComponent(maybeRedir);
        const idsFromRedir = extractShopAndItemId(decodedRedir);
        if (idsFromRedir) {
          return {
            cleanUrl: `https://shopee.vn/product/${idsFromRedir.shopId}/${idsFromRedir.itemId}`,
            slugTitle: extractTitleFromSlug(decodedRedir),
            ...idsFromRedir,
          };
        }
      }
      const idsFromUrl = extractShopAndItemId(res.url);
      if (idsFromUrl) {
        return {
          cleanUrl: `https://shopee.vn/product/${idsFromUrl.shopId}/${idsFromUrl.itemId}`,
          slugTitle: extractTitleFromSlug(res.url),
          ...idsFromUrl,
        };
      }
    }

    const html = await res.text();
    const idsFromHtml = extractShopAndItemId(html);
    if (idsFromHtml) {
      return {
        cleanUrl: `https://shopee.vn/product/${idsFromHtml.shopId}/${idsFromHtml.itemId}`,
        slugTitle: extractTitleFromSlug(html),
        ...idsFromHtml,
      };
    }
  } finally {
    clearTimeout(timeout);
  }

  throw new Error(
    "Không tách được shop_id và item_id từ link Shopee này. Hãy copy trực tiếp link từ trang sản phẩm Shopee.",
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function extractMetadataFromHtml(html: string): ScrapedMetadata {
  let title: string | null = null;
  let imageUrl: string | null = null;
  let price: number | null = null;
  let shopName: string | null = null;

  const ldMatches = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of ldMatches) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item?.["@type"] === "Product") {
          if (item.name && !title) title = String(item.name).trim();
          if (item.image && !imageUrl) {
            imageUrl = Array.isArray(item.image) ? String(item.image[0]) : String(item.image);
          }
          const offers = item.offers;
          const rawPrice = offers?.lowPrice ?? offers?.price ?? offers?.highPrice;
          const p = parseNumericPrice(rawPrice);
          if (p && !price) price = p;
          if (item.brand?.name && !shopName) shopName = String(item.brand.name).trim();
        }
      }
    } catch {
      // ignore
    }
  }

  const getMeta = (prop: string): string | null => {
    const regex1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i");
    const regex2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, "i");
    const m = html.match(regex1) ?? html.match(regex2);
    return m ? decodeHtmlEntities(m[1]) : null;
  };

  if (!title) {
    const ogTitle = getMeta("og:title");
    if (ogTitle && !/shopee việt nam|đăng nhập|login/i.test(ogTitle)) {
      title = ogTitle.replace(/\s*\|\s*Shopee Việt Nam$/i, "").trim();
    }
  }
  if (!imageUrl) {
    const ogImg = getMeta("og:image");
    if (ogImg && /^https?:\/\//i.test(ogImg)) imageUrl = ogImg;
  }
  if (!price) {
    price = parseNumericPrice(getMeta("product:price:amount"));
  }

  return { title, image_url: imageUrl, price, shop_name: shopName };
}

async function tryFetchBasicMetadata(
  cleanUrl: string,
  shopId: number,
  itemId: number,
): Promise<ScrapedMetadata> {
  const empty: ScrapedMetadata = { title: null, image_url: null, price: null, shop_name: null };
  const thirdPartyTemplate = (
    Deno.env.get("THIRD_PARTY_SCRAPER_URL") ??
    Deno.env.get("SCRAPER_API_URL") ??
    ""
  ).trim();

  let targetUrl = cleanUrl;
  if (thirdPartyTemplate) {
    if (
      thirdPartyTemplate.includes("{shop_id}") ||
      thirdPartyTemplate.includes("{item_id}") ||
      thirdPartyTemplate.includes("{url}")
    ) {
      targetUrl = thirdPartyTemplate
        .replace(/\{shop_id\}/g, String(shopId))
        .replace(/\{item_id\}/g, String(itemId))
        .replace(/\{url\}/g, encodeURIComponent(cleanUrl));
    } else {
      const sep = thirdPartyTemplate.includes("?") ? "&" : "?";
      targetUrl = `${thirdPartyTemplate}${sep}shop_id=${shopId}&item_id=${itemId}&url=${encodeURIComponent(cleanUrl)}`;
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(targetUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "vi-VN,vi;q=0.9",
      },
    });

    if (!res.ok) return empty;
    const contentType = res.headers.get("content-type") ?? "";

    if (contentType.includes("application/json")) {
      const json = await res.json();
      const item = json?.data?.item ?? json?.item ?? json?.data ?? json;
      const imageHash = item?.image;
      const resolvedImage =
        item?.image_url ||
        (typeof imageHash === "string" && !imageHash.startsWith("http")
          ? `https://down-vn.img.susercontent.com/file/${imageHash}`
          : imageHash) ||
        null;

      return {
        title: item?.title || item?.name || json?.title || null,
        image_url: resolvedImage,
        price: parseNumericPrice(item?.current_price ?? item?.price_min ?? item?.price ?? json?.price),
        shop_name: item?.shop_name || json?.shop_name || null,
        sold_count: Number(item?.historical_sold ?? item?.sold ?? item?.sold_count ?? 0) || null,
        rating_star: Number(item?.item_rating?.rating_star ?? item?.rating_star ?? item?.rating ?? 0) || null,
      };
    }

    const html = await res.text();
    return extractMetadataFromHtml(html);
  } catch (err) {
    console.warn("Metadata scrape skipped/blocked:", err instanceof Error ? err.message : err);
    return empty;
  } finally {
    clearTimeout(timeout);
  }
}

async function getShopeeAffiliateId(adminClient: ReturnType<typeof createClient>): Promise<string> {
  const { data } = await adminClient
    .from("app_settings")
    .select("value")
    .eq("key", "shopee_affiliate_id")
    .maybeSingle();
  return (data?.value ?? "").trim();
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

    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: "Thiếu cấu hình SUPABASE_URL hoặc Service Key trên server." }, 500);
    }

    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = (await req.json()) as CheckProductLinkRequest;
    const action = body?.action === "refresh" ? "refresh" : body?.action === "resolve" ? "resolve" : "lookup";

    if (action === "resolve") {
      if (!body?.url || typeof body.url !== "string") {
        return jsonResponse({ error: "Vui lòng nhập URL Shopee hợp lệ." }, 400);
      }
      const { cleanUrl, shopId, itemId, slugTitle } = await resolveShopeeUrl(body.url);
      const affiliateId = await getShopeeAffiliateId(adminClient);
      const subId = sanitizeSubId(body.sub_id, "admin");
      const affiliateUrl = buildAnRedirUrl(cleanUrl, affiliateId, subId);

      return jsonResponse({
        success: true,
        shop_id: shopId,
        item_id: itemId,
        slug_title: slugTitle,
        clean_url: cleanUrl,
        affiliate_id: affiliateId,
        sub_id: subId,
        affiliate_url: affiliateUrl,
      });
    }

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
      if (lastSyncedMs > 0 && existing.current_price > 0 && elapsedMs < REFRESH_COOLDOWN_MS) {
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

      const meta = await tryFetchBasicMetadata(existing.original_url, existing.shop_id, existing.item_id);
      if (!meta.price) {
        const { data: history } = await adminClient
          .from("price_history")
          .select("id, price, original_price, recorded_at")
          .eq("product_id", existing.id)
          .order("recorded_at", { ascending: true });

        return jsonResponse({
          success: true,
          rate_limited: false,
          refreshed: false,
          message: "Shopee đang hạn chế truy cập từ server. Giá sẽ được cập nhật ở phiên đồng bộ kế tiếp.",
          product: existing,
          price_history: history ?? [],
        });
      }

      await adminClient
        .from("products")
        .update({
          title: meta.title || existing.title,
          image_url: meta.image_url || existing.image_url,
          shop_name: meta.shop_name || existing.shop_name,
          sold_count: meta.sold_count ?? existing.sold_count,
          rating_star: meta.rating_star ?? existing.rating_star,
          last_synced_at: new Date().toISOString(),
        })
        .eq("id", existing.id);

      await adminClient.from("price_history").insert({
        product_id: existing.id,
        price: meta.price,
      });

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
        product: updatedProduct ?? existing,
        price_history: history ?? [],
      });
    }

    if (!body?.url || typeof body.url !== "string") {
      return jsonResponse({ error: "Vui lòng dán link sản phẩm Shopee hợp lệ." }, 400);
    }

    const { cleanUrl, shopId, itemId, slugTitle } = await resolveShopeeUrl(body.url);
    const affiliateId = await getShopeeAffiliateId(adminClient);

    const { data: existing, error: lookupErr } = await adminClient
      .from("products")
      .select("*")
      .eq("item_id", itemId)
      .maybeSingle();

    if (lookupErr) throw lookupErr;

    if (existing) {
      const { error: rpcErr } = await adminClient.rpc("increment_product_view", {
        p_item_id: itemId,
        p_threshold: VIEW_ACTIVATION_THRESHOLD,
      });
      if (rpcErr) console.error("increment_product_view error:", rpcErr);

      const latestAffiliateUrl = buildAnRedirUrl(
        cleanUrl,
        affiliateId,
        existing.sub_id || existing.source || "user_lookup",
      );

      if (latestAffiliateUrl !== existing.affiliate_url) {
        await adminClient
          .from("products")
          .update({ affiliate_url: latestAffiliateUrl, original_url: cleanUrl })
          .eq("id", existing.id);
      }

      const [{ data: updatedProduct }, { data: history }] = await Promise.all([
        adminClient.from("products").select("*").eq("id", existing.id).single(),
        adminClient
          .from("price_history")
          .select("id, price, original_price, recorded_at")
          .eq("product_id", existing.id)
          .order("recorded_at", { ascending: true }),
      ]);

      const finalProd = updatedProduct ?? { ...existing, affiliate_url: latestAffiliateUrl };
      return jsonResponse({
        success: true,
        is_new: false,
        product: finalProd,
        affiliate_url: finalProd.affiliate_url,
        price_history: history ?? [],
      });
    }

    const affiliateUrl = buildAnRedirUrl(cleanUrl, affiliateId, "user_lookup");
    const meta = await tryFetchBasicMetadata(cleanUrl, shopId, itemId);

    const title = meta.title || slugTitle || `Sản phẩm Shopee #${itemId}`;
    const currentPrice = meta.price ?? 0;

    const { data: inserted, error: insertErr } = await adminClient
      .from("products")
      .insert({
        shop_id: shopId,
        item_id: itemId,
        title,
        slug: slugify(title),
        category: "Tổng hợp",
        shop_name: meta.shop_name,
        image_url: meta.image_url,
        original_url: cleanUrl,
        affiliate_url: affiliateUrl,
        sub_id: "user_lookup",
        current_price: currentPrice,
        original_price: null,
        min_price: currentPrice,
        max_price: currentPrice,
        avg_price: currentPrice,
        sold_count: meta.sold_count ?? 0,
        rating_star: meta.rating_star ?? 0,
        source: "user_lookup",
        view_count: 1,
        is_active: false,
        is_featured: false,
      })
      .select("*")
      .single();

    if (insertErr) throw insertErr;

    if (currentPrice > 0) {
      const { error: historyErr } = await adminClient.from("price_history").insert({
        product_id: inserted.id,
        price: currentPrice,
      });
      if (historyErr) throw historyErr;
    }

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
