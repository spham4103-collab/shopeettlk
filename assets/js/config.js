// ============================================================================
// Cấu hình kết nối Supabase cho Frontend (chỉ dùng Publishable / Anon Key)
// TUYỆT ĐỐI KHÔNG đưa SERVICE_ROLE_KEY vào file này.
// ============================================================================

export const SUPABASE_URL = "https://cleckzdjvotcfysstkqk.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable__GIF3KBamhoYdYvR-qbqNQ_uw8n9eLU";

export const SITE_CONFIG = {
  brandName: "ShopeeTrack",
  tagline: "Soi Lịch Sử Giá & Săn Deal Shopee Chuẩn Xác",
  pageSize: 12,
  defaultCategories: [
    "Tổng hợp",
    "Điện tử & Công nghệ",
    "Gia dụng & Đời sống",
    "Thời trang",
    "Mỹ phẩm & Làm đẹp",
    "Mẹ & Bé",
    "Thể thao & Du lịch",
    "Phụ kiện",
  ],
};

export function isSupabaseConfigured() {
  return (
    Boolean(SUPABASE_URL) &&
    Boolean(SUPABASE_ANON_KEY) &&
    !SUPABASE_URL.includes("YOUR_PROJECT_REF") &&
    !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY")
  );
}
