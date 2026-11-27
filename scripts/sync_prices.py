#!/usr/bin/env python3
"""
Script đồng bộ giá sản phẩm Shopee bằng Playwright (Network Interception)
kết hợp persistent browser profile để vượt anti-bot mà không cần Shopee Open API.

Cài đặt:
  pip install -r scripts/requirements.txt
  playwright install chromium

Đăng nhập lần đầu (lưu cookie vào ./shopee_browser_profile):
  python scripts/sync_prices.py --login

Chạy đồng bộ giá:
  python scripts/sync_prices.py
"""

from __future__ import annotations

import argparse
import os
import random
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent

load_dotenv(BASE_DIR / ".env")
load_dotenv(PROJECT_ROOT / ".env")

SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").rstrip("/")
SUPABASE_SERVICE_KEY = (
    os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    or os.getenv("SUPABASE_SECRET_KEY")
    or ""
).strip()
PROFILE_DIR = Path(
    os.getenv("SHOPEE_PROFILE_DIR") or (BASE_DIR / "shopee_browser_profile")
).resolve()
MIN_DELAY_SEC = float(os.getenv("MIN_DELAY_SEC") or "4.0")
MAX_DELAY_SEC = float(os.getenv("MAX_DELAY_SEC") or "8.0")


def normalize_shopee_price(raw_val: Any) -> int | None:
    if raw_val is None or raw_val == "":
        return None
    try:
        num = float(re.sub(r"[^\d.]", "", str(raw_val)))
    except ValueError:
        return None
    if num <= 0:
        return None
    # Đơn vị giá nội bộ của Shopee nhân 100.000
    if num >= 100_000_000:
        num = num / 100_000
    return int(round(num))


def build_supabase_headers() -> dict[str, str]:
    return {
        "apikey": SUPABASE_SERVICE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_KEY}",
        "Content-Type": "application/json",
    }


def fetch_target_products(limit: int | None = None) -> list[dict[str, Any]]:
    """Lấy tất cả sản phẩm is_active = true HOẶC current_price = 0."""
    url = (
        f"{SUPABASE_URL}/rest/v1/products"
        "?select=id,shop_id,item_id,title,image_url,shop_name,current_price,original_price,min_price,max_price,is_active,view_count"
        "&or=(is_active.eq.true,current_price.eq.0)"
        "&order=current_price.asc,view_count.desc,last_synced_at.asc"
    )
    if limit and limit > 0:
        url += f"&limit={limit}"

    resp = requests.get(url, headers=build_supabase_headers(), timeout=20)
    resp.raise_for_status()
    return resp.json()


def parse_shopee_api_payload(payload: dict[str, Any]) -> dict[str, Any] | None:
    data = payload.get("data")
    if not isinstance(data, dict):
        return None

    # /api/v4/pdp/get_pc trả data.item, /api/v4/item/get trả thẳng data
    item = data.get("item") if isinstance(data.get("item"), dict) else data
    if not isinstance(item, dict):
        return None

    price = normalize_shopee_price(item.get("price_min") or item.get("price"))
    if not price:
        return None

    orig_price = normalize_shopee_price(
        item.get("price_max_before_discount") or item.get("price_before_discount")
    )
    image_hash = item.get("image")
    image_url = f"https://down-vn.img.susercontent.com/file/{image_hash}" if image_hash else None
    rating_obj = item.get("item_rating") if isinstance(item.get("item_rating"), dict) else {}
    rating_star = round(float(rating_obj.get("rating_star") or 0), 2)
    sold_count = int(item.get("historical_sold") or item.get("sold") or 0)

    shop_detailed = data.get("shop_detailed") if isinstance(data.get("shop_detailed"), dict) else {}
    shop_name = shop_detailed.get("name")
    title = item.get("title") or item.get("name")

    return {
        "title": str(title).strip() if title else None,
        "image_url": image_url,
        "price": price,
        "original_price": orig_price if (orig_price and orig_price > price) else None,
        "sold_count": sold_count,
        "rating_star": rating_star,
        "shop_name": str(shop_name).strip() if shop_name else None,
    }


def update_product_and_history(product: dict[str, Any], info: dict[str, Any]) -> bool:
    new_price = int(info["price"])
    old_price = int(product.get("current_price") or 0)

    patch_payload: dict[str, Any] = {
        "last_synced_at": datetime.now(timezone.utc).isoformat(),
    }
    if info.get("title"):
        patch_payload["title"] = info["title"]
    if info.get("image_url"):
        patch_payload["image_url"] = info["image_url"]
    if info.get("shop_name"):
        patch_payload["shop_name"] = info["shop_name"]
    if info.get("sold_count") is not None:
        patch_payload["sold_count"] = int(info["sold_count"])
    if info.get("rating_star") is not None:
        patch_payload["rating_star"] = float(info["rating_star"])

    if old_price <= 0:
        patch_payload["current_price"] = new_price
        patch_payload["min_price"] = new_price
        patch_payload["max_price"] = new_price
        patch_payload["avg_price"] = new_price

    patch_url = f"{SUPABASE_URL}/rest/v1/products?id=eq.{product['id']}"
    r_patch = requests.patch(patch_url, headers=build_supabase_headers(), json=patch_payload, timeout=15)
    r_patch.raise_for_status()

    hist_payload: dict[str, Any] = {
        "product_id": product["id"],
        "price": new_price,
    }
    if info.get("original_price"):
        hist_payload["original_price"] = int(info["original_price"])

    hist_url = f"{SUPABASE_URL}/rest/v1/price_history"
    r_hist = requests.post(hist_url, headers=build_supabase_headers(), json=hist_payload, timeout=15)
    r_hist.raise_for_status()

    return old_price != new_price


def write_sync_log(total: int, updated: int, failed: int, errors: list[dict[str, Any]]) -> None:
    try:
        requests.post(
            f"{SUPABASE_URL}/rest/v1/sync_logs",
            headers=build_supabase_headers(),
            json={
                "triggered_by": "cron",
                "total_checked": total,
                "updated_count": updated,
                "failed_count": failed,
                "details": {"source": "playwright_local_sync", "errors": errors[:20]},
            },
            timeout=15,
        )
    except Exception as exc:
        print(f"[WARN] Không ghi được sync_logs: {exc}")


def run_login_flow() -> int:
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    print(f"[LOGIN] Đang mở trình duyệt Chromium (profile: {PROFILE_DIR})...")
    print("[LOGIN] Hãy đăng nhập tài khoản Shopee trên cửa sổ vừa mở.")
    print("[LOGIN] Sau khi đăng nhập xong và vào trang chủ Shopee, quay lại đây nhấn Enter để lưu session.")

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE_DIR),
            headless=False,
            viewport={"width": 1280, "height": 840},
            locale="vi-VN",
        )
        page = context.pages[0] if context.pages else context.new_page()
        page.goto("https://shopee.vn/buyer/login", wait_until="domcontentloaded", timeout=30000)
        input("\n>>> Nhấn Enter sau khi đã đăng nhập Shopee thành công để lưu cookie & đóng trình duyệt...")
        context.close()

    print("[LOGIN] Đã lưu phiên đăng nhập Shopee thành công!")
    return 0


def run_sync(headless: bool, dry_run: bool, limit: int) -> int:
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        print("[ERROR] Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY trong file .env", file=sys.stderr)
        return 1

    products = fetch_target_products(limit=limit or None)
    print(f"[INFO] Tìm thấy {len(products)} sản phẩm cần đồng bộ (is_active=true hoặc current_price=0).")
    if not products:
        return 0

    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    updated_count = 0
    failed_count = 0
    errors: list[dict[str, Any]] = []

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE_DIR),
            headless=headless,
            viewport={"width": 1366, "height": 860},
            locale="vi-VN",
            args=["--disable-blink-features=AutomationControlled"],
        )
        page = context.pages[0] if context.pages else context.new_page()

        for idx, prod in enumerate(products, start=1):
            shop_id = int(prod["shop_id"])
            item_id = int(prod["item_id"])
            target_url = f"https://shopee.vn/product/{shop_id}/{item_id}"
            print(f"[{idx}/{len(products)}] Đang quét item_id={item_id} (shop_id={shop_id})...", end=" ", flush=True)

            captured_info: dict[str, Any] | None = None

            def handle_response(response) -> None:
                nonlocal captured_info
                if captured_info is not None:
                    return
                resp_url = response.url
                if "/api/v4/pdp/get_pc" in resp_url or "/api/v4/item/get" in resp_url:
                    if response.status == 200:
                        try:
                            parsed = parse_shopee_api_payload(response.json())
                            if parsed:
                                captured_info = parsed
                        except Exception:
                            pass

            page.on("response", handle_response)
            try:
                page.goto(target_url, wait_until="domcontentloaded", timeout=25000)
                deadline = time.time() + 12.0
                while captured_info is None and time.time() < deadline:
                    if "/buyer/login" in page.url:
                        break
                    page.wait_for_timeout(400)
            except Exception as nav_exc:
                print(f"FAIL (navigation: {nav_exc})")
                failed_count += 1
                errors.append({"item_id": item_id, "reason": str(nav_exc)})
                page.remove_listener("response", handle_response)
                continue
            finally:
                try:
                    page.remove_listener("response", handle_response)
                except Exception:
                    pass

            if "/buyer/login" in page.url:
                msg = "Bị chuyển về trang đăng nhập Shopee — hãy chạy lại: python scripts/sync_prices.py --login"
                print(f"FAIL - {msg}")
                failed_count += 1
                errors.append({"item_id": item_id, "reason": msg})
                break

            if not captured_info or not captured_info.get("price"):
                msg = "Không bắt được JSON từ /api/v4/pdp/get_pc hoặc /api/v4/item/get"
                print(f"FAIL - {msg}")
                failed_count += 1
                errors.append({"item_id": item_id, "reason": msg})
            else:
                if dry_run:
                    print(
                        f"OK (dry-run) -> {captured_info['price']:,}đ | {str(captured_info.get('title') or '')[:45]}"
                    )
                else:
                    changed = update_product_and_history(prod, captured_info)
                    if changed:
                        updated_count += 1
                    print(
                        f"OK -> {captured_info['price']:,}đ ({'Đổi giá' if changed else 'Giữ nguyên'})"
                    )

            if idx < len(products):
                delay = random.uniform(MIN_DELAY_SEC, max(MIN_DELAY_SEC, MAX_DELAY_SEC))
                time.sleep(delay)

        context.close()

    if not dry_run:
        write_sync_log(len(products), updated_count, failed_count, errors)

    print(f"\n[DONE] Tổng kiểm tra: {len(products)} | Đổi giá: {updated_count} | Lỗi: {failed_count}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Đồng bộ giá Shopee bằng Playwright Network Interception (không cần Open API)."
    )
    parser.add_argument(
        "--login",
        action="store_true",
        help="Mở trình duyệt để đăng nhập Shopee 1 lần và lưu session.",
    )
    parser.add_argument(
        "--headless",
        action="store_true",
        help="Chạy ẩn trình duyệt (mặc định mở cửa sổ để hạn chế bị Shopee chặn).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chỉ kiểm tra giá, không ghi lên Supabase.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=0,
        help="Giới hạn số sản phẩm quét trong lần chạy.",
    )
    args = parser.parse_args()

    if args.login:
        return run_login_flow()
    return run_sync(headless=args.headless, dry_run=args.dry_run, limit=args.limit)


if __name__ == "__main__":
    raise SystemExit(main())
