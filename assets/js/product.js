import { isSupabaseConfigured } from "./config.js";
import { supabase } from "./supabaseClient.js";
import {
  escapeHtml,
  formatCompactNumber,
  formatDateTimeVN,
  formatShortDateVN,
  formatVND,
  getPriceTrendMeta,
  sanitizeHttpUrl,
  showToast,
} from "./utils.js";

const els = {
  configWarning: document.getElementById("config-warning"),
  loadingState: document.getElementById("loading-state"),
  errorState: document.getElementById("error-state"),
  errorMessage: document.getElementById("error-message"),
  productDetail: document.getElementById("product-detail"),
  breadcrumbCategory: document.getElementById("breadcrumb-category"),
  breadcrumbTitle: document.getElementById("breadcrumb-title"),
  productImage: document.getElementById("product-image"),
  productDiscountBadge: document.getElementById("product-discount-badge"),
  productCategoryBadge: document.getElementById("product-category-badge"),
  productTrendBadge: document.getElementById("product-trend-badge"),
  productTrackingBadge: document.getElementById("product-tracking-badge"),
  productTitle: document.getElementById("product-title"),
  productShop: document.getElementById("product-shop"),
  productRating: document.getElementById("product-rating"),
  productSold: document.getElementById("product-sold"),
  productViews: document.getElementById("product-views"),
  productCurrentPrice: document.getElementById("product-current-price"),
  productOriginalPrice: document.getElementById("product-original-price"),
  productLastSynced: document.getElementById("product-last-synced"),
  pricePendingBanner: document.getElementById("price-pending-banner"),
  productAdviceBox: document.getElementById("product-advice-box"),
  productAdviceText: document.getElementById("product-advice-text"),
  buyShopeeBtn: document.getElementById("buy-shopee-btn"),
  refreshPriceBtn: document.getElementById("refresh-price-btn"),
  copyLinkBtn: document.getElementById("copy-link-btn"),
  kpiCurrent: document.getElementById("kpi-current"),
  kpiMin: document.getElementById("kpi-min"),
  kpiMinDate: document.getElementById("kpi-min-date"),
  kpiAvg: document.getElementById("kpi-avg"),
  kpiMax: document.getElementById("kpi-max"),
  kpiMaxDate: document.getElementById("kpi-max-date"),
  rangeButtons: document.getElementById("range-buttons"),
  priceChartCanvas: document.getElementById("price-chart"),
  chartEmpty: document.getElementById("chart-empty"),
  historyTableBody: document.getElementById("history-table-body"),
};

let priceChartInstance = null;
let allHistory = [];
let currentProduct = null;
let selectedDays = 30;

function showError(message) {
  els.loadingState.classList.add("hidden");
  els.productDetail.classList.add("hidden");
  els.errorState.classList.remove("hidden");
  els.errorMessage.textContent = message;
}

function renderTrackingBadge(product) {
  const views = Number(product.view_count ?? 1);
  els.productViews.textContent = `${views} lượt xem`;

  if (product.is_active) {
    els.productTrackingBadge.className =
      "px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200";
    els.productTrackingBadge.textContent = "Đang theo dõi giá tự động hằng ngày";
    els.refreshPriceBtn.classList.add("hidden");
  } else {
    els.productTrackingBadge.className =
      "px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200";
    els.productTrackingBadge.textContent = `Theo dõi theo yêu cầu (${views}/5 lượt xem để bật quét tự động)`;
    els.refreshPriceBtn.classList.remove("hidden");
  }
}

function renderProductInfo(product, history) {
  document.title = `${product.title} — Lịch sử giá ShopeeTrack`;
  const trendMeta = getPriceTrendMeta(
    product.price_trend,
    product.current_price,
    product.min_price,
    product.avg_price,
  );

  els.breadcrumbCategory.textContent = product.category || "Tổng hợp";
  els.breadcrumbTitle.textContent = product.title;

  els.productImage.src = sanitizeHttpUrl(
    product.image_url,
    "https://placehold.co/600x600/f1f5f9/94a3b8?text=Shopee+Deal",
  );
  els.productImage.alt = product.title;

  if (Number(product.discount_percent) > 0) {
    els.productDiscountBadge.textContent = `-${product.discount_percent}%`;
    els.productDiscountBadge.classList.remove("hidden");
  }

  els.productCategoryBadge.textContent = product.category || "Tổng hợp";
  els.productTrendBadge.className = `px-3 py-1 rounded-full text-xs font-bold ${trendMeta.badgeClass}`;
  els.productTrendBadge.textContent = trendMeta.label;
  renderTrackingBadge(product);

  els.productTitle.textContent = product.title;
  els.productShop.textContent = product.shop_name || "Shopee Mall / Official";
  els.productRating.textContent =
    product.rating_star > 0 ? `★ ${Number(product.rating_star).toFixed(1)}` : "";
  els.productSold.textContent = `Đã bán ${formatCompactNumber(product.sold_count)}`;

  const currPrice = Number(product.current_price) || 0;
  if (currPrice > 0) {
    els.productCurrentPrice.textContent = formatVND(currPrice);
    els.pricePendingBanner.classList.add("hidden");
  } else {
    els.productCurrentPrice.textContent = "Đang cập nhật...";
    els.pricePendingBanner.classList.remove("hidden");
  }
  if (product.original_price && Number(product.original_price) > currPrice) {
    els.productOriginalPrice.textContent = formatVND(product.original_price);
  } else {
    els.productOriginalPrice.textContent = "";
  }
  els.productLastSynced.textContent = `Cập nhật: ${formatDateTimeVN(product.last_synced_at)}`;

  els.productAdviceBox.className = `rounded-xl p-4 border text-sm flex items-start gap-2.5 ${trendMeta.badgeClass}`;
  els.productAdviceText.textContent =
    currPrice > 0
      ? trendMeta.advice
      : "Sản phẩm vừa được thêm vào hệ thống. Giá và biểu đồ lịch sử sẽ tự động hiển thị sau lượt đồng bộ kế tiếp.";

  const affiliateUrl = sanitizeHttpUrl(product.affiliate_url || product.original_url, "#");
  els.buyShopeeBtn.href = affiliateUrl;

  els.kpiCurrent.textContent = currPrice > 0 ? formatVND(currPrice) : "Đang cập nhật";
  els.kpiMin.textContent = Number(product.min_price) > 0 ? formatVND(product.min_price) : "Đang cập nhật";
  els.kpiAvg.textContent = Number(product.avg_price) > 0 ? formatVND(product.avg_price) : "Đang cập nhật";
  els.kpiMax.textContent = Number(product.max_price) > 0 ? formatVND(product.max_price) : "Đang cập nhật";

  if (history.length) {
    const minEntry = history.reduce((best, cur) =>
      Number(cur.price) <= Number(best.price) ? cur : best,
    );
    const maxEntry = history.reduce((best, cur) =>
      Number(cur.price) >= Number(best.price) ? cur : best,
    );
    els.kpiMinDate.textContent = `Đạt vào ${formatDateTimeVN(minEntry.recorded_at)}`;
    els.kpiMaxDate.textContent = `Đạt vào ${formatDateTimeVN(maxEntry.recorded_at)}`;
  }
}

function filterHistoryByDays(history, days) {
  if (!days || days <= 0) return history;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const filtered = history.filter((item) => new Date(item.recorded_at).getTime() >= cutoff);
  return filtered.length ? filtered : history;
}

function renderChart(history, avgPrice) {
  const filtered = filterHistoryByDays(history, selectedDays);

  if (!filtered.length || typeof window.Chart === "undefined") {
    els.priceChartCanvas.classList.add("hidden");
    els.chartEmpty.classList.remove("hidden");
    return;
  }

  els.priceChartCanvas.classList.remove("hidden");
  els.chartEmpty.classList.add("hidden");

  const labels = filtered.map((item) => formatShortDateVN(item.recorded_at));
  const prices = filtered.map((item) => Number(item.price));
  const avgLine = filtered.map(() => Number(avgPrice || currentProduct?.avg_price || 0));

  const ctx = els.priceChartCanvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 0, 320);
  gradient.addColorStop(0, "rgba(238, 77, 45, 0.28)");
  gradient.addColorStop(1, "rgba(238, 77, 45, 0.01)");

  if (priceChartInstance) {
    priceChartInstance.destroy();
  }

  priceChartInstance = new window.Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Giá bán (VND)",
          data: prices,
          borderColor: "#ee4d2d",
          backgroundColor: gradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.25,
          pointRadius: filtered.length > 40 ? 1.5 : 3.5,
          pointHoverRadius: 6,
          pointBackgroundColor: "#ee4d2d",
        },
        {
          label: "Giá trung bình",
          data: avgLine,
          borderColor: "#64748b",
          borderWidth: 1.5,
          borderDash: [6, 6],
          fill: false,
          pointRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      plugins: {
        legend: {
          position: "top",
          labels: {
            usePointStyle: true,
            boxWidth: 8,
            font: { size: 12 },
          },
        },
        tooltip: {
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              return formatDateTimeVN(filtered[idx]?.recorded_at);
            },
            label: (ctxItem) => `${ctxItem.dataset.label}: ${formatVND(ctxItem.parsed.y)}`,
          },
        },
      },
      scales: {
        y: {
          ticks: {
            callback: (value) => formatVND(value),
          },
          grid: {
            color: "rgba(148, 163, 184, 0.16)",
          },
        },
        x: {
          grid: {
            display: false,
          },
        },
      },
    },
  });
}

function renderHistoryTable(history) {
  if (!history.length) {
    els.historyTableBody.innerHTML = `
      <tr>
        <td colspan="3" class="py-6 text-center text-slate-500">Chưa có bản ghi lịch sử giá.</td>
      </tr>
    `;
    return;
  }

  // Hiển thị mới nhất lên đầu
  const desc = [...history].reverse();
  els.historyTableBody.innerHTML = desc
    .map((row, idx) => {
      const prev = desc[idx + 1];
      let deltaHtml = `<span class="text-slate-400">Mốc khởi tạo</span>`;

      if (prev) {
        const diff = Number(row.price) - Number(prev.price);
        if (diff < 0) {
          deltaHtml = `<span class="font-semibold text-emerald-600">▼ Giảm ${formatVND(Math.abs(diff))}</span>`;
        } else if (diff > 0) {
          deltaHtml = `<span class="font-semibold text-rose-600">▲ Tăng ${formatVND(diff)}</span>`;
        } else {
          deltaHtml = `<span class="text-slate-400">Không đổi</span>`;
        }
      }

      return `
        <tr class="hover:bg-slate-50">
          <td class="py-2.5 px-3 text-slate-600">${escapeHtml(formatDateTimeVN(row.recorded_at))}</td>
          <td class="py-2.5 px-3 font-bold text-slate-900">${formatVND(row.price)}</td>
          <td class="py-2.5 px-3 text-xs">${deltaHtml}</td>
        </tr>
      `;
    })
    .join("");
}

function updateRangeButtonStyles() {
  els.rangeButtons.querySelectorAll(".range-btn").forEach((btn) => {
    const isActive = Number(btn.dataset.days) === selectedDays;
    btn.className = isActive
      ? "range-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-slate-900 shadow-xs"
      : "range-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900";
  });
}

function bindEvents() {
  els.rangeButtons.querySelectorAll(".range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedDays = Number(btn.dataset.days);
      updateRangeButtonStyles();
      renderChart(allHistory, currentProduct?.avg_price);
    });
  });

  els.copyLinkBtn.addEventListener("click", async () => {
    const shareUrl = currentProduct?.affiliate_url || window.location.href;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast("Đã sao chép link Shopee ưu đãi!", "success");
    } catch {
      showToast("Không thể sao chép tự động, hãy copy trên thanh địa chỉ.", "warning");
    }
  });

  els.refreshPriceBtn.addEventListener("click", async () => {
    if (!supabase || !currentProduct) return;

    const storageKey = `refresh_cooldown_${currentProduct.item_id}`;
    const lastRefresh = Number(localStorage.getItem(storageKey) || "0");
    const elapsedMs = Date.now() - lastRefresh;
    if (lastRefresh > 0 && elapsedMs < 3600000) {
      const minsLeft = Math.max(1, Math.ceil((3600000 - elapsedMs) / 60000));
      showToast(`Bạn vừa kiểm tra giá gần đây. Thử lại sau ${minsLeft} phút.`, "warning");
      return;
    }

    els.refreshPriceBtn.disabled = true;
    els.refreshPriceBtn.textContent = "Đang lấy giá mới...";

    try {
      const { data, error } = await supabase.functions.invoke("check-product-link", {
        body: { item_id: currentProduct.item_id, action: "refresh" },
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

      if (data?.error) throw new Error(data.error);

      if (data?.rate_limited) {
        localStorage.setItem(storageKey, String(Date.now()));
        showToast(data.message || "Sản phẩm vừa được cập nhật gần đây.", "warning");
      } else if (data?.product) {
        localStorage.setItem(storageKey, String(Date.now()));
        currentProduct = data.product;
        allHistory = data.price_history ?? allHistory;
        renderProductInfo(currentProduct, allHistory);
        renderChart(allHistory, currentProduct.avg_price);
        renderHistoryTable(allHistory);
        showToast("Đã cập nhật giá mới nhất từ Shopee!", "success");
      }
    } catch (err) {
      showToast(err.message || "Không thể làm mới giá lúc này.", "error");
    } finally {
      els.refreshPriceBtn.disabled = false;
      els.refreshPriceBtn.textContent = "↻ Kiểm tra lại giá mới nhất";
    }
  });
}

async function trackProductView(product) {
  if (!supabase || !product?.item_id) return;
  const sessionKey = `viewed_item_${product.item_id}`;
  if (sessionStorage.getItem(sessionKey)) return;

  try {
    const { data, error } = await supabase.rpc("increment_product_view", {
      p_item_id: Number(product.item_id),
      p_threshold: 5,
    });
    if (error) return;

    sessionStorage.setItem(sessionKey, "1");
    const updatedRow = Array.isArray(data) ? data[0] : data;
    if (updatedRow) {
      currentProduct.view_count = updatedRow.view_count;
      currentProduct.is_active = updatedRow.is_active;
      renderTrackingBadge(currentProduct);
    }
  } catch (err) {
    console.warn("increment_product_view failed:", err);
  }
}

async function init() {
  if (!isSupabaseConfigured() || !supabase) {
    els.configWarning.classList.remove("hidden");
    showError("Chưa cấu hình kết nối Supabase trong assets/js/config.js.");
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const itemIdParam = params.get("item_id");
  const productIdParam = params.get("id");
  if (!itemIdParam && !productIdParam) {
    showError("Thiếu tham số item_id hoặc id sản phẩm trên URL.");
    return;
  }

  bindEvents();
  updateRangeButtonStyles();

  try {
    let productQuery = supabase.from("products").select("*");
    if (itemIdParam && /^\d+$/.test(itemIdParam)) {
      productQuery = productQuery.eq("item_id", Number(itemIdParam));
    } else if (productIdParam) {
      productQuery = productQuery.eq("id", productIdParam);
    } else {
      showError("Tham số sản phẩm không hợp lệ.");
      return;
    }

    const productRes = await productQuery.maybeSingle();
    if (productRes.error) throw productRes.error;
    if (!productRes.data) {
      showError("Không tìm thấy sản phẩm hoặc sản phẩm đã ngừng theo dõi.");
      return;
    }

    currentProduct = productRes.data;

    const historyRes = await supabase
      .from("price_history")
      .select("id, price, original_price, recorded_at")
      .eq("product_id", currentProduct.id)
      .order("recorded_at", { ascending: true });

    if (historyRes.error) throw historyRes.error;

    allHistory = historyRes.data ?? [];

    renderProductInfo(currentProduct, allHistory);
    renderChart(allHistory, currentProduct.avg_price);
    renderHistoryTable(allHistory);

    els.loadingState.classList.add("hidden");
    els.productDetail.classList.remove("hidden");

    await trackProductView(currentProduct);
  } catch (err) {
    console.error("product init error:", err);
    showError(err.message || "Có lỗi khi tải dữ liệu sản phẩm.");
  }
}

init();
