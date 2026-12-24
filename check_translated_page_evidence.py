#!/usr/bin/env python3
"""Experiment 4: inspect Google-Translate-rendered Mercado Libre page evidence.

No login, proxy, CAPTCHA solving, or access-control bypass. This produces
evidence-based candidate classifications, not a guarantee of live availability
or proof that a complaint caused removal.
"""
import csv
import json
import re
import time
from datetime import datetime, timezone
from html import unescape
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent
INPUT = ROOT / "URLs.txt"
OUTPUT = ROOT / "status_evidence.csv"
TIMEOUT = 35

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "es-419,es;q=0.9,en;q=0.7",
}


def translated_url(original):
    p = urlsplit(original)
    host = (p.hostname or "").replace(".", "-") + ".translate.goog"
    q = list(parse_qsl(p.query, keep_blank_values=True))
    q.extend([("_x_tr_sl", "auto"), ("_x_tr_tl", "en"), ("_x_tr_hl", "en")])
    return urlunsplit((p.scheme or "https", host, p.path, urlencode(q), ""))


def get_identifier(url):
    p = urlsplit(url)
    path = p.path
    m = re.search(r"/up/(ML[A-Z]{1,2}U\d+)", path, re.I)
    if m:
        return m.group(1).upper(), "USER_PRODUCT_ID"
    m = re.search(r"/p/(ML[A-Z]{1,2}\d+)", path, re.I)
    if m:
        return m.group(1).upper(), "CATALOG_PRODUCT_ID"
    m = re.search(r"/(ML[A-Z]{1,2})-?(\d+)(?:[-_/?.]|$)", path, re.I)
    if m:
        return (m.group(1) + m.group(2)).upper(), "ITEM_ID"
    return "", "UNKNOWN"


def fetch(url):
    req = Request(url, headers=HEADERS)
    try:
        with urlopen(req, timeout=TIMEOUT) as r:
            return r.status, r.geturl(), r.headers.get("Content-Type", ""), r.read(4_000_000), ""
    except HTTPError as e:
        return e.code, e.geturl(), e.headers.get("Content-Type", ""), e.read(1_000_000), str(e)
    except Exception as e:
        return 0, "", "", b"", f"{type(e).__name__}: {e}"


def flatten_json(value):
    if isinstance(value, dict):
        yield value
        for v in value.values():
            yield from flatten_json(v)
    elif isinstance(value, list):
        for v in value:
            yield from flatten_json(v)


def jsonld_products(soup):
    products = []
    for node in soup.find_all("script", attrs={"type": re.compile("ld\\+json", re.I)}):
        raw = node.string or node.get_text()
        if not raw:
            continue
        try:
            parsed = json.loads(raw)
        except Exception:
            continue
        for obj in flatten_json(parsed):
            typ = obj.get("@type", "")
            types = typ if isinstance(typ, list) else [typ]
            if any(str(t).lower() == "product" for t in types):
                products.append(obj)
    return products


def get_offers(product):
    offers = product.get("offers", [])
    if isinstance(offers, dict):
        offers = [offers]
    return offers if isinstance(offers, list) else []


def norm(s):
    return re.sub(r"\s+", " ", unescape(str(s or ""))).strip()


def inspect_page(original, route="GOOGLE_TRANSLATE"):
    identifier, id_type = get_identifier(original)
    requested = translated_url(original) if route == "GOOGLE_TRANSLATE" else original
    status, final_url, content_type, raw, error = fetch(requested)
    html = raw.decode("utf-8", errors="replace")
    soup = BeautifulSoup(html, "html.parser") if html else BeautifulSoup("", "html.parser")

    title = norm(soup.title.get_text(" ", strip=True)) if soup.title else ""
    canonical_tag = soup.find("link", rel=lambda x: x and "canonical" in x)
    canonical = canonical_tag.get("href", "") if canonical_tag else ""
    text = norm(soup.get_text(" ", strip=True))
    low = text.lower()

    # Collect structured product data and availability from Schema.org JSON-LD.
    products = jsonld_products(soup)
    product_names, availability_values, prices = [], [], []
    for product in products:
        if product.get("name"):
            product_names.append(norm(product["name"]))
        for offer in get_offers(product):
            if offer.get("availability"):
                availability_values.append(norm(offer["availability"]).split("/")[-1])
            if offer.get("price") is not None:
                prices.append(norm(offer.get("price")))
            if offer.get("priceCurrency"):
                prices.append(norm(offer.get("priceCurrency")) + " " + norm(offer.get("price", "")))

    unavailable_phrases = [
        "publicación pausada", "publicacion pausada",
        "publicación finalizada", "publicacion finalizada",
        "publicación cerrada", "publicacion cerrada",
        "no hay stock", "agotado", "sin stock",
        "este producto no está disponible", "este producto no esta disponible",
        "producto no disponible", "artículo no disponible", "articulo no disponible",
        "this item is no longer available", "this product is unavailable",
        "this publication has ended",
    ]
    buy_phrases = [
        "comprar ahora", "agregar al carrito", "add to cart", "buy now",
        "disponible", "en stock", "stock disponible",
    ]
    unavailable_evidence = next((x for x in unavailable_phrases if x in low), "")
    buy_evidence = next((x for x in buy_phrases if x in low), "")

    final_path = urlsplit(final_url).path.lower() if final_url else ""
    category_redirect = any(x in final_path for x in (
        "/electronica-audio-video/", "/audio/", "/bocinas/", "/listado-"
    )) and not re.search(r"/(?:p|up)/ML[A-Z]", final_path, re.I)

    identifier_in_page = bool(identifier and identifier.lower() in html.lower())
    schema_availability = ",".join(sorted(set(availability_values)))
    if status == 0:
        verdict = "REQUEST_ERROR"
    elif "account-verification" in (final_url or "").lower():
        verdict = "ACCOUNT_VERIFICATION_REDIRECT"
    elif status == 403:
        verdict = "HTTP_403_FORBIDDEN"
    elif status == 404:
        verdict = "HTTP_404_NOT_FOUND"
    elif status != 200:
        verdict = f"HTTP_{status}"
    elif category_redirect:
        verdict = "REDIRECTED_TO_CATEGORY_NOT_LISTING"
    elif unavailable_evidence:
        verdict = "UNAVAILABLE_WORDING_FOUND_REVIEW"
    elif any(v.lower() in ("outofstock", "soldout", "discontinued") for v in availability_values):
        verdict = "STRUCTURED_DATA_UNAVAILABLE_REVIEW"
    elif any(v.lower() in ("instock", "limitedavailability", "onlineonly") for v in availability_values) or buy_evidence:
        verdict = "PURCHASE_SIGNAL_FOUND_REVIEW"
    elif products:
        verdict = "PRODUCT_STRUCTURED_DATA_FOUND_STATUS_UNKNOWN"
    else:
        verdict = "PAGE_RETURNED_STATUS_UNKNOWN"

    note_parts = []
    if identifier and not identifier_in_page:
        note_parts.append("Original URL identifier not found in returned HTML; verify page identity.")
    if id_type in ("USER_PRODUCT_ID", "CATALOG_PRODUCT_ID"):
        note_parts.append("URL identifier is not necessarily a seller Item ID.")
    if not products:
        note_parts.append("No Schema.org Product JSON-LD found.")
    note_parts.append("Translated-page evidence may be cached or altered; not proof of live purchase or complaint outcome.")

    return {
        "Original_URL": original,
        "URL_Identifier": identifier,
        "Identifier_Type": id_type,
        "Retrieval_Route": route,
        "HTTP_Status": status,
        "Final_URL": final_url,
        "Canonical_URL": canonical,
        "Verdict": verdict,
        "Page_Title": title,
        "Product_Name_From_Schema": " | ".join(dict.fromkeys(product_names))[:1000],
        "Schema_Availability": schema_availability,
        "Schema_Price_Currency": " | ".join(dict.fromkeys(prices))[:300],
        "Unavailable_Wording": unavailable_evidence,
        "Purchase_Wording": buy_evidence,
        "Identifier_Found_In_HTML": identifier_in_page,
        "Response_Bytes": len(raw),
        "Content_Type": content_type,
        "Error": error,
        "Notes": " ".join(note_parts),
        "Checked_At": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }


def main():
    if not INPUT.exists():
        raise SystemExit("URLs.txt not found.")
    urls = [
        x.strip() for x in INPUT.read_text(encoding="utf-8-sig").splitlines()
        if x.strip() and not x.lstrip().startswith("#")
    ]
    rows = []
    for i, url in enumerate(urls, 1):
        row = inspect_page(url)
        rows.append(row)
        print(f"[{i}/{len(urls)}] {row['Verdict']} | {row['URL_Identifier']} | {url}")
        time.sleep(1)

    fields = list(rows[0]) if rows else []
    with OUTPUT.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Saved {len(rows)} records to {OUTPUT}")


if __name__ == "__main__":
    main()
