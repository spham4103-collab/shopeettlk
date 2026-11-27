import { SITE_CONFIG, isSupabaseConfigured } from "./config.js";
import { supabase } from "./supabaseClient.js";
import {
  buildCleanShopeeUrl,
  buildShopeeAffiliateUrl,
  escapeHtml,
  extractShopAndItemId,
  formatDateTimeVN,
  formatVND,
  getPriceTrendMeta,
  sanitizeHttpUrl,
  sanitizeSubId,
  showToast,
} from "./utils.js";

const els = {
  configWarning: document.getElementById("config-warning"),
  authSection: document.getElementById("auth-section"),
  loginForm: document.getElementById("login-form"),
  loginEmail: document.getElementById("login-email"),
  loginPassword: document.getElementById("login-password"),
  loginSubmitBtn: document.getElementById("login-submit-btn"),
  authError: document.getElementById("auth-error"),
  adminDashboard: document.getElementById("admin-dashboard"),
  adminUserEmail: document.getElementById("admin-user-email"),
  logoutBtn: document.getElementById("logout-btn"),
  notAdminWarning: document.getElementById("not-admin-warning"),
  notAdminUid: document.getElementById("not-admin-uid"),
  affiliateIdForm: document.getElementById("affiliate-id-form"),
  affiliateIdInput: document.getElementById("affiliate-id-input"),
  saveAffiliateIdBtn: document.getElementById("save-affiliate-id-btn"),
  affiliateIdStatus: document.getElementById("affiliate-id-status"),
  quickLinkForm: document.getElementById("quick-link-form"),
  quickLinkInput: document.getElementById("quick-link-input"),
  quickSubIdInput: document.getElementById("quick-subid-input"),
  quickGenBtn: document.getElementById("quick-gen-btn"),
  quickLinkResult: document.getElementById("quick-link-result"),
  quickCleanUrl: document.getElementById("quick-clean-url"),
  quickAffiliateOutput: document.getElementById("quick-affiliate-output"),
  quickCopyBtn: document.getElementById("quick-copy-btn"),
  quickSaveBtn: document.getElementById("quick-save-btn"),
  bookmarkletLink: document.getElementById("shopee-bookmarklet-link"),
  copyBookmarkletBtn: document.getElementById("copy-bookmarklet-btn"),
  addProductForm: document.getElementById("add-product-form"),
  shopeeUrlInput: document.getElementById("shopee-url-input"),
  categoryInput: document.getElementById("product-category-input"),
  subIdInput: document.getElementById("product-subid-input"),
  featuredInput: document.getElementById("product-featured-input"),
  manualToggle: document.getElementById("manual-fallback-toggle"),
  manualFields: document.getElementById("manual-fallback-fields"),
  manualTitle: document.getElementById("manual-title-input"),
  manualPrice: document.getElementById("manual-price-input"),
  manualOriginalPrice: document.getElementById("manual-original-price-input"),
  manualImage: document.getElementById("manual-image-input"),
  manualShop: document.getElementById("manual-shop-input"),
  addProductBtn: document.getElementById("add-product-btn"),
  addProductResult: document.getElementById("add-product-result"),
  syncAllBtn: document.getElementById("sync-all-btn"),
  refreshListBtn: document.getElementById("refresh-list-btn"),
  adminTableSummary: document.getElementById("admin-table-summary"),
  adminSearchInput: document.getElementById("admin-search-input"),
  adminSourceFilter: document.getElementById("admin-source-filter"),
  adminActiveFilter: document.getElementById("admin-active-filter"),
  adminSortSelect: document.getElementById("admin-sort-select"),
  cleanupSpamBtn: document.getElementById("cleanup-spam-btn"),
  adminProductsTbody: document.getElementById("admin-products-tbody"),
  adminEmptyState: document.getElementById("admin-empty-state"),
  syncLogsList: document.getElementById("sync-logs-list"),
};

let cachedProducts = [];
let currentAffiliateId = "";
let quickResolvedState = { cleanUrl: "", subId: "admin" };
let bookmarkletHandled = false;

function buildBookmarkletCode() {
  const adminPageUrl = `${window.location.origin}${window.location.pathname}`;
  const fnBody = `(function(){
    var href=location.href;
    var m=href.match(/-i\\.(\\d+)\\.(\\d+)/i)||href.match(/\\/product\\/(\\d+)\\/(\\d+)/i);
    if(!m){alert('Không tìm thấy shop_id và item_id Shopee trên trang này!');return;}
    var cleanUrl='https://shopee.vn/product/'+m[1]+'/'+m[2];
    var ogTitle=(document.querySelector('meta[property="og:title"]')||{}).content||'';
    var h1=(document.querySelector('h1')||{}).innerText||'';
    var title=(ogTitle||h1||'').replace(/\\s*\\|\\s*Shopee Việt Nam$/i,'').trim();
    var image=(document.querySelector('meta[property="og:image"]')||{}).content||'';
    var prices=[];
    var els=document.querySelectorAll('div,span');
    for(var i=0;i<els.length;i++){
      var el=els[i];
      if(el.children.length>2)continue;
      var txt=(el.innerText||'').trim();
      if(txt.indexOf('₫')!==-1&&txt.length<30){
        var ms=txt.match(/\\d[\\d.,]*/g);
        if(ms){
          for(var j=0;j<ms.length;j++){
            var n=parseInt(ms[j].replace(/[^\\d]/g,''),10);
            if(n>=1000&&n<500000000)prices.push(n);
          }
        }
      }
    }
    var minPrice=prices.length?Math.min.apply(null,prices):'';
    var target=${JSON.stringify(adminPageUrl)}+'?import_url='+encodeURIComponent(cleanUrl)+'&title='+encodeURIComponent(title)+'&image='+encodeURIComponent(image)+'&price='+encodeURIComponent(String(minPrice));
    window.open(target,'_blank');
  })();`;
  return `javascript:${fnBody.replace(/\s*\n\s*/g, "")}`;
}

function setupBookmarklet() {
  const code = buildBookmarkletCode();
  if (els.bookmarkletLink) {
    els.bookmarkletLink.href = code;
  }
}

function handleBookmarkletImport() {
  if (bookmarkletHandled) return;
  const params = new URLSearchParams(window.location.search);
  const importUrl = params.get("import_url");
  if (!importUrl) return;
  bookmarkletHandled = true;

  const title = params.get("title") || "";
  const image = params.get("image") || "";
  const price = params.get("price") || "";

  els.shopeeUrlInput.value = importUrl;
  els.manualFields.classList.remove("hidden");
  if (title) els.manualTitle.value = title;
  if (image) els.manualImage.value = image;
  if (price && /^\d+$/.test(price)) els.manualPrice.value = price;

  // Sinh luôn link an_redir ở khung tạo link nhanh
  const directIds = extractShopAndItemId(importUrl);
  if (directIds) {
    const cleanUrl = buildCleanShopeeUrl(directIds.shopId, directIds.itemId);
    const subId = sanitizeSubId(els.quickSubIdInput.value || "admin", "admin");
    els.quickLinkInput.value = cleanUrl;
    els.quickCleanUrl.textContent = cleanUrl;
    els.quickAffiliateOutput.value = buildShopeeAffiliateUrl(cleanUrl, currentAffiliateId, subId);
    els.quickLinkResult.classList.remove("hidden");
    quickResolvedState = { cleanUrl, subId };
  }

  window.history.replaceState({}, document.title, window.location.pathname);
  els.addProductForm.scrollIntoView({ behavior: "smooth", block: "center" });
  showToast("Đã nhận dữ liệu từ Shopee Bookmarklet! Kiểm tra rồi bấm Lưu.", "success");
}

function populateCategories() {
  els.categoryInput.innerHTML = SITE_CONFIG.defaultCategories
    .map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`)
    .join("");
}

function showAddResult(message, isError = false) {
  els.addProductResult.className = isError
    ? "rounded-xl p-3 text-xs bg-rose-50 text-rose-700 border border-rose-200"
    : "rounded-xl p-3 text-xs bg-emerald-50 text-emerald-800 border border-emerald-200";
  els.addProductResult.textContent = message;
  els.addProductResult.classList.remove("hidden");
}

async function checkAdminPermission(user) {
  if (!supabase || !user) return false;

  if (user.app_metadata?.role === "admin") {
    els.notAdminWarning.classList.add("hidden");
    return true;
  }

  const { data } = await supabase
    .from("admin_users")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (data) {
    els.notAdminWarning.classList.add("hidden");
    return true;
  }

  els.notAdminWarning.classList.remove("hidden");
  els.notAdminUid.textContent = `insert into public.admin_users (user_id, email) values ('${user.id}', '${user.email ?? ""}');`;
  return false;
}

function renderProductsTable(items) {
  const keyword = els.adminSearchInput.value.trim().toLowerCase();
  const sourceFilter = els.adminSourceFilter.value;
  const activeFilter = els.adminActiveFilter.value;
  const sortMode = els.adminSortSelect.value;

  let filtered = items.filter((p) => {
    if (keyword && !p.title.toLowerCase().includes(keyword)) return false;
    if (sourceFilter !== "all" && (p.source || "admin") !== sourceFilter) return false;
    if (activeFilter === "active" && !p.is_active) return false;
    if (activeFilter === "inactive" && p.is_active) return false;
    return true;
  });

  filtered = [...filtered].sort((a, b) => {
    if (sortMode === "views_desc") {
      return (Number(b.view_count) || 0) - (Number(a.view_count) || 0);
    }
    if (sortMode === "discount_desc") {
      return (Number(b.discount_percent) || 0) - (Number(a.discount_percent) || 0);
    }
    return new Date(b.last_synced_at || b.updated_at || 0).getTime() -
      new Date(a.last_synced_at || a.updated_at || 0).getTime();
  });

  els.adminTableSummary.textContent = `Hiển thị ${filtered.length} / ${items.length} sản phẩm`;

  if (!filtered.length) {
    els.adminProductsTbody.innerHTML = "";
    els.adminEmptyState.classList.remove("hidden");
    return;
  }

  els.adminEmptyState.classList.add("hidden");
  els.adminProductsTbody.innerHTML = filtered
    .map((p) => {
      const trend = getPriceTrendMeta(p.price_trend, p.current_price, p.min_price, p.avg_price);
      const imgUrl = sanitizeHttpUrl(
        p.image_url,
        "https://placehold.co/100x100/f1f5f9/94a3b8?text=SP",
      );
      const source = p.source || "admin";
      const sourceBadge =
        source === "user_lookup"
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-violet-100 text-violet-800 border border-violet-200">Khách tra cứu</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">Admin</span>`;
      const views = Number(p.view_count ?? 1);

      return `
        <tr class="hover:bg-slate-50">
          <td class="py-3 px-3">
            <div class="flex items-center gap-3 max-w-xs">
              <img src="${escapeHtml(imgUrl)}" alt="" class="w-11 h-11 rounded-lg object-cover bg-slate-100 shrink-0" />
              <div class="min-w-0">
                <a href="./product.html?item_id=${encodeURIComponent(p.item_id)}" class="font-semibold text-slate-900 hover:text-[#ee4d2d] line-clamp-1">
                  ${escapeHtml(p.title)}
                </a>
                <p class="text-[11px] text-slate-500">${escapeHtml(p.category)} • ID: ${p.item_id}</p>
              </div>
            </div>
          </td>
          <td class="py-3 px-3 whitespace-nowrap">
            <p class="font-bold text-[#ee4d2d]">${formatVND(p.current_price)}</p>
            <p class="text-[11px] text-emerald-700">Đáy: ${formatVND(p.min_price)}</p>
          </td>
          <td class="py-3 px-3 whitespace-nowrap">
            <span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${trend.badgeClass}">
              ${escapeHtml(trend.label)}
            </span>
          </td>
          <td class="py-3 px-3 whitespace-nowrap">
            ${sourceBadge}
          </td>
          <td class="py-3 px-3 whitespace-nowrap font-bold ${views >= 5 ? "text-emerald-700" : "text-slate-700"}">
            ${views}
          </td>
          <td class="py-3 px-3 whitespace-nowrap">
            <div class="flex items-center gap-2">
              <label class="relative inline-flex items-center cursor-pointer" title="Bật/tắt quét giá tự động hằng ngày">
                <input
                  type="checkbox"
                  data-action="toggle-active"
                  data-id="${p.id}"
                  ${p.is_active ? "checked" : ""}
                  class="sr-only peer"
                />
                <span class="w-9 h-5 bg-slate-200 rounded-full peer peer-checked:bg-emerald-500 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4"></span>
              </label>
              <button
                type="button"
                data-action="toggle-featured"
                data-id="${p.id}"
                data-value="${p.is_featured}"
                class="px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                  p.is_featured ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-500"
                }"
              >
                ${p.is_featured ? "★ Nổi bật" : "Thường"}
              </button>
            </div>
          </td>
          <td class="py-3 px-3 text-xs text-slate-500 whitespace-nowrap">
            ${escapeHtml(formatDateTimeVN(p.last_synced_at))}
          </td>
          <td class="py-3 px-3 text-right whitespace-nowrap space-x-1.5">
            <button
              type="button"
              data-action="update-price"
              data-id="${p.id}"
              data-price="${p.current_price}"
              class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700"
            >
              Sửa giá
            </button>
            <button
              type="button"
              data-action="delete"
              data-id="${p.id}"
              class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700"
            >
              Xóa
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadAdminData() {
  if (!supabase) return;

  const [productsRes, logsRes, settingRes] = await Promise.all([
    supabase.from("products").select("*").order("created_at", { ascending: false }),
    supabase.from("sync_logs").select("*").order("created_at", { ascending: false }).limit(8),
    supabase.from("app_settings").select("value, updated_at").eq("key", "shopee_affiliate_id").maybeSingle(),
  ]);

  if (!settingRes.error && settingRes.data) {
    currentAffiliateId = (settingRes.data.value ?? "").trim();
    els.affiliateIdInput.value =
      currentAffiliateId === "THAY_AFFILIATE_ID_CUA_BAN_VAO_DAY" ? "" : currentAffiliateId;
    els.affiliateIdStatus.textContent =
      currentAffiliateId && currentAffiliateId !== "THAY_AFFILIATE_ID_CUA_BAN_VAO_DAY"
        ? `Đang dùng ID: ${currentAffiliateId} (Cập nhật: ${formatDateTimeVN(settingRes.data.updated_at)})`
        : "Chưa thiết lập Affiliate ID thật — hệ thống đang dùng link gốc tạm thời.";
  }

  if (productsRes.error) {
    showToast(`Lỗi tải sản phẩm: ${productsRes.error.message}`, "error");
  } else {
    cachedProducts = productsRes.data ?? [];
    renderProductsTable(cachedProducts);
  }

  if (!logsRes.error && logsRes.data?.length) {
    els.syncLogsList.innerHTML = logsRes.data
      .map(
        (log) => `
        <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 rounded-xl px-3.5 py-2 border border-slate-100">
          <span>
            <strong class="uppercase text-slate-800">${escapeHtml(log.triggered_by)}</strong>
            • Kiểm tra: <strong>${log.total_checked}</strong>
            • Đổi giá: <strong class="text-emerald-700">${log.updated_count}</strong>
            • Lỗi: <strong class="text-rose-600">${log.failed_count}</strong>
          </span>
          <span class="text-slate-400">${escapeHtml(formatDateTimeVN(log.created_at))}</span>
        </div>
      `,
      )
      .join("");
  } else {
    els.syncLogsList.innerHTML = `<p class="text-slate-400">Chưa có lịch sử đồng bộ nào.</p>`;
  }
}

async function renderAuthState(session) {
  const user = session?.user ?? null;
  if (!user) {
    els.authSection.classList.remove("hidden");
    els.adminDashboard.classList.add("hidden");
    els.logoutBtn.classList.add("hidden");
    return;
  }

  els.authSection.classList.add("hidden");
  els.adminDashboard.classList.remove("hidden");
  els.logoutBtn.classList.remove("hidden");
  els.adminUserEmail.textContent = user.email ?? user.id;

  await checkAdminPermission(user);
  await loadAdminData();
  handleBookmarkletImport();
}

function bindEvents() {
  els.loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabase) return;

    els.authError.classList.add("hidden");
    els.loginSubmitBtn.disabled = true;
    els.loginSubmitBtn.textContent = "Đang đăng nhập...";

    const { error } = await supabase.auth.signInWithPassword({
      email: els.loginEmail.value.trim(),
      password: els.loginPassword.value,
    });

    els.loginSubmitBtn.disabled = false;
    els.loginSubmitBtn.textContent = "Đăng nhập";

    if (error) {
      els.authError.textContent = error.message;
      els.authError.classList.remove("hidden");
    } else {
      showToast("Đăng nhập thành công!", "success");
    }
  });

  els.logoutBtn.addEventListener("click", async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    showToast("Đã đăng xuất.", "info");
  });

  els.affiliateIdForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabase) return;

    const newId = els.affiliateIdInput.value.trim();
    if (!newId) return;

    els.saveAffiliateIdBtn.disabled = true;
    els.saveAffiliateIdBtn.textContent = "Đang lưu...";
    try {
      const { error } = await supabase
        .from("app_settings")
        .upsert({ key: "shopee_affiliate_id", value: newId }, { onConflict: "key" });
      if (error) throw error;

      currentAffiliateId = newId;
      els.affiliateIdStatus.textContent = `Đã lưu ID: ${newId}`;
      showToast("Đã cập nhật Shopee Affiliate ID!", "success");
    } catch (err) {
      showToast(`Lỗi lưu Affiliate ID: ${err.message}`, "error");
    } finally {
      els.saveAffiliateIdBtn.disabled = false;
      els.saveAffiliateIdBtn.textContent = "Lưu ID";
    }
  });

  els.quickLinkForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabase) return;

    const rawUrl = els.quickLinkInput.value.trim();
    const rawSubId = els.quickSubIdInput.value.trim() || "admin";
    const safeSubId = sanitizeSubId(rawSubId, "admin");
    if (!rawUrl) return;

    els.quickGenBtn.disabled = true;
    els.quickGenBtn.textContent = "Đang tạo...";
    try {
      const directIds = extractShopAndItemId(rawUrl);
      let cleanUrl = "";
      let affiliateUrl = "";

      if (directIds) {
        cleanUrl = buildCleanShopeeUrl(directIds.shopId, directIds.itemId);
        affiliateUrl = buildShopeeAffiliateUrl(cleanUrl, currentAffiliateId, safeSubId);
      } else {
        const { data, error } = await supabase.functions.invoke("check-product-link", {
          body: { action: "resolve", url: rawUrl, sub_id: safeSubId },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        cleanUrl = data.clean_url;
        affiliateUrl = data.affiliate_url;
      }

      quickResolvedState = { cleanUrl, subId: safeSubId };
      els.quickCleanUrl.textContent = cleanUrl;
      els.quickAffiliateOutput.value = affiliateUrl;
      els.quickLinkResult.classList.remove("hidden");
      showToast("Đã tạo link an_redir sạch!", "success");
    } catch (err) {
      showToast(err.message || "Không thể tạo link từ URL này.", "error");
    } finally {
      els.quickGenBtn.disabled = false;
      els.quickGenBtn.textContent = "Tạo link";
    }
  });

  els.quickCopyBtn.addEventListener("click", async () => {
    const val = els.quickAffiliateOutput.value;
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      showToast("Đã sao chép link Affiliate!", "success");
    } catch {
      els.quickAffiliateOutput.select();
      showToast("Hãy bấm Ctrl+C để copy.", "warning");
    }
  });

  els.quickSaveBtn.addEventListener("click", async () => {
    if (!supabase || !quickResolvedState.cleanUrl) return;
    els.quickSaveBtn.disabled = true;
    els.quickSaveBtn.textContent = "Đang lưu...";
    try {
      const { data, error } = await supabase.functions.invoke("add-product", {
        body: { url: quickResolvedState.cleanUrl, sub_id: quickResolvedState.subId },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      showToast("Đã lưu sản phẩm lên trang chủ!", "success");
      await loadAdminData();
    } catch (err) {
      showToast(err.message || "Lỗi khi lưu sản phẩm.", "error");
    } finally {
      els.quickSaveBtn.disabled = false;
      els.quickSaveBtn.textContent = "Lưu lên trang chủ";
    }
  });

  els.bookmarkletLink.addEventListener("click", (e) => {
    e.preventDefault();
    showToast("Hãy kéo nút cam này thả lên thanh Bookmark của Chrome để dùng!", "info");
  });

  els.copyBookmarkletBtn.addEventListener("click", async () => {
    const code = buildBookmarkletCode();
    try {
      await navigator.clipboard.writeText(code);
      showToast("Đã copy mã Bookmarklet! Tạo bookmark mới và dán vào ô URL.", "success");
    } catch {
      showToast("Không thể copy tự động.", "warning");
    }
  });

  els.manualToggle.addEventListener("click", () => {
    els.manualFields.classList.toggle("hidden");
  });

  els.addProductForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabase) return;

    els.addProductResult.classList.add("hidden");
    els.addProductBtn.disabled = true;
    els.addProductBtn.textContent = "Đang xử lý...";

    const payload = {
      url: els.shopeeUrlInput.value.trim(),
      category: els.categoryInput.value,
      is_featured: els.featuredInput.checked,
      sub_id: els.subIdInput.value.trim() || undefined,
    };

    if (els.manualTitle.value.trim()) payload.manual_title = els.manualTitle.value.trim();
    if (els.manualPrice.value) payload.manual_price = Number(els.manualPrice.value);
    if (els.manualOriginalPrice.value) payload.manual_original_price = Number(els.manualOriginalPrice.value);
    if (els.manualImage.value.trim()) payload.manual_image_url = els.manualImage.value.trim();
    if (els.manualShop.value.trim()) payload.manual_shop_name = els.manualShop.value.trim();

    try {
      const { data, error } = await supabase.functions.invoke("add-product", {
        body: payload,
      });

      if (error) {
        let detail = error.message;
        try {
          const ctx = await error.context?.json?.();
          if (ctx?.error) detail = ctx.error;
        } catch {
          // ignore
        }
        throw new Error(detail);
      }

      if (data?.error) {
        throw new Error(data.error);
      }

      showAddResult(
        `${data.mode === "created" ? "Đã thêm mới" : "Đã cập nhật"}: ${data.product.title} — Giá: ${formatVND(
          data.product.current_price,
        )}`,
      );
      els.shopeeUrlInput.value = "";
      els.manualTitle.value = "";
      els.manualPrice.value = "";
      els.manualOriginalPrice.value = "";
      els.manualImage.value = "";
      els.manualShop.value = "";
      await loadAdminData();
    } catch (err) {
      showAddResult(err.message || "Không thể thêm sản phẩm.", true);
    } finally {
      els.addProductBtn.disabled = false;
      els.addProductBtn.textContent = "+ Giải mã & Lưu sản phẩm";
    }
  });

  els.syncAllBtn.addEventListener("click", async () => {
    if (!supabase) return;
    els.syncAllBtn.disabled = true;
    els.syncAllBtn.textContent = "Đang đồng bộ...";

    try {
      const { data, error } = await supabase.functions.invoke("sync-prices", {
        body: { triggered_by: "admin" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      showToast(
        `Sync xong ${data.total_checked} SP: ${data.updated_count} đổi giá, ${data.failed_count} lỗi.`,
        "success",
      );
      await loadAdminData();
    } catch (err) {
      showToast(`Sync thất bại: ${err.message}`, "error");
    } finally {
      els.syncAllBtn.disabled = false;
      els.syncAllBtn.textContent = "↻ Đồng bộ giá toàn bộ ngay";
    }
  });

  els.refreshListBtn.addEventListener("click", loadAdminData);
  els.adminSearchInput.addEventListener("input", () => renderProductsTable(cachedProducts));
  els.adminSourceFilter.addEventListener("change", () => renderProductsTable(cachedProducts));
  els.adminActiveFilter.addEventListener("change", () => renderProductsTable(cachedProducts));
  els.adminSortSelect.addEventListener("change", () => renderProductsTable(cachedProducts));

  els.cleanupSpamBtn.addEventListener("click", async () => {
    if (!supabase) return;
    const cutoffIso = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const staleItems = cachedProducts.filter(
      (p) =>
        p.source === "user_lookup" &&
        !p.is_active &&
        (Number(p.view_count) || 0) <= 1 &&
        p.created_at < cutoffIso,
    );

    if (!staleItems.length) {
      showToast("Không có link rác nào quá 14 ngày cần dọn dẹp.", "info");
      return;
    }

    if (
      !window.confirm(
        `Tìm thấy ${staleItems.length} link khách tra cứu đã tạo quá 14 ngày nhưng không có thêm lượt xem và đang tắt theo dõi. Xóa toàn bộ?`,
      )
    ) {
      return;
    }

    els.cleanupSpamBtn.disabled = true;
    els.cleanupSpamBtn.textContent = "Đang dọn...";
    try {
      const { error } = await supabase
        .from("products")
        .delete()
        .eq("source", "user_lookup")
        .eq("is_active", false)
        .lte("view_count", 1)
        .lt("created_at", cutoffIso);

      if (error) throw error;
      showToast(`Đã dọn dẹp ${staleItems.length} link rác!`, "success");
      await loadAdminData();
    } catch (err) {
      showToast(`Lỗi dọn dẹp: ${err.message}`, "error");
    } finally {
      els.cleanupSpamBtn.disabled = false;
      els.cleanupSpamBtn.textContent = "🧹 Dọn dẹp link rác";
    }
  });

  els.adminProductsTbody.addEventListener("change", async (e) => {
    const toggle = e.target.closest('input[data-action="toggle-active"]');
    if (!toggle || !supabase) return;

    const id = toggle.dataset.id;
    const nextActive = toggle.checked;
    const { error } = await supabase
      .from("products")
      .update({ is_active: nextActive })
      .eq("id", id);

    if (error) {
      toggle.checked = !nextActive;
      return showToast(error.message, "error");
    }
    showToast(
      nextActive ? "Đã bật theo dõi giá hằng ngày." : "Đã tạm tắt theo dõi giá.",
      "success",
    );
    await loadAdminData();
  });

  els.adminProductsTbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn || !supabase) return;

    const { action, id, value, price } = btn.dataset;
    if (action === "toggle-featured") {
      const { error } = await supabase
        .from("products")
        .update({ is_featured: value !== "true" })
        .eq("id", id);
      if (error) return showToast(error.message, "error");
      showToast("Đã cập nhật trạng thái nổi bật.", "success");
      await loadAdminData();
    } else if (action === "update-price") {
      const input = window.prompt("Nhập giá mới (VND) để ghi thêm mốc vào lịch sử giá:", price);
      if (input === null) return;
      const newPrice = Number(input.replace(/[^\d]/g, ""));
      if (!Number.isFinite(newPrice) || newPrice < 0) {
        return showToast("Giá nhập không hợp lệ.", "error");
      }
      const { error } = await supabase.from("price_history").insert({
        product_id: id,
        price: Math.round(newPrice),
      });
      if (error) return showToast(error.message, "error");
      showToast("Đã thêm mốc giá mới!", "success");
      await loadAdminData();
    } else if (action === "delete") {
      if (!window.confirm("Xóa sản phẩm này và toàn bộ lịch sử giá của nó?")) return;
      const { error } = await supabase.from("products").delete().eq("id", id);
      if (error) return showToast(error.message, "error");
      showToast("Đã xóa sản phẩm.", "success");
      await loadAdminData();
    }
  });
}

async function init() {
  populateCategories();
  setupBookmarklet();
  bindEvents();

  if (!isSupabaseConfigured() || !supabase) {
    els.configWarning.classList.remove("hidden");
    return;
  }

  const { data } = await supabase.auth.getSession();
  await renderAuthState(data.session);

  supabase.auth.onAuthStateChange((_event, session) => {
    renderAuthState(session);
  });
}

init();
