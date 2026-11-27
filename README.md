# ShopeeTrack — Website Tổng Hợp Deal Shopee Affiliate &amp; Theo Dõi Lịch Sử Giá

Hệ thống web theo dõi lịch sử biến động giá sản phẩm Shopee (mô hình BeeCost / MuaThôngMinh) kết hợp tự động tạo link Shopee Affiliate, chạy thuần Frontend tĩnh (HTML5 + Tailwind CSS CDN + Vanilla JS ES Modules + Chart.js) trên **GitHub Pages / Netlify**, Backend **Supabase** (PostgreSQL + Auth + Edge Functions) và đồng bộ giá tự động bằng **GitHub Actions**.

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

### Bước 4: Deploy Supabase Edge Functions &amp; Thiết lập Secrets
Cài [Supabase CLI](https://supabase.com/docs/guides/cli) và đăng nhập từ thư mục gốc dự án:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
```

Thiết lập các biến môi trường bí mật (Secrets) cho Edge Functions:
```bash
supabase secrets set \
  SHOPEE_APP_ID="YOUR_SHOPEE_AFFILIATE_APP_ID" \
  SHOPEE_APP_SECRET="YOUR_SHOPEE_AFFILIATE_APP_SECRET" \
  CRON_SECRET="MOT_CHUOI_BI_MAT_NGAU_NHIEN_DAI"
```

> **Lưu ý:** `SUPABASE_URL`, `SUPABASE_ANON_KEY` và `SUPABASE_SERVICE_ROLE_KEY` được Supabase tự động inject sẵn vào Edge Functions.

Deploy 3 Edge Functions:
```bash
supabase functions deploy add-product --no-verify-jwt
supabase functions deploy check-product-link --no-verify-jwt
supabase functions deploy sync-prices --no-verify-jwt
```

> Vì sao dùng `--no-verify-jwt`? Cả hai function đều tự xác thực bảo mật chặt chẽ bên trong code (`add-product` kiểm tra `auth.getUser()` + bảng `public.admin_users`; `sync-prices` kiểm tra `x-cron-secret` hoặc tài khoản Admin), giúp tránh lỗi gateway khi bạn dùng GitHub Actions hoặc key mới của Supabase.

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
