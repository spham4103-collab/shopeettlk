# ShopeeTrack — Website Tổng Hợp Deal Shopee Affiliate &amp; Theo Dõi Lịch Sử Giá

- **Tạo link Affiliate chuẩn `an_redir` (KHÔNG cần Shopee Open API):** Tự động làm sạch URL gốc (`https://shopee.vn/product/{shop_id}/{item_id}`), xóa toàn bộ tracking rác và gắn `affiliate_id` + `sub_id` từ bảng `app_settings`.
- **Script đồng bộ giá Python (`scripts/sync_prices.py`):** Chạy từ máy cá nhân (IP Việt Nam) hoặc Task Scheduler / VPS để cập nhật giá thực tế cho các sản phẩm `is_active = true` hoặc `current_price = 0`.

---

## 1. Cấu trúc thư mục

```text
/
├── index.html                  # Trang chủ hiển thị deal & danh sách sản phẩm
├── product.html                # Trang chi tiết sản phẩm & biểu đồ lịch sử giá
├── admin.html                  # Trang quản trị (đăng nhập, thêm link Shopee, quản lý SP)
├── assets/
│   ├── css/style.css           # Custom CSS bổ sung
│   └── js/
│       ├── config.js           # Chứa SUPABASE_URL và SUPABASE_ANON_KEY
│       ├── supabaseClient.js   # Khởi tạo kết nối Supabase
│       ├── utils.js            # Format tiền VND, tính % giảm, phân loại nhãn giá
│       ├── main.js             # Logic trang chủ (lọc, tìm kiếm, phân trang)
│       ├── product.js          # Logic trang chi tiết & vẽ biểu đồ Chart.js
│       └── admin.js            # Logic trang quản trị & gọi Edge Function
├── supabase/
│   ├── schema.sql              # Toàn bộ câu lệnh tạo bảng, index và RLS policies
│   └── functions/
│       ├── add-product/index.ts        # Giải mã link Shopee, gọi API lấy info + tạo link Aff (Admin)
│       ├── check-product-link/index.ts # Tra cứu giá & tạo link Aff công khai cho khách (Cache-first)
│       └── sync-prices/index.ts        # Quét cập nhật giá toàn bộ sản phẩm đang active (ưu tiên view cao)
├── .github/workflows/
│   └── sync-prices.yml         # Cron job chạy lúc 00:05 và 12:05 (giờ VN)
└── README.md                   # Hướng dẫn cấu hình từng bước
```

---

## 2. Hướng dẫn cấu hình từng bước

### Bước 1: Tạo Project Supabase &amp; Khởi tạo Database
1. Đăng nhập [Supabase Dashboard](https://supabase.com/dashboard) và tạo một Project mới.
2. Vào **SQL Editor** -> dán toàn bộ nội dung file [`supabase/schema.sql`](./supabase/schema.sql) và bấm **Run**.
3. Kiểm tra lại trong **Table Editor** đã có đủ 4 bảng: `products`, `price_history`, `sync_logs`, `admin_users`.

### Bước 2: Tạo tài khoản Admin
1. Trong Supabase Dashboard, vào **Authentication → Users → Add user → Create new user** (nhập Email và Mật khẩu).
2. Copy **User UID** vừa tạo.
3. Quay lại **SQL Editor**, chạy lệnh sau để cấp quyền Admin:
   ```sql
   insert into public.admin_users (user_id, email)
   values ('DAN_USER_UID_VAO_DAY', 'admin@example.com');
   ```

### Bước 3: Cấu hình Frontend (`assets/js/config.js`)
1. Vào **Project Settings → API** trong Supabase Dashboard để lấy:
   - `Project URL` (`https://<project-ref>.supabase.co`)
   - `anon / publishable key`
2. Mở file [`assets/js/config.js`](./assets/js/config.js) và điền hai giá trị trên:
   ```js
   export const SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co";
   export const SUPABASE_ANON_KEY = "YOUR_SUPABASE_ANON_KEY";
   ```

### Bước 4: Cấu hình Shopee Affiliate ID &amp; Deploy Edge Functions
1. Đăng nhập trang Quản trị (`admin.html`) và nhập **Shopee Affiliate ID** của bạn vào ô cấu hình ở đầu trang (hoặc sửa trực tiếp trong bảng `public.app_settings`).
2. Deploy 3 Edge Functions (`--no-verify-jwt`):
```bash
supabase functions deploy add-product --no-verify-jwt
supabase functions deploy check-product-link --no-verify-jwt
supabase functions deploy sync-prices --no-verify-jwt
```

### Bước 5: Đồng bộ giá tự động bằng Playwright (`scripts/sync_prices.py`)
Sử dụng Playwright + Network Interception (`page.on("response")`) bắt JSON từ `/api/v4/pdp/get_pc` hoặc `/api/v4/item/get` và lưu session đăng nhập vào `./shopee_browser_profile`:

```bash
cd d:\MCP_Servers\shopee-price-tracker
pip install -r scripts/requirements.txt
playwright install chromium
copy scripts\.env.example scripts\.env
# Điền SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY vào scripts/.env

# Đăng nhập Shopee 1 lần duy nhất để lưu cookie:
python scripts/sync_prices.py --login

# Chạy đồng bộ giá (nghỉ 4-8s giữa mỗi sản phẩm):
python scripts/sync_prices.py
```
Tùy chọn:
- `python scripts/sync_prices.py --dry-run --limit 5` (chạy thử không ghi DB)
- `python scripts/sync_prices.py --headless` (chạy ẩn trình duyệt)
- **1-Click Chrome Bookmarklet:** Mở `admin.html`, kéo nút **Lấy Deal Shopee** lên thanh Bookmark. Khi đang xem sản phẩm trên `shopee.vn`, bấm vào Bookmark đó để tự lấy tên, ảnh, giá và mở sẵn form thêm deal + link `an_redir`.

### Bước 5: Cấu hình GitHub Actions tự động đồng bộ giá
1. Đẩy source code lên GitHub repository của bạn.
2. Vào **Settings → Secrets and variables → Actions → New repository secret**, thêm 3 secrets:
   - `SUPABASE_URL`: URL project Supabase của bạn (không có dấu `/` ở cuối)
   - `SUPABASE_ANON_KEY`: Anon key của Supabase
   - `CRON_SECRET`: Đúng chuỗi `CRON_SECRET` bạn đã set ở Bước 4
3. Workflow [`.github/workflows/sync-prices.yml`](./.github/workflows/sync-prices.yml) sẽ tự động chạy lúc **00:05** và **12:05** (giờ Việt Nam UTC+7, tức `17:05` và `05:05` UTC). Bạn có thể vào tab **Actions → Sync Shopee Product Prices → Run workflow** để chạy thử ngay.

### Bước 6: Deploy Frontend lên GitHub Pages hoặc Netlify
- **GitHub Pages:** Vào **Settings → Pages → Source: Deploy from a branch (`main` / `/ (root)`)**. Mọi đường dẫn trong HTML/JS đều dùng đường dẫn tương đối (`./assets/...`), chạy tốt cả ở subpath `https://username.github.io/repo-name/`.
- **Netlify:** Kéo thả thư mục dự án lên Netlify Drop hoặc kết nối repo Git (Build command: để trống, Publish directory: `.`).

---

## 3. Chạy thử trên máy cá nhân (Local Dev)
Vì dự án dùng ES Modules (`<script type="module">`), bạn cần mở qua HTTP server (không mở trực tiếp bằng `file://`):

```bash
npx serve .
# hoặc
python -m http.server 8080
```
Sau đó mở `http://localhost:8080` để xem trang chủ và `http://localhost:8080/admin.html` để đăng nhập quản trị.
