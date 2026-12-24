#!/usr/bin/env python3
"""Mercado Libre access diagnostic: no login, no proxy, no scraping evasion.

Tests:
1) Public marketplace homepages in five countries.
2) Every URL in URLs.txt.
3) Unauthenticated public item API for IDs explicitly present as Item IDs in URLs.

This is a connectivity/page-type diagnostic, not a definitive takedown checker.
"""
import csv
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

BASE = Path(__file__).resolve().parent
INPUT = BASE / "URLs.txt"
OUTPUT = BASE / "diagnostic_results.csv"
TIMEOUT = 25

SITES = [
    ("Argentina", "MLA", "https://www.mercadolibre.com.ar/"),
    ("Mexico", "MLM", "https://www.mercadolibre.com.mx/"),
    ("Brazil", "MLB", "https://www.mercadolivre.com.br/"),
    ("Chile", "MLC", "https://www.mercadolibre.cl/"),
    ("Colombia", "MCO", "https://www.mercadolibre.com.co/"),
]

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "es-419,es;q=0.9,en;q=0.7",
}


def read_urls():
    if not INPUT.exists():
        return []
    return [
        x.strip() for x in INPUT.read_text(encoding="utf-8-sig").splitlines()
        if x.strip() and not x.lstrip().startswith("#")
    ]


def identify_url(url):
    p = urlparse(url)
    host = (p.hostname or "").lower()
    path = p.path or ""
    country_domains = {
        "Argentina": (".mercadolibre.com.ar",),
        "Mexico": (".mercadolibre.com.mx",),
        "Brazil": (".mercadolivre.com.br",),
        "Chile": (".mercadolibre.cl",),
        "Colombia": (".mercadolibre.com.co",),
    }
    country = next(
        (name for name, suffixes in country_domains.items()
         if any(host.endswith(suffix) for suffix in suffixes)),
        ""
    )
    item_id = ""
    id_type = "UNKNOWN"

    m = re.search(r"/up/(ML[A-Z]{1,2}U\d+)", path, re.I)
    if m:
        return country, m.group(1).upper(), "USER_PRODUCT_ID", ""

    m = re.search(r"/p/(ML[A-Z]{1,2}\d+)", path, re.I)
    if m:
        return country, m.group(1).upper(), "CATALOG_PRODUCT_ID", ""

    m = re.search(r"/(ML[A-Z]{1,2})-?(\d+)(?:[-_/?.]|$)", path, re.I)
    if m:
        item_id = (m.group(1) + m.group(2)).upper()
        id_type = "ITEM_ID"
    return country, item_id, id_type, host


def classify(status, final_url, body, content_type):
    low_url = (final_url or "").lower()
    low = (body or "").lower()

    if "account-verification" in low_url or "/gz/account" in low_url:
        return "ACCOUNT_VERIFICATION_REDIRECT"
    challenge_terms = ("captcha", "robot", "unusual traffic", "verify you", "verifica que eres")
    if any(x in low for x in challenge_terms):
        return "CHALLENGE_OR_CAPTCHA"
    if status == 403:
        return "HTTP_403_FORBIDDEN"
    if status == 404:
        return "HTTP_404_NOT_FOUND"
    if status in (401,):
        return "HTTP_401_UNAUTHORIZED"
    if 300 <= status < 400:
        return "HTTP_REDIRECT"
    if status == 200 and "application/json" in (content_type or "").lower():
        return "HTTP_200_JSON"
    if status == 200:
        if any(x in low for x in ("mercado libre", "mercadolibre", "mercado livre")):
            if any(x in low for x in ("product", "producto", "publicación", "publicacion", "item")):
                return "HTTP_200_MARKETPLACE_HTML"
            return "HTTP_200_MARKETPLACE_PAGE"
        return "HTTP_200_OTHER_PAGE"
    return f"HTTP_{status}"


def fetch(url):
    req = Request(url, headers=HEADERS, method="GET")
    try:
        with urlopen(req, timeout=TIMEOUT) as response:
            status = response.status
            final_url = response.geturl()
            ctype = response.headers.get("Content-Type", "")
            raw = response.read(2_000_000)
            body = raw.decode("utf-8", errors="replace")
            return status, final_url, ctype, body, ""
    except HTTPError as e:
        raw = e.read(500_000)
        body = raw.decode("utf-8", errors="replace")
        return e.code, e.geturl(), e.headers.get("Content-Type", ""), body, str(e)
    except Exception as e:
        return 0, "", "", "", f"{type(e).__name__}: {e}"


def title_from_html(html):
    m = re.search(r"<title[^>]*>(.*?)</title>", html or "", re.I | re.S)
    if not m:
        return ""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", m.group(1))).strip()[:300]


def run_row(kind, country, url, identifier="", id_type=""):
    checked = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    status, final_url, ctype, body, error = fetch(url)
    verdict = "REQUEST_ERROR" if error and status == 0 else classify(status, final_url, body, ctype)
    title = title_from_html(body)
    evidence = ""
    low = body.lower()
    for phrase in (
        "publicación pausada", "publicacion pausada", "publicación finalizada",
        "publicacion finalizada", "no hay stock", "agotado", "sin stock",
        "este producto no está disponible", "este producto no esta disponible",
        "producto no disponible", "artículo no disponible", "articulo no disponible",
    ):
        if phrase in low:
            evidence = phrase
            break
    return {
        "Test_Type": kind,
        "Country": country,
        "Input_URL": url,
        "Identifier": identifier,
        "Identifier_Type": id_type,
        "HTTP_Status": status,
        "Final_URL": final_url,
        "Verdict": verdict,
        "Page_Title": title,
        "Availability_Text_Found": evidence,
        "Content_Type": ctype,
        "Error": error,
        "Checked_At": checked,
    }


def main():
    rows = []
    print("Testing marketplace homepages...")
    for name, code, homepage in SITES:
        row = run_row("MARKETPLACE_HOME", name, homepage)
        rows.append(row)
        print(f"[HOME] {name}: {row['HTTP_Status']} {row['Verdict']} -> {row['Final_URL']}")
        time.sleep(1)

    urls = read_urls()
    print(f"Testing {len(urls)} supplied listing URLs...")
    for i, url in enumerate(urls, 1):
        country, identifier, id_type, host = identify_url(url)
        row = run_row("LISTING_PAGE", country, url, identifier, id_type)
        rows.append(row)
        print(f"[{i}/{len(urls)}] {row['Verdict']} | {identifier or 'NO_ITEM_ID'} | {url}")
        time.sleep(1)

        if id_type == "ITEM_ID" and identifier:
            api_url = f"https://api.mercadolibre.com/items/{identifier}"
            api_row = run_row("UNAUTHENTICATED_ITEM_API", country, api_url, identifier, id_type)
            rows.append(api_row)
            print(f"    [API] {api_row['HTTP_Status']} {api_row['Verdict']}")
            time.sleep(1)

    fields = list(rows[0].keys()) if rows else [
        "Test_Type", "Country", "Input_URL", "Identifier", "Identifier_Type",
        "HTTP_Status", "Final_URL", "Verdict", "Page_Title",
        "Availability_Text_Found", "Content_Type", "Error", "Checked_At"
    ]
    with OUTPUT.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)

    print(f"\nSaved {len(rows)} diagnostic records to {OUTPUT}")


if __name__ == "__main__":
    main()
