#!/usr/bin/env python3
"""
Script đồng bộ giá sản phẩm Shopee từ máy cá nhân / VPS (IP Việt Nam) lên Supabase.
Không cần Shopee Open API.

Cài đặt:
  pip install -r scripts/requirements.txt
Chạy:
  python scripts/sync_prices.py
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests
from bs4 import BeautifulSoup
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent

# Ưu tiên đọc scripts/.env, sau đó tới .env ở root
load_dotenv(BASE_DIR / ".env")
load_dotenv(PROJECT_ROOT / ".env")

SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").rstrip("/")
SUPABASE_SERVICE_KEY = (
    os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    or os.getenv("SUPABASE_SECRET_KEY")
    or ""
).strip()
SCRAPER_API_URL = (os.getenv("SCRAPER_API_URL") or "").strip()
SHOPEE_COOKIE = (os.getenv("SHOPEE_COOKIE") or "").strip()
MIN_DELAY_SEC = float(os.getenv("MIN_DELAY_SEC") or "2.0")
MAX_DELAY_SEC = float(os.getenv("MAX_DELAY_SEC") or "5.0")


def normalize_shopee_price(raw_val: Any) -> int | None:
    if raw_val is None or raw_val == "":
        return None
    try:
        num = float(re.sub(r"[^\d.]", "", str(raw_val)))
    except ValueError:
        return None
    if num <= 0:
        return None
    # Shopee API nội bộ thường trả giá theo đơn vị 10^-5 VND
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
    """Lấy tất cả sản phẩm is_active = true HOẶC current_price = 0 (mới tra cứu chưa có giá)."""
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


def build_http_session() -> requests.Session:
    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8",
            "Referer": "https://shopee.vn/",
        }
    )
    if SHOPEE_COOKIE:
        session.headers["Cookie"] = SHOPEE_COOKIE

    http_proxy = os.getenv("HTTP_PROXY") or os.getenv("http_proxy")
    https_proxy = os.getenv("HTTPS_PROXY") or os.getenv("https_proxy")
    if http_proxy or https_proxy:
        session.proxies.update(
            {
                k: v
                for k, v in {"http": http_proxy, "https": https_proxy}.items()
                if v
            }
        )
    return session


def extract_from_html(html: str) -> dict[str, Any] | None:
    soup = BeautifulSoup(html, "html.parser")
    result: dict[str, Any] = {}

    # 1. JSON-LD schema Product
    for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
        raw = (script.string or "").strip()
        if not raw:
            continue
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            continue
        items = parsed if isinstance(parsed, list) else [parsed]
        for item in items:
            if isinstance(item, dict) and item.get("@type") == "Product":
                if item.get("name"):
                    result.setdefault("title", str(item["name"]).strip())
                img = item.get("image")
                if img:
                    result.setdefault("image_url", str(img[0] if isinstance(img, list) else img))
                offers = item.get("offers") or {}
                if isinstance(offers, dict):
                    p = normalize_shopee_price(
                        offers.get("lowPrice") or offers.get("price") or offers.get("highPrice")
                    )
                    if p:
                        result.setdefault("price", p)
                brand = item.get("brand")
                if isinstance(brand, dict) and brand.get("name"):
                    result.setdefault("shop_name", str(brand["name"]).strip())

    # 2. Fallback OpenGraph meta tags
    if "title" not in result:
        og_title = soup.find("meta", property="og:title")
        if og_title and og_title.get("content"):
            text = str(og_title["content"]).strip()
            if not re.search(r"shopee việt nam|đăng nhập|login", text, re.I):
                result["title"] = re.sub(r"\s*\|\s*Shopee Việt Nam$", "", text).strip()

    if "image_url" not in result:
        og_img = soup.find("meta", property="og:image")
        if og_img and og_img.get("content", "").startswith("http"):
            result["image_url"] = og_img["content"]

    if "price" not in result:
        meta_price = soup.find("meta", property="product:price:amount")
        if meta_price and meta_price.get("content"):
            p = normalize_shopee_price(meta_price["content"])
            if p:
                result["price"] = p

    return result if result.get("price") else None


def fetch_shopee_product_info(
    session: requests.Session, shop_id: int, item_id: int
) -> dict[str, Any] | None:
    clean_url = f"https://shopee.vn/product/{shop_id}/{item_id}"

    # Cách 1: Dùng SCRAPER_API_URL nếu cấu hình
    if SCRAPER_API_URL:
        target = (
            SCRAPER_API_URL.replace("{url}", quote(clean_url, safe=""))
            if "{url}" in SCRAPER_API_URL
            else f"{SCRAPER_API_URL}{'&' if '?' in SCRAPER_API_URL else '?'}url={quote(clean_url, safe='')}"
        )
        r = session.get(target, timeout=20)
        if r.ok:
            ctype = r.headers.get("content-type", "")
            if "application/json" in ctype:
                data = r.json()
                p = normalize_shopee_price(data.get("price") or data.get("current_price"))
                if p:
                    return {
                        "title": data.get("title") or data.get("name"),
                        "image_url": data.get("image_url") or data.get("image"),
                        "price": p,
                        "original_price": normalize_shopee_price(data.get("original_price")),
                        "sold_count": int(data.get("sold_count") or data.get("sales") or 0),
                        "rating_star": float(data.get("rating_star") or 0),
                        "shop_name": data.get("shop_name"),
                    }
            parsed_html = extract_from_html(r.text)
            if parsed_html:
                return parsed_html

    # Cách 2: Shopee v4 PDP endpoint (chạy tốt từ IP dân cư VN)
    pdp_url = f"https://shopee.vn/api/v4/pdp/get_pc?shop_id={shop_id}&item_id={item_id}"
    try:
        r = session.get(pdp_url, headers={"Accept": "application/json"}, timeout=15)
        if r.ok:
            payload = r.json()
            item = (payload.get("data") or {}).get("item") or {}
            shop_info = (payload.get("data") or {}).get("shop_detailed") or {}
            price = normalize_shopee_price(item.get("price_min") or item.get("price"))
            if price:
                orig_price = normalize_shopee_price(
                    item.get("price_max_before_discount") or item.get("price_before_discount")
                )
                image_hash = item.get("image")
                image_url = f"https://down-vn.img.susercontent.com/file/{image_hash}" if image_hash else None
                rating = ((item.get("item_rating") or {}).get("rating_star")) or 0
                return {
                    "title": item.get("title"),
                    "image_url": image_url,
                    "price": price,
                    "original_price": orig_price if (orig_price and orig_price > price) else None,
                    "sold_count": int(item.get("historical_sold") or item.get("sold") or 0),
                    "rating_star": round(float(rating), 2),
                    "shop_name": shop_info.get("name"),
                }
    except Exception:
        pass

    # Cách 3: Fallback endpoint v4/item/get
    item_url = f"https://shopee.vn/api/v4/item/get?itemid={item_id}&shopid={shop_id}"
    try:
        r = session.get(item_url, headers={"Accept": "application/json"}, timeout=15)
        if r.ok:
            item = (r.json() or {}).get("data") or {}
            price = normalize_shopee_price(item.get("price_min") or item.get("price"))
            if price:
                orig_price = normalize_shopee_price(item.get("price_before_discount"))
                image_hash = item.get("image")
                image_url = f"https://down-vn.img.susercontent.com/file/{image_hash}" if image_hash else None
                rating = ((item.get("item_rating") or {}).get("rating_star")) or 0
                return {
                    "title": item.get("name"),
                    "image_url": image_url,
                    "price": price,
                    "original_price": orig_price if (orig_price and orig_price > price) else None,
                    "sold_count": int(item.get("historical_sold") or item.get("sold") or 0),
                    "rating_star": round(float(rating), 2),
                    "shop_name": None,
                }
    except Exception:
        pass

    # Cách 4: Fallback HTML JSON-LD / OpenGraph
    try:
        r = session.get(clean_url, timeout=15)
        if r.ok:
            return extract_from_html(r.text)
    except Exception:
        pass

    return None


def update_product_and_history(product: dict[str, Any], info: dict[str, Any]) -> bool:
    new_price = int(info["price"])
    old_price = int(product.get("current_price") or 0)

    # Cập nhật metadata mới nhất
    patch_payload: dict[str, Any] = {
        "last_synced_at": datetime.now(timezone.utc).isoformat(),
    }
    if info.get("title"):
        patch_payload["title"] = str(info["title"]).strip()
    if info.get("image_url"):
        patch_payload["image_url"] = info["image_url"]
    if info.get("shop_name"):
        patch_payload["shop_name"] = info["shop_name"]
    if info.get("sold_count") is not None:
        patch_payload["sold_count"] = int(info["sold_count"])
    if info.get("rating_star") is not None:
        patch_payload["rating_star"] = float(info["rating_star"])

    # Nếu sản phẩm từng có current_price = 0 (placeholder), xóa mốc 0 nếu có hoặc ghi đè min/max trước
    if old_price <= 0:
        patch_payload["current_price"] = new_price
        patch_payload["min_price"] = new_price
        patch_payload["max_price"] = new_price
        patch_payload["avg_price"] = new_price

    patch_url = f"{SUPABASE_URL}/rest/v1/products?id=eq.{product['id']}"
    r_patch = requests.patch(patch_url, headers=build_supabase_headers(), json=patch_payload, timeout=15)
    r_patch.raise_for_status()

    # Chèn bản ghi mới vào price_history (Trigger DB sẽ tự tính min/max/avg/discount/trend)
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
                "details": {"source": "python_local_sync", "errors": errors[:20]},
            },
            timeout=15,
        )
    except Exception as exc:
        print(f"[WARN] Không ghi được sync_logs: {exc}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Đồng bộ giá Shopee lên Supabase (không cần Open API).")
    parser.add_argument("--dry-run", action="store_true", help="Chỉ kiểm tra giá, không ghi lên Supabase.")
    parser.add_argument("--limit", type=int, default=0, help="Giới hạn số sản phẩm kiểm tra.")
    args = parser.parse_args()

    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        print("[ERROR] Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY trong file .env", file=sys.stderr)
        return 1

    products = fetch_target_products(limit=args.limit or None)
    print(f"[INFO] Tìm thấy {len(products)} sản phẩm cần đồng bộ (is_active=true hoặc chưa có giá).")
    if not products:
        return 0

    session = build_http_session()
    updated_count = 0
    failed_count = 0
    errors: list[dict[str, Any]] = []

    for idx, prod in enumerate(products, start=1):
        shop_id = int(prod["shop_id"])
        item_id = int(prod["item_id"])
        print(f"[{idx}/{len(products)}] Đang lấy giá item_id={item_id} (shop_id={shop_id})...", end=" ")

        info = fetch_shopee_product_info(session, shop_id, item_id)
        if not info or not info.get("price"):
            failed_count += 1
            msg = "Không lấy được giá (có thể bị Shopee chặn IP/captcha)"
            print(f"FAIL - {msg}")
            errors.append({"item_id": item_id, "reason": msg})
        else:
            if args.dry_run:
                print(f"OK (dry-run) -> {info['price']:,}đ | {str(info.get('title') or '')[:45]}")
            else:
                changed = update_product_and_history(prod, info)
                if changed:
                    updated_count += 1
                print(f"OK -> {info['price']:,}đ ({'Đổi giá' if changed else 'Giữ nguyên'})")

        if idx < len(products):
            delay = random.uniform(MIN_DELAY_SEC, max(MIN_DELAY_SEC, MAX_DELAY_SEC))
            time.sleep(delay)

    if not args.dry_run:
        write_sync_log(len(products), updated_count, failed_count, errors)

    print(
        f"\n[DONE] Tổng kiểm tra: {len(products)} | Đổi giá: {updated_count} | Lỗi: {failed_count}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
