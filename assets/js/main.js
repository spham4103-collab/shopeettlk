import { SITE_CONFIG, isSupabaseConfigured } from "./config.js";
import { supabase } from "./supabaseClient.js";
import {
  escapeHtml,
  formatCompactNumber,
  formatDateTimeVN,
  formatVND,
  getPriceTrendMeta,
  sanitizeHttpUrl,
  showToast,
} from "./utils.js";

const state = {
  page: 1,
  pageSize: SITE_CONFIG.pageSize,
  search: "",
  category: "all",
  trend: "all",
  sort: "updated_desc",
  featuredOnly: false,
  totalCount: 0,
  lastLookupAt: 0,
  latestAffiliateUrl: "",
};

const els = {
  configWarning: document.getElementById("config-warning"),
  statTotal: document.getElementById("stat-total"),
  statLowest: document.getElementById("stat-lowest"),
  statMaxDiscount: document.getElementById("stat-max-discount"),
  statLastSync: document.getElementById("stat-last-sync"),
  lookupForm: document.getElementById("lookup-form"),
  lookupUrlInput: document.getElementById("lookup-url-input"),
  lookupSubmitBtn: document.getElementById("lookup-submit-btn"),
  lookupError: document.getElementById("lookup-error"),
  lookupResult: document.getElementById("lookup-result"),
  lookupResultImage: document.getElementById("lookup-result-image"),
  lookupResultTrend: document.getElementById("lookup-result-trend"),
  lookupResultTracking: document.getElementById("lookup-result-tracking"),
  lookupResultTitle: document.getElementById("lookup-result-title"),
  lookupResultPrice: document.getElementById("lookup-result-price"),
  lookupResultStats: document.getElementById("lookup-result-stats"),
  lookupChartBtn: document.getElementById("lookup-chart-btn"),
  lookupBuyBtn: document.getElementById("lookup-buy-btn"),
  lookupCopyBtn: document.getElementById("lookup-copy-btn"),
  searchInput: document.getElementById("search-input"),
  searchClearBtn: document.getElementById("search-clear-btn"),
  categoryFilter: document.getElementById("category-filter"),
  sortSelect: document.getElementById("sort-select"),
  featuredToggle: document.getElementById("featured-only-toggle"),
  quickPills: document.getElementById("quick-pills"),
  resultSummary: document.getElementById("result-summary"),
  productsGrid: document.getElementById("products-grid"),
  emptyState: document.getElementById("empty-state"),
  pagination: document.getElementById("pagination-container"),
};

function renderSkeletons(count = 8) {
  els.emptyState.classList.add("hidden");
  els.productsGrid.innerHTML = Array.from({ length: count })
    .map(
      () => `
      <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden p-3 space-y-3">
        <div class="skeleton aspect-square rounded-xl"></div>
        <div class="skeleton h-4 w-3/4 rounded"></div>
        <div class="skeleton h-4 w-1/2 rounded"></div>
        <div class="skeleton h-9 w-full rounded-xl"></div>
      </div>
    `,
    )
    .join("");
}

function renderProducts(products) {
  if (!products.length) {
    els.productsGrid.innerHTML = "";
    els.emptyState.classList.remove("hidden");
    return;
  }

  els.emptyState.classList.add("hidden");
  els.productsGrid.innerHTML = products
    .map((product) => {
      const trendMeta = getPriceTrendMeta(
        product.price_trend,
        product.current_price,
        product.min_price,
        product.avg_price,
      );
      const imageUrl = sanitizeHttpUrl(
        product.image_url,
        "https://placehold.co/400x400/f1f5f9/94a3b8?text=Shopee+Deal",
      );
      const affiliateUrl = sanitizeHttpUrl(product.affiliate_url || product.original_url, "#");
      const detailUrl = `./product.html?item_id=${encodeURIComponent(product.item_id)}`;
      const discount = Number(product.discount_percent) || 0;
      const hasOriginalPrice =
        product.original_price && Number(product.original_price) > Number(product.current_price);

      return `
        <article class="product-card bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col">
          <a href="${detailUrl}" class="relative block aspect-square bg-slate-100 overflow-hidden group">
            <img
              src="${escapeHtml(imageUrl)}"
              alt="${escapeHtml(product.title)}"
              loading="lazy"
              class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
            <div class="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
              <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold shadow-xs ${trendMeta.badgeClass}">
                <span class="w-1.5 h-1.5 rounded-full ${trendMeta.dotClass}"></span>
                ${escapeHtml(trendMeta.label)}
              </span>
            </div>
            ${
              discount > 0
                ? `<span class="absolute top-2.5 right-2.5 bg-[#ee4d2d] text-white text-xs font-extrabold px-2 py-1 rounded-lg shadow-xs">-${discount}%</span>`
                : ""
            }
            ${
              product.is_featured
                ? `<span class="absolute bottom-2.5 left-2.5 bg-amber-400/95 text-slate-950 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md">Nổi bật</span>`
                : ""
            }
          </a>

          <div class="p-4 flex-1 flex flex-col justify-between gap-3">
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span class="truncate font-medium text-slate-600">${escapeHtml(product.category || "Tổng hợp")}</span>
                ${
                  product.rating_star > 0
                    ? `<span class="shrink-0 text-amber-500 font-semibold">★ ${Number(product.rating_star).toFixed(1)}</span>`
                    : ""
                }
              </div>

              <a
                href="${detailUrl}"
                class="block font-semibold text-sm text-slate-900 hover:text-[#ee4d2d] transition line-clamp-2 min-h-[2.5rem]"
                title="${escapeHtml(product.title)}"
              >
                ${escapeHtml(product.title)}
              </a>

              <div class="flex items-baseline gap-2 flex-wrap">
                <span class="text-lg font-extrabold text-[#ee4d2d]">${formatVND(product.current_price)}</span>
                ${
                  hasOriginalPrice
                    ? `<span class="text-xs text-slate-400 line-through">${formatVND(product.original_price)}</span>`
                    : ""
                }
              </div>

              <div class="flex items-center justify-between text-[11px] text-slate-500 bg-slate-50 rounded-lg px-2.5 py-1.5">
                <span>Đáy: <strong class="text-emerald-700">${formatVND(product.min_price)}</strong></span>
                <span>Đã bán ${formatCompactNumber(product.sold_count)}</span>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2 pt-1">
              <a
                href="${detailUrl}"
                class="text-center px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition"
              >
                Lịch sử giá
              </a>
              <a
                href="${escapeHtml(affiliateUrl)}"
                target="_blank"
                rel="noopener noreferrer nofollow"
                class="text-center px-3 py-2 rounded-xl text-xs font-semibold bg-[#ee4d2d] text-white hover:bg-[#d73211] transition"
              >
                Mua Shopee ↗
              </a>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderPagination() {
  const totalPages = Math.max(1, Math.ceil(state.totalCount / state.pageSize));
  if (totalPages <= 1) {
    els.pagination.innerHTML = "";
    return;
  }

  const buttons = [];
  const createBtn = (label, page, disabled = false, active = false) => {
    const base = "px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition";
    const style = active
      ? "bg-[#ee4d2d] text-white border-[#ee4d2d]"
      : disabled
        ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
        : "bg-white text-slate-700 border-slate-200 hover:border-orange-300";
    return `<button type="button" data-page="${page}" ${disabled ? "disabled" : ""} class="${base} ${style}">${label}</button>`;
  };

  buttons.push(createBtn("← Trước", state.page - 1, state.page <= 1));

  const start = Math.max(1, state.page - 2);
  const end = Math.min(totalPages, state.page + 2);
  for (let p = start; p <= end; p++) {
    buttons.push(createBtn(String(p), p, false, p === state.page));
  }

  buttons.push(createBtn("Sau →", state.page + 1, state.page >= totalPages));
  els.pagination.innerHTML = buttons.join("");

  els.pagination.querySelectorAll("button[data-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextPage = Number(btn.dataset.page);
      if (!Number.isNaN(nextPage) && nextPage >= 1 && nextPage <= totalPages) {
        state.page = nextPage;
        loadProducts();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  });
}

async function loadOverviewStats() {
  if (!supabase) return;

  try {
    const [totalRes, lowestRes, maxDiscountRes, lastSyncRes, categoriesRes] = await Promise.all([
      supabase.from("products").select("id", { count: "exact", head: true }).eq("is_active", true),
      supabase
        .from("products")
        .select("id", { count: "exact", head: true })
        .eq("is_active", true)
        .eq("price_trend", "lowest"),
      supabase
        .from("products")
        .select("discount_percent")
        .eq("is_active", true)
        .order("discount_percent", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("products")
        .select("last_synced_at")
        .eq("is_active", true)
        .order("last_synced_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from("products").select("category").eq("is_active", true),
    ]);

    els.statTotal.textContent = `${totalRes.count ?? 0} SP`;
    els.statLowest.textContent = `${lowestRes.count ?? 0} SP`;
    els.statMaxDiscount.textContent = `-${maxDiscountRes.data?.discount_percent ?? 0}%`;
    els.statLastSync.textContent = lastSyncRes.data?.last_synced_at
      ? formatDateTimeVN(lastSyncRes.data.last_synced_at)
      : "Chưa sync";

    const uniqueCats = Array.from(
      new Set([
        ...SITE_CONFIG.defaultCategories,
        ...(categoriesRes.data ?? []).map((r) => r.category).filter(Boolean),
      ]),
    );
    const currentValue = els.categoryFilter.value;
    els.categoryFilter.innerHTML =
      `<option value="all">Tất cả danh mục</option>` +
      uniqueCats.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join("");
    if (uniqueCats.includes(currentValue)) {
      els.categoryFilter.value = currentValue;
    }
  } catch (err) {
    console.error("Failed to load stats:", err);
  }
}

async function loadProducts() {
  if (!supabase) {
    els.productsGrid.innerHTML = "";
    els.resultSummary.textContent = "Chưa kết nối Supabase";
    return;
  }

  renderSkeletons(8);

  try {
    let query = supabase
      .from("products")
      .select(
        "id, item_id, title, category, shop_name, image_url, original_url, affiliate_url, current_price, original_price, min_price, max_price, avg_price, discount_percent, rating_star, sold_count, price_trend, source, view_count, is_active, is_featured, last_synced_at",
        { count: "exact" },
      )
      .eq("is_active", true);

    if (state.search) {
      const term = state.search.replace(/[%_]/g, "");
      query = query.or(`title.ilike.%${term}%,shop_name.ilike.%${term}%`);
    }

    if (state.category !== "all") {
      query = query.eq("category", state.category);
    }

    if (state.trend !== "all") {
      query = query.eq("price_trend", state.trend);
    }

    if (state.featuredOnly) {
      query = query.eq("is_featured", true);
    }

    switch (state.sort) {
      case "discount_desc":
        query = query.order("discount_percent", { ascending: false });
        break;
      case "price_asc":
        query = query.order("current_price", { ascending: true });
        break;
      case "price_desc":
        query = query.order("current_price", { ascending: false });
        break;
      case "sold_desc":
        query = query.order("sold_count", { ascending: false });
        break;
      case "updated_desc":
      default:
        query = query.order("last_synced_at", { ascending: false });
        break;
    }

    const from = (state.page - 1) * state.pageSize;
    const to = from + state.pageSize - 1;
    query = query.range(from, to);

    const { data, count, error } = await query;
    if (error) throw error;

    state.totalCount = count ?? 0;
    els.resultSummary.textContent = `Hiển thị ${data?.length ?? 0} / ${state.totalCount} sản phẩm`;
    renderProducts(data ?? []);
    renderPagination();
  } catch (err) {
    console.error("loadProducts error:", err);
    els.productsGrid.innerHTML = "";
    els.emptyState.classList.remove("hidden");
    els.resultSummary.textContent = "Lỗi tải dữ liệu từ Supabase";
  }
}

function updateActivePills() {
  els.quickPills.querySelectorAll(".pill-btn").forEach((btn) => {
    const isFeaturedBtn = btn.dataset.featured === "true";
    const isActive = isFeaturedBtn
      ? state.featuredOnly
      : !state.featuredOnly && btn.dataset.trend === state.trend;

    if (isActive) {
      btn.classList.add("ring-2", "ring-offset-1", "ring-slate-900");
    } else {
      btn.classList.remove("ring-2", "ring-offset-1", "ring-slate-900");
    }
  });
}

function renderLookupResult(product, affiliateUrl) {
  const trendMeta = getPriceTrendMeta(
    product.price_trend,
    product.current_price,
    product.min_price,
    product.avg_price,
  );
  const safeAffiliate = sanitizeHttpUrl(affiliateUrl || product.affiliate_url || product.original_url, "#");
  state.latestAffiliateUrl = safeAffiliate;

  els.lookupResultImage.src = sanitizeHttpUrl(
    product.image_url,
    "https://placehold.co/200x200/f1f5f9/94a3b8?text=Shopee",
  );
  els.lookupResultImage.alt = product.title;

  els.lookupResultTrend.className = `px-2.5 py-0.5 rounded-full text-[11px] font-bold ${trendMeta.badgeClass}`;
  els.lookupResultTrend.textContent = trendMeta.label;

  if (product.is_active) {
    els.lookupResultTracking.className =
      "px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200";
    els.lookupResultTracking.textContent = "Đang theo dõi giá tự động";
  } else {
    els.lookupResultTracking.className =
      "px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200";
    els.lookupResultTracking.textContent = `Theo yêu cầu (${product.view_count ?? 1}/5 lượt xem)`;
  }

  els.lookupResultTitle.textContent = product.title;
  const currPrice = Number(product.current_price) || 0;
  if (currPrice > 0) {
    els.lookupResultPrice.textContent = formatVND(currPrice);
    els.lookupResultStats.textContent = `Thấp nhất: ${formatVND(product.min_price)} • Trung bình: ${formatVND(product.avg_price)}`;
  } else {
    els.lookupResultPrice.textContent = "Đang cập nhật giá...";
    els.lookupResultStats.textContent = "Link ưu đãi đã sẵn sàng! Giá chi tiết sẽ được đồng bộ ngay sau.";
  }

  els.lookupChartBtn.href = `./product.html?item_id=${encodeURIComponent(product.item_id)}`;
  els.lookupBuyBtn.href = safeAffiliate;
  els.lookupResult.classList.remove("hidden");
}

function startLookupCooldown(seconds = 3) {
  let remaining = seconds;
  els.lookupSubmitBtn.disabled = true;
  els.lookupSubmitBtn.textContent = `Đợi ${remaining}s...`;
  const timer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(timer);
      els.lookupSubmitBtn.disabled = false;
      els.lookupSubmitBtn.textContent = "Kiểm tra giá";
    } else {
      els.lookupSubmitBtn.textContent = `Đợi ${remaining}s...`;
    }
  }, 1000);
}

function bindEvents() {
  els.lookupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabase) {
      showToast("Chưa cấu hình Supabase trong config.js", "error");
      return;
    }

    const now = Date.now();
    if (now - state.lastLookupAt < 3000) {
      showToast("Vui lòng chờ 3 giây giữa các lần tra cứu.", "warning");
      return;
    }

    const url = els.lookupUrlInput.value.trim();
    if (!url) return;

    state.lastLookupAt = now;
    els.lookupError.classList.add("hidden");
    els.lookupSubmitBtn.disabled = true;
    els.lookupSubmitBtn.textContent = "Đang tra cứu...";

    try {
      const { data, error } = await supabase.functions.invoke("check-product-link", {
        body: { url },
      });

      if (error) {
        let msg = error.message;
        try {
          const errBody = await error.context?.json?.();
          if (errBody?.error) msg = errBody.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      if (data?.error) {
        throw new Error(data.error);
      }

      renderLookupResult(data.product, data.affiliate_url);
      showToast(
        data.is_new
          ? "Đã lấy thông tin & tạo link ưu đãi Shopee!"
          : "Đã tải lịch sử giá từ hệ thống!",
        "success",
      );
      loadOverviewStats();
      loadProducts();
    } catch (err) {
      els.lookupError.textContent = err.message || "Không thể kiểm tra link Shopee này.";
      els.lookupError.classList.remove("hidden");
    } finally {
      startLookupCooldown(3);
    }
  });

  els.lookupCopyBtn.addEventListener("click", async () => {
    if (!state.latestAffiliateUrl || state.latestAffiliateUrl === "#") return;
    try {
      await navigator.clipboard.writeText(state.latestAffiliateUrl);
      showToast("Đã sao chép link Shopee rút gọn!", "success");
    } catch {
      showToast("Không thể sao chép tự động, hãy bấm chuột phải để copy.", "warning");
    }
  });

  let debounceTimer = null;
  els.searchInput.addEventListener("input", () => {
    const val = els.searchInput.value.trim();
    els.searchClearBtn.classList.toggle("hidden", !val);
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      state.search = val;
      state.page = 1;
      loadProducts();
    }, 300);
  });

  els.searchClearBtn.addEventListener("click", () => {
    els.searchInput.value = "";
    els.searchClearBtn.classList.add("hidden");
    state.search = "";
    state.page = 1;
    loadProducts();
  });

  els.categoryFilter.addEventListener("change", () => {
    state.category = els.categoryFilter.value;
    state.page = 1;
    loadProducts();
  });

  els.sortSelect.addEventListener("change", () => {
    state.sort = els.sortSelect.value;
    state.page = 1;
    loadProducts();
  });

  els.featuredToggle.addEventListener("change", () => {
    state.featuredOnly = els.featuredToggle.checked;
    state.page = 1;
    updateActivePills();
    loadProducts();
  });

  els.quickPills.querySelectorAll(".pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.featured === "true") {
        state.featuredOnly = !state.featuredOnly;
        els.featuredToggle.checked = state.featuredOnly;
      } else {
        state.trend = btn.dataset.trend ?? "all";
        state.featuredOnly = false;
        els.featuredToggle.checked = false;
      }
      state.page = 1;
      updateActivePills();
      loadProducts();
    });
  });
}

async function init() {
  if (!isSupabaseConfigured()) {
    els.configWarning.classList.remove("hidden");
  }
  bindEvents();
  updateActivePills();
  await Promise.all([loadOverviewStats(), loadProducts()]);
}

init();
