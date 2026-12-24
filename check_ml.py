#!/usr/bin/env python3
"""Free, direct-page Mercado Libre connectivity/status-signal diagnostic.

This is a cautious proof of concept, not an authoritative takedown verifier.
It does not log in, use proxies, solve CAPTCHAs, or bypass access controls.
"""
import argparse
import csv
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse, parse_qs

import requests
from bs4 import BeautifulSoup

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

CLOSED_TERMS = [
    "publicación finalizada", "publicacion finalizada",
    "publicación pausada", "publicacion pausada",
    "publicación cerrada", "publicacion cerrada",
    "este producto no está disponible", "este producto no esta disponible",
    "producto no disponible", "artículo no disponible", "articulo no disponible",
    "la publicación que buscas no está disponible", "la publicacion que buscas no esta disponible",
]
SOLD_OUT_TERMS = ["sin stock", "no hay stock", "agotado", "última unidad agotada", "ultima unidad agotada"]
BLOCK_TERMS = ["captcha", "verify you are human", "unusual traffic", "access denied", "robot check"]
BUY_TERMS = ["comprar", "agregar al carrito", "añadir al carrito", "buy now", "add to cart"]

FIELDS = [
    "Input_URL", "Country", "URL_ID", "ID_Type", "HTTP_Status", "Final_URL",
    "Page_Title", "Current_Availability_Signal", "Enforcement_Outcome",
    "Matched_Evidence", "Item_API_Result", "Checked_At_UTC", "Notes"
]


def parse_url(url):
    p = urlparse(url.strip())
    host, path = (p.hostname or "").lower(), p.path or ""
    country = "Unknown"
    domains = {
        ".com.ar": "Argentina", ".com.mx": "Mexico", ".com.br": "Brazil",
        ".com.co": "Colombia", ".cl": "Chile", ".com.pe": "Peru",
        ".com.uy": "Uruguay", ".com.ec": "Ecuador", ".com.ve": "Venezuela",
    }
    for suffix, name in domains.items():
        if host.endswith(suffix):
            country = name
            break

    q = parse_qs(p.query)
    for value in q.get("pdp_filters", []):
        m = re.search(r"item_id:(ML[A-Z]{1,2}-?\d+)", value, re.I)
        if m:
            return country, m.group(1).upper().replace("-", ""), "Item ID (query parameter)"

    m = re.search(r"/up/(ML[A-Z]{1,2}U\d+)(?:/|$)", path, re.I)
    if m:
        return country, m.group(1).upper(), "User Product ID"
    m = re.search(r"/p/(ML[A-Z]{1,2}\d+)(?:/|$)", path, re.I)
    if m:
        return country, m.group(1).upper(), "Catalog Product ID"
    m = re.search(r"/(ML[A-Z]{1,2})-?(\d+)(?:[-_/?.]|$)", path, re.I)
    if m:
        return country, (m.group(1) + m.group(2)).upper(), "Item ID"
    return country, "", "Unknown"


def classify_page(status_code, final_url, title, text):
    low = text.lower()
    title_low = title.lower()
    if status_code in (401, 403, 407, 429):
        return "ACCESS_BLOCKED", "No conclusion; server denied or rate-limited the request."
    if any(t in low for t in BLOCK_TERMS):
        return "ACCESS_BLOCKED", "Challenge/access-denial wording detected."
    if status_code == 410:
        return "HTTP_GONE_SIGNAL", "HTTP 410 returned; confirm with a second independent check."
    if status_code == 404:
        return "HTTP_NOT_FOUND_SIGNAL", "HTTP 404 returned; not sufficient alone to prove enforcement removal."
    if status_code >= 500:
        return "REMOTE_SERVER_ERROR", f"Remote server returned HTTP {status_code}."
    for term in CLOSED_TERMS:
        if term in low or term in title_low:
            return "UNAVAILABLE_PAGE_SIGNAL", f"Explicit page wording: {term}"
    for term in SOLD_OUT_TERMS:
        if term in low:
            return "SOLD_OUT_SIGNAL", f"Stock wording: {term}; listing may still exist."
    if status_code == 200 and ("mercado libre" in title_low or "mercadolibre" in title_low):
        if any(t in low for t in BUY_TERMS):
            return "PAGE_REACHABLE_BUY_SIGNAL", "Page rendered and purchase wording found; not proof the specific offer is purchasable."
        return "PAGE_REACHABLE_AVAILABILITY_UNKNOWN", "Mercado Libre page rendered, but no reliable availability signal found."
    if 200 <= status_code < 400:
        return "PAGE_REACHABLE_UNCLASSIFIED", "Page responded, but it could not be identified as a usable product page."
    return "HTTP_UNCLASSIFIED", f"HTTP {status_code}; no reliable availability conclusion."


def probe_item_api(session, item_id, timeout):
    # Only test the endpoint when the URL itself identifies a seller Item ID.
    if not item_id or "User Product" in item_id or "Catalog Product" in item_id:
        return "NOT_TESTED_NON_ITEM_ID"
    endpoint = f"https://api.mercadolibre.com/items/{item_id}"
    try:
        r = session.get(endpoint, timeout=timeout)
        if r.status_code == 200:
            try:
                data = r.json()
                return f"HTTP_200 status={data.get('status', 'unknown')} sub_status={','.join(data.get('sub_status') or [])}"
            except ValueError:
                return "HTTP_200_NON_JSON"
        return f"HTTP_{r.status_code}"
    except requests.RequestException as e:
        return f"API_ERROR:{type(e).__name__}"


def check_one(session, url, timeout):
    country, url_id, id_type = parse_url(url)
    checked = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if not url_id:
        return dict(zip(FIELDS, [url, country, "", id_type, "", "", "", "ID_NOT_EXTRACTED", "UNKNOWN", "", "NOT_TESTED", checked, "Could not identify an ID from URL."]))

    try:
        response = session.get(url, timeout=timeout, allow_redirects=True)
        soup = BeautifulSoup(response.text or "", "html.parser")
        title = soup.title.get_text(" ", strip=True) if soup.title else ""
        text = soup.get_text(" ", strip=True)
        signal, evidence = classify_page(response.status_code, response.url, title, text)
        api_result = probe_item_api(session, url_id, timeout) if id_type.startswith("Item ID") else "NOT_TESTED_NON_ITEM_ID"
        # Enforcement reason cannot be inferred from a public page alone.
        enforcement = "NOT_CONFIRMED"
        notes = "HTTP/page signals are not proof that a complaint caused removal."
        if id_type in ("User Product ID", "Catalog Product ID"):
            notes += " URL identifier is not a seller Item ID; page may represent multiple offers."
        if signal in ("ACCESS_BLOCKED", "REMOTE_SERVER_ERROR"):
            notes += " Do not classify as active or removed."
        return dict(zip(FIELDS, [url, country, url_id, id_type, response.status_code, response.url,
                                 title, signal, enforcement, evidence, api_result, checked, notes]))
    except requests.RequestException as e:
        return dict(zip(FIELDS, [url, country, url_id, id_type, "", "", "", "REQUEST_ERROR",
                                 "NOT_CONFIRMED", "", "NOT_TESTED", checked,
                                 f"{type(e).__name__}: {str(e)[:250]}"]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", default="URLs.txt")
    ap.add_argument("--output", default="results.csv")
    ap.add_argument("--timeout", type=int, default=25)
    ap.add_argument("--delay", type=float, default=2.0)
    args = ap.parse_args()
    input_path = Path(args.input)
    if not input_path.exists():
        print(f"Input file not found: {input_path}", file=sys.stderr)
        sys.exit(2)
    urls = [x.strip() for x in input_path.read_text(encoding="utf-8-sig").splitlines()
            if x.strip() and not x.lstrip().startswith("#")]
    session = requests.Session()
    session.headers.update({"User-Agent": UA, "Accept-Language": "es-AR,es-MX,es;q=0.9,en;q=0.7"})
    rows = []
    for i, url in enumerate(urls, 1):
        row = check_one(session, url, args.timeout)
        rows.append(row)
        print(f"[{i}/{len(urls)}] {row['Current_Availability_Signal']} | {row['URL_ID']} | HTTP {row['HTTP_Status']}")
        # Save progressively so interruption does not discard completed rows.
        with open(args.output, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.DictWriter(f, fieldnames=FIELDS)
            writer.writeheader()
            writer.writerows(rows)
        if i < len(urls):
            time.sleep(max(0, args.delay))
    print(f"Saved {len(rows)} rows to {args.output}")

if __name__ == "__main__":
    main()
