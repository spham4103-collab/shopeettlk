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

interface AddProductRequest {
  url: string;
  category?: string;
  is_featured?: boolean;
  sub_id?: string;
  manual_title?: string;
  manual_price?: number;
  manual_original_price?: number;
  manual_image_url?: string;
  manual_shop_name?: string;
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

function sanitizeSubId(rawSubId?: string, fallback = "admin"): string {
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

function buildAnRedirUrl(cleanUrl: string, affiliateId: string, subId = "admin"): string {
  const safeSubId = sanitizeSubId(subId, "admin");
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
    // ignore
  }
  const words = slug.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!words || /^product$/i.test(words)) return null;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function parseNumericPrice(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(String(val).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function extractShopAndItemId(rawUrl: string): { shopId: number; itemId: number } | null {
  const matchDot = rawUrl.match(/-i\.(\d+)\.(\d+)/i);
  if (matchDot) return { shopId: Number(matchDot[1]), itemId: Number(matchDot[2]) };
  const matchPath = rawUrl.match(/\/product\/(\d+)\/(\d+)/i);
  if (matchPath) return { shopId: Number(matchPath[1]), itemId: Number(matchPath[2]) };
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

async function resolveShopeeUrl(inputUrl: string): Promise<{ cleanUrl: string; shopId: number; itemId: number }> {
  let currentUrl = inputUrl.trim();
  if (!/^https?:\/\//i.test(currentUrl)) {
    currentUrl = `https://${currentUrl}`;
  }

  const parsed = new URL(currentUrl);
  if (!isAllowedShopeeHost(parsed.hostname)) {
    throw new Error("Chỉ hỗ trợ URL thuộc Shopee Việt Nam (shopee.vn, s.shopee.vn, shp.ee, vn.shp.ee).");
  }

  const nestedOrigin = parsed.searchParams.get("origin_link");
  if (nestedOrigin) {
    const ids = extractShopAndItemId(decodeURIComponent(nestedOrigin));
    if (ids) return { cleanUrl: `https://shopee.vn/product/${ids.shopId}/${ids.itemId}`, ...ids };
  }

  const directIds = extractShopAndItemId(currentUrl);
  if (directIds) {
    return { cleanUrl: `https://shopee.vn/product/${directIds.shopId}/${directIds.itemId}`, ...directIds };
  }

  const res = await fetch(currentUrl, {
    method: "GET",
    redirect: "follow",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    },
  });

  if (res.url) {
    const finalParsed = new URL(res.url);
    if (!isAllowedShopeeHost(finalParsed.hostname)) {
      throw new Error(`Redirect tới domain không hợp lệ: ${finalParsed.hostname}`);
    }
    const maybeRedir = finalParsed.searchParams.get("redir") ?? finalParsed.searchParams.get("origin_link");
    if (maybeRedir) {
      const ids = extractShopAndItemId(decodeURIComponent(maybeRedir));
      if (ids) return { cleanUrl: `https://shopee.vn/product/${ids.shopId}/${ids.itemId}`, ...ids };
    }
    const ids = extractShopAndItemId(res.url);
    if (ids) return { cleanUrl: `https://shopee.vn/product/${ids.shopId}/${ids.itemId}`, ...ids };
  }

  const html = await res.text();
  const htmlIds = extractShopAndItemId(html);
  if (htmlIds) {
    return { cleanUrl: `https://shopee.vn/product/${htmlIds.shopId}/${htmlIds.itemId}`, ...htmlIds };
  }

  throw new Error("Không tách được shop_id và item_id từ link Shopee.");
}

async function tryFetchBasicMetadata(cleanUrl: string): Promise<{
  title: string | null;
  image_url: string | null;
  price: number | null;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(cleanUrl, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "vi-VN,vi;q=0.9",
      },
    });
    if (!res.ok) return { title: null, image_url: null, price: null };
    const html = await res.text();
    const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ?? null;
    const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] ?? null;
    const ogPrice = html.match(/<meta[^>]+property=["']product:price:amount["'][^>]+content=["']([^"']+)["']/i)?.[1] ?? null;
    const safeTitle = ogTitle && !/shopee việt nam|đăng nhập/i.test(ogTitle)
      ? ogTitle.replace(/\s*\|\s*Shopee Việt Nam$/i, "").trim()
      : null;
    return {
      title: safeTitle,
      image_url: ogImage && /^https?:\/\//i.test(ogImage) ? ogImage : null,
      price: parseNumericPrice(ogPrice),
    };
  } catch {
    return { title: null, image_url: null, price: null };
  } finally {
    clearTimeout(timeout);
  }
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

    if (!supabaseUrl || !supabaseAnonKey) {
      return jsonResponse({ error: "Thiếu biến môi trường Supabase trong Edge Function." }, 500);
    }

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

    const { data: adminRow } = await userClient
      .from("admin_users")
      .select("user_id")
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (!adminRow && userData.user.app_metadata?.role !== "admin") {
      return jsonResponse({ error: "Tài khoản không có quyền Admin." }, 403);
    }

    const body = (await req.json()) as AddProductRequest;
    if (!body?.url || typeof body.url !== "string") {
      return jsonResponse({ error: "Vui lòng cung cấp URL sản phẩm Shopee." }, 400);
    }

    const { cleanUrl, shopId, itemId } = await resolveShopeeUrl(body.url);
    const slugTitle = extractTitleFromSlug(body.url);

    // Đọc shopee_affiliate_id từ app_settings
    const { data: settingRow } = await userClient
      .from("app_settings")
      .select("value")
      .eq("key", "shopee_affiliate_id")
      .maybeSingle();

    const affiliateId = (settingRow?.value ?? "").trim();
    const subId = sanitizeSubId(body.sub_id, "admin");
    const affiliateUrl = buildAnRedirUrl(cleanUrl, affiliateId, subId);

    const needsScrape = !body.manual_title || body.manual_price === undefined;
    const scraped = needsScrape ? await tryFetchBasicMetadata(cleanUrl) : { title: null, image_url: null, price: null };

    const title = (body.manual_title?.trim() || scraped.title || slugTitle || `Sản phẩm Shopee #${itemId}`).trim();
    const currentPrice =
      body.manual_price !== undefined
        ? (parseNumericPrice(body.manual_price) ?? 0)
        : (scraped.price ?? 0);
    const originalPrice =
      body.manual_original_price !== undefined ? parseNumericPrice(body.manual_original_price) : null;
    const category = body.category?.trim() || "Tổng hợp";
    const imageUrl = body.manual_image_url?.trim() || scraped.image_url || null;
    const shopName = body.manual_shop_name?.trim() || null;

    const { data: existingProduct } = await userClient
      .from("products")
      .select("id")
      .eq("shop_id", shopId)
      .eq("item_id", itemId)
      .maybeSingle();

    let productId = existingProduct?.id as string | undefined;

    if (!productId) {
      const { data: inserted, error: insertError } = await userClient
        .from("products")
        .insert({
          shop_id: shopId,
          item_id: itemId,
          title,
          slug: slugify(title),
          category,
          shop_name: shopName,
          image_url: imageUrl,
          original_url: cleanUrl,
          affiliate_url: affiliateUrl,
          sub_id: subId,
          current_price: currentPrice,
          original_price: originalPrice,
          min_price: currentPrice,
          max_price: currentPrice,
          avg_price: currentPrice,
          source: "admin",
          view_count: 1,
          is_featured: Boolean(body.is_featured),
          is_active: true,
        })
        .select("id")
        .single();

      if (insertError) throw insertError;
      productId = inserted.id;
    } else {
      const { error: updateError } = await userClient
        .from("products")
        .update({
          title,
          slug: slugify(title),
          category,
          shop_name: shopName,
          image_url: imageUrl,
          original_url: cleanUrl,
          affiliate_url: affiliateUrl,
          sub_id: subId,
          source: "admin",
          is_featured: Boolean(body.is_featured),
          is_active: true,
        })
        .eq("id", productId);

      if (updateError) throw updateError;
    }

    if (currentPrice > 0) {
      const { error: historyError } = await userClient.from("price_history").insert({
        product_id: productId,
        price: currentPrice,
        original_price: originalPrice,
      });
      if (historyError) throw historyError;
    }

    const { data: finalProduct, error: fetchError } = await userClient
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
