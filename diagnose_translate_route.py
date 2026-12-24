#!/usr/bin/env python3
"""
Experiment 3: test public Google Translate website rendering as an alternate
retrieval path for Mercado Libre pages.

This is a diagnostic only. It does not log in, solve CAPTCHAs, evade challenges,
or claim that a search/translation result proves live availability.
"""
import csv
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parent
INPUT = ROOT / "URLs.txt"
OUTPUT = ROOT / "translate_diagnostic.csv"
TIMEOUT = 30

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}


def translate_url(original):
    parts = urlsplit(original)
    translated_host = parts.hostname.replace(".", "-") + ".translate.goog"
    query = parts.query
    params = []
    if query:
        params.append(query)
    params.extend([
        "_x_tr_sl=auto",
        "_x_tr_tl=en",
        "_x_tr_hl=en",
    ])
    # Preserve original query parameters and add Translate parameters.
    new_query = "&".join(params)
    return urlunsplit((
        parts.scheme or "https",
        translated_host,
        parts.path,
        new_query,
        ""
    ))


def fetch(url):
    req = Request(url, headers=HEADERS)
    try:
        with urlopen(req, timeout=TIMEOUT) as response:
            body = response.read(3_000_000).decode("utf-8", errors="replace")
            return response.status, response.geturl(), response.headers.get("Content-Type", ""), body, ""
    except HTTPError as exc:
        body = exc.read(1_000_000).decode("utf-8", errors="replace")
        return exc.code, exc.geturl(), exc.headers.get("Content-Type", ""), body, str(exc)
    except Exception as exc:
        return 0, "", "", "", f"{type(exc).__name__}: {exc}"


def extract_title(html):
    m = re.search(r"<title[^>]*>(.*?)</title>", html, re.I | re.S)
    if not m:
        return ""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", m.group(1))).strip()[:300]


def extract_visible_text(html):
    # Basic HTML text approximation; sufficient for challenge/product-page triage.
    text = re.sub(r"(?is)<(script|style|noscript).*?>.*?</\1>", " ", html)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    text = re.sub(r"&nbsp;|&#160;", " ", text, flags=re.I)
    text = re.sub(r"&amp;", "&", text, flags=re.I)
    text = re.sub(r"&quot;", '"', text, flags=re.I)
    text = re.sub(r"&#39;|&apos;", "'", text, flags=re.I)
    text = re.sub(r"\s+", " ", text)
    return text[:20000]


def classify(status, final_url, html, error):
    if status == 0:
        return "REQUEST_ERROR"
    low_url = (final_url or "").lower()
    low_html = (html or "").lower()

    if "account-verification" in low_url or "/gz/account" in low_url:
        return "ACCOUNT_VERIFICATION_REDIRECT"
    if any(x in low_html for x in ("captcha", "unusual traffic", "verify you are not a robot", "g-recaptcha")):
        return "CHALLENGE_OR_CAPTCHA"
    if status == 403:
        return "HTTP_403_FORBIDDEN"
    if status == 404:
        return "HTTP_404_NOT_FOUND"
    if status >= 500:
        return "HTTP_SERVER_ERROR"
    if status != 200:
        return f"HTTP_{status}"

    text = extract_visible_text(html).lower()
    if any(x in text for x in (
        "publicación pausada", "publicacion pausada",
        "publicación finalizada", "publicacion finalizada",
        "no hay stock", "agotado", "sin stock",
        "this publication has ended", "this product is unavailable",
        "product not available",
    )):
        return "PAGE_HAS_UNAVAILABLE_WORDING"

    if any(x in text for x in (
        "add to cart", "buy now", "comprar ahora",
        "agregar al carrito", "envío", "envio",
        "mercado libre", "mercadolibre",
    )):
        return "MARKETPLACE_CONTENT_RETURNED"

    return "HTTP_200_CONTENT_UNCLASSIFIED"


def run(url, route):
    target = url if route == "DIRECT_CONTROL" else translate_url(url)
    status, final_url, ctype, html, error = fetch(target)
    verdict = classify(status, final_url, html, error)
    title = extract_title(html)
    text = extract_visible_text(html)
    terms = (
        "publicación pausada", "publicacion pausada",
        "publicación finalizada", "publicacion finalizada",
        "no hay stock", "agotado", "sin stock",
        "this publication has ended", "this product is unavailable",
    )
    evidence = next((term for term in terms if term in text.lower()), "")
    return {
        "Original_URL": url,
        "Route": route,
        "Requested_URL": target,
        "HTTP_Status": status,
        "Final_URL": final_url,
        "Verdict": verdict,
        "Page_Title": title,
        "Availability_Wording": evidence,
        "Content_Type": ctype,
        "Response_Bytes_Approx": len(html),
        "Error": error,
        "Checked_At": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }


def main():
    if not INPUT.exists():
        raise SystemExit("URLs.txt not found.")
    urls = [
        line.strip() for line in INPUT.read_text(encoding="utf-8-sig").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]
    rows = []
    for i, url in enumerate(urls, 1):
        for route in ("DIRECT_CONTROL", "GOOGLE_TRANSLATE"):
            row = run(url, route)
            rows.append(row)
            print(f"[{i}/{len(urls)}] {route}: {row['HTTP_Status']} {row['Verdict']} | {url}")
            time.sleep(1)
    fields = list(rows[0]) if rows else []
    with OUTPUT.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Saved {len(rows)} records to {OUTPUT}")


if __name__ == "__main__":
    main()
