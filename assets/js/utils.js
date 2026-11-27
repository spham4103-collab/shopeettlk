// ============================================================================
// Các hàm tiện ích dùng chung cho toàn bộ ứng dụng
// ============================================================================

export function formatVND(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return "0₫";
  return `${Math.round(num).toLocaleString("vi-VN")}₫`;
}

export function formatCompactNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return "0";
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(num));
}

export function formatDateTimeVN(isoString) {
  if (!isoString) return "Chưa cập nhật";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Không rõ";
  return date.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatShortDateVN(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
  });
}

export function calculateDiscountPercent(currentPrice, originalPrice) {
  const curr = Number(currentPrice);
  const orig = Number(originalPrice);
  if (!Number.isFinite(curr) || !Number.isFinite(orig) || orig <= curr || orig <= 0) {
    return 0;
  }
  return Math.min(99, Math.max(0, Math.round(((orig - curr) / orig) * 100)));
}

export function classifyPriceTrend(currentPrice, minPrice, avgPrice) {
  const curr = Number(currentPrice) || 0;
  const min = Number(minPrice) || curr;
  const avg = Number(avgPrice) || curr;

  let key = "stable";
  if (curr <= min) {
    key = "lowest";
  } else if (avg > 0 && curr <= Math.round(avg * 0.95)) {
    key = "good";
  } else if (avg > 0 && curr >= Math.round(avg * 1.05)) {
    key = "high";
  }

  return getPriceTrendMeta(key, curr, min, avg);
}

export function getPriceTrendMeta(trendKey, currentPrice = 0, minPrice = 0, avgPrice = 0) {
  const curr = Number(currentPrice) || 0;
  const min = Number(minPrice) || curr;
  const avg = Number(avgPrice) || curr;

  const diffFromAvgPercent = avg > 0 ? Math.round(((avg - curr) / avg) * 100) : 0;
  const diffFromMinPercent = min > 0 ? Math.round(((curr - min) / min) * 100) : 0;

  switch (trendKey) {
    case "lowest":
      return {
        key: "lowest",
        label: "Đáy lịch sử",
        badgeClass: "bg-emerald-100 text-emerald-800 border border-emerald-200",
        dotClass: "bg-emerald-500",
        advice:
          diffFromAvgPercent > 0
            ? `Nên chốt ngay! Giá đang ở mức thấp nhất lịch sử và rẻ hơn trung bình ${diffFromAvgPercent}%.`
            : "Nên chốt ngay! Giá đang chạm mức thấp nhất từ trước tới nay.",
      };
    case "good":
      return {
        key: "good",
        label: "Giá tốt",
        badgeClass: "bg-sky-100 text-sky-800 border border-sky-200",
        dotClass: "bg-sky-500",
        advice: `Thời điểm tốt để mua — giá hiện tại thấp hơn mức trung bình ${Math.max(1, diffFromAvgPercent)}%.`,
      };
    case "high":
      return {
        key: "high",
        label: "Đang cao",
        badgeClass: "bg-rose-100 text-rose-800 border border-rose-200",
        dotClass: "bg-rose-500",
        advice: `Cân nhắc chờ flash sale — giá đang cao hơn đáy lịch sử ${Math.max(1, diffFromMinPercent)}%.`,
      };
    case "stable":
    default:
      return {
        key: "stable",
        label: "Bình ổn",
        badgeClass: "bg-amber-100 text-amber-800 border border-amber-200",
        dotClass: "bg-amber-500",
        advice:
          diffFromMinPercent > 0
            ? `Giá đang đi ngang quanh mức trung bình (cao hơn đáy ${diffFromMinPercent}%).`
            : "Giá đang ổn định, bạn có thể theo dõi thêm hoặc áp mã giảm giá sàn.",
      };
  }
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeHttpUrl(url, fallback = "#") {
  if (!url || typeof url !== "string") return fallback;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function showToast(message, type = "info") {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0";
    document.body.appendChild(container);
  }

  const palette = {
    success: "bg-emerald-600 text-white",
    error: "bg-rose-600 text-white",
    warning: "bg-amber-500 text-white",
    info: "bg-slate-900 text-white",
  };

  const toast = document.createElement("div");
  toast.className = `toast-enter rounded-xl px-4 py-3 text-sm font-medium shadow-lg flex items-center justify-between gap-3 ${
    palette[type] ?? palette.info
  }`;
  toast.innerHTML = `<span>${escapeHtml(message)}</span>`;

  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("opacity-0", "transition-opacity", "duration-200");
    setTimeout(() => toast.remove(), 220);
  }, 3400);
}

export function sanitizeSubId(rawSubId, fallback = "web") {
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

export function extractShopAndItemId(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const matchDot = rawUrl.match(/-i\.(\d+)\.(\d+)/i);
  if (matchDot) return { shopId: Number(matchDot[1]), itemId: Number(matchDot[2]) };

  const matchPath = rawUrl.match(/\/product\/(\d+)\/(\d+)/i);
  if (matchPath) return { shopId: Number(matchPath[1]), itemId: Number(matchPath[2]) };

  try {
    const parsed = new URL(rawUrl);
    const shopId = parsed.searchParams.get("shopid") ?? parsed.searchParams.get("shopId");
    const itemId = parsed.searchParams.get("itemid") ?? parsed.searchParams.get("itemId");
    if (shopId && itemId && /^\d+$/.test(shopId) && /^\d+$/.test(itemId)) {
      return { shopId: Number(shopId), itemId: Number(itemId) };
    }
  } catch {
    // ignore
  }
  return null;
}

export function buildCleanShopeeUrl(shopId, itemId) {
  return `https://shopee.vn/product/${Number(shopId)}/${Number(itemId)}`;
}

export function buildShopeeAffiliateUrl(cleanUrl, affiliateId, subId = "web") {
  const safeSubId = sanitizeSubId(subId, "web");
  const cleanAffId = String(affiliateId ?? "").trim();
  if (!cleanAffId || cleanAffId === "THAY_AFFILIATE_ID_CUA_BAN_VAO_DAY") {
    return cleanUrl;
  }
  return `https://s.shopee.vn/an_redir?origin_link=${encodeURIComponent(cleanUrl)}&affiliate_id=${encodeURIComponent(cleanAffId)}&sub_id=${encodeURIComponent(safeSubId)}`;
}
