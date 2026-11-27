import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SHOPEE_GRAPHQL_URL = "https://open-api.affiliate.shopee.vn/graphql";

interface ProductRow {
  id: string;
  shop_id: number;
  item_id: number;
  title: string;
  current_price: number;
  original_price: number | null;
}

interface ShopeeProductOffer {
  itemId?: string | number;
  shopId?: string | number;
  productName?: string;
  price?: string | number;
  priceMin?: string | number;
  priceMax?: string | number;
  imageUrl?: string;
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

function parseNumericPrice(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(String(val).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

async function sha256Hex(message: string): Promise<string> {
  const encoded = new TextEncoder().encode(message);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function callShopeeGraphQL<T>(
  appId: string,
  appSecret: string,
  query: string,
  variables: Record<string, unknown>,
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

async function fetchLatestOffer(
  appId: string,
  appSecret: string,
  itemId: number,
  shopId: number,
): Promise<ShopeeProductOffer | null> {
  const query = `query SyncOffer($itemId: Int64, $shopId: Int64) {
    productOfferV2(itemId: $itemId, shopId: $shopId, page: 1, limit: 1) {
      nodes {
        itemId
        shopId
        productName
        priceMin
        priceMax
        imageUrl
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
    return data?.productOfferV2?.nodes?.[0] ?? null;
  } catch {
    const fallbackQuery = `query SyncOfferFallback($itemId: Int64, $shopId: Int64) {
      productOfferV2(itemId: $itemId, shopId: $shopId, page: 1, limit: 1) {
        nodes {
          itemId
          shopId
          productName
          price
          priceMin
          priceMax
          imageUrl
          commissionRate
          shopName
          ratingStar
          soldCount
        }
      }
    }`;
    const data = await callShopeeGraphQL<{ productOfferV2?: { nodes?: ShopeeProductOffer[] } }>(
      appId,
      appSecret,
      fallbackQuery,
      { itemId, shopId },
    );
    return data?.productOfferV2?.nodes?.[0] ?? null;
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
    const supabaseServiceKey = resolveServiceKey();
    const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
    const shopeeAppId = Deno.env.get("SHOPEE_APP_ID") ?? "";
    const shopeeAppSecret = Deno.env.get("SHOPEE_APP_SECRET") ?? "";

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      return jsonResponse({ error: "Thiếu biến môi trường Supabase." }, 500);
    }

    // Kiểm tra xác thực TRƯỚC khi kiểm tra Shopee secrets: hợp lệ qua CRON_SECRET hoặc Admin JWT
    const incomingCronSecret = req.headers.get("x-cron-secret") ?? "";
    let triggeredBy: "cron" | "admin" = "cron";
    let dbClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (cronSecret && incomingCronSecret === cronSecret) {
      triggeredBy = "cron";
    } else {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) {
        return jsonResponse({ error: "Unauthorized: Thiếu cron secret hoặc admin token." }, 401);
      }
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: userData, error: userErr } = await userClient.auth.getUser();
      if (userErr || !userData.user) {
        return jsonResponse({ error: "Phiên đăng nhập không hợp lệ." }, 401);
      }

      const { data: adminRow } = await userClient
        .from("admin_users")
        .select("user_id")
        .eq("user_id", userData.user.id)
        .maybeSingle();

      if (!adminRow && userData.user.app_metadata?.role !== "admin") {
        return jsonResponse({ error: "Forbidden: Yêu cầu quyền Admin." }, 403);
      }
      triggeredBy = "admin";
      dbClient = userClient;
    }

    if (!shopeeAppId || !shopeeAppSecret) {
      return jsonResponse({ error: "Thiếu SHOPEE_APP_ID hoặc SHOPEE_APP_SECRET." }, 500);
    }

    // Lấy danh sách sản phẩm đang active, ưu tiên sản phẩm có view_count cao nhất
    const { data: products, error: listErr } = await dbClient
      .from("products")
      .select("id, shop_id, item_id, title, current_price, original_price, view_count")
      .eq("is_active", true)
      .order("view_count", { ascending: false })
      .order("last_synced_at", { ascending: true });

    if (listErr) throw listErr;

    const activeProducts = (products ?? []) as ProductRow[];
    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;
    const errors: Array<{ product_id: string; item_id: number; reason: string }> = [];

    for (const product of activeProducts) {
      try {
        const offer = await fetchLatestOffer(shopeeAppId, shopeeAppSecret, product.item_id, product.shop_id);
        if (!offer) {
          failedCount++;
          errors.push({
            product_id: product.id,
            item_id: product.item_id,
            reason: "Không tìm thấy sản phẩm trên Shopee Affiliate API",
          });
          continue;
        }

        const newPrice = parseNumericPrice(offer.priceMin ?? offer.price);
        if (newPrice === null) {
          failedCount++;
          errors.push({
            product_id: product.id,
            item_id: product.item_id,
            reason: "Giá trả về không hợp lệ",
          });
          continue;
        }

        const maxPrice = parseNumericPrice(offer.priceMax);
        const newOriginalPrice =
          maxPrice && maxPrice > newPrice ? maxPrice : product.original_price;

        // Cập nhật metadata mới nhất (số lượng đã bán, rating, hoa hồng, ảnh...)
        await dbClient
          .from("products")
          .update({
            title: offer.productName?.trim() || product.title,
            image_url: offer.imageUrl || undefined,
            shop_name: offer.shopName || undefined,
            commission_rate: Number(offer.commissionRate ?? 0) || 0,
            rating_star: Number(offer.ratingStar ?? 0) || 0,
            sold_count: parseNumericPrice(offer.sales ?? offer.soldCount) ?? 0,
            last_synced_at: new Date().toISOString(),
          })
          .eq("id", product.id);

        // Ghi điểm giá mới vào price_history để vẽ biểu đồ lịch sử biến động theo ngày
        const priceChanged = Number(product.current_price) !== newPrice;
        await dbClient.from("price_history").insert({
          product_id: product.id,
          price: newPrice,
          original_price: newOriginalPrice,
        });

        if (priceChanged) {
          updatedCount++;
        } else {
          unchangedCount++;
        }

        // Nghỉ ngắn 120ms tránh rate limit Shopee API
        await new Promise((resolve) => setTimeout(resolve, 120));
      } catch (itemErr) {
        failedCount++;
        errors.push({
          product_id: product.id,
          item_id: product.item_id,
          reason: itemErr instanceof Error ? itemErr.message : "Unknown error",
        });
      }
    }

    await dbClient.from("sync_logs").insert({
      triggered_by: triggeredBy,
      total_checked: activeProducts.length,
      updated_count: updatedCount,
      failed_count: failedCount,
      details: {
        unchanged_count: unchangedCount,
        errors: errors.slice(0, 20),
      },
    });

    return jsonResponse({
      success: true,
      triggered_by: triggeredBy,
      total_checked: activeProducts.length,
      updated_count: updatedCount,
      unchanged_count: unchangedCount,
      failed_count: failedCount,
      errors: errors.slice(0, 10),
    });
  } catch (err) {
    console.error("sync-prices error:", err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Lỗi không xác định khi đồng bộ giá." },
      500,
    );
  }
});
