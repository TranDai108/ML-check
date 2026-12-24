#!/usr/bin/env python3
"""GitHub Actions worker: Google Translate page retrieval and evidence extraction."""
import csv
import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent
INPUT_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "URLs.txt"
OUTPUT = ROOT / "status_evidence.csv"
TIMEOUT = 35
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "es-419,es;q=0.9,en;q=0.7",
}


def translated_url(original):
    p = urlsplit(original)
    host = (p.hostname or "").replace(".", "-") + ".translate.goog"
    q = list(parse_qsl(p.query, keep_blank_values=True))
    q.extend([("_x_tr_sl", "auto"), ("_x_tr_tl", "en"), ("_x_tr_hl", "en")])
    return urlunsplit((p.scheme or "https", host, p.path, urlencode(q), ""))


def identify(url):
    p = urlsplit(url)
    host = (p.hostname or "").lower()
    country = next((n for suffix, n in [
        (".com.ar", "Argentina"), (".com.mx", "Mexico"), (".com.br", "Brazil"),
        (".com.co", "Colombia"), (".cl", "Chile"), (".com.pe", "Peru"),
        (".com.uy", "Uruguay"), (".com.ec", "Ecuador"), (".com.ve", "Venezuela")
    ] if host.endswith(suffix)), "")
    path = p.path
    m = re.search(r"/up/(ML[A-Z]{1,2}U\d+)", path, re.I)
    if m:
        return country, m.group(1).upper(), "USER_PRODUCT_ID"
    m = re.search(r"/p/(ML[A-Z]{1,2}\d+)", path, re.I)
    if m:
        return country, m.group(1).upper(), "CATALOG_PRODUCT_ID"
    m = re.search(r"/(ML[A-Z]{1,2})-?(\d+)(?:[-_/?.]|$)", path, re.I)
    if m:
        return country, (m.group(1) + m.group(2)).upper(), "ITEM_ID"
    return country, "", "UNKNOWN"


def fetch(url):
    req = Request(url, headers=HEADERS)
    try:
        with urlopen(req, timeout=TIMEOUT) as r:
            return r.status, r.geturl(), r.headers.get("Content-Type", ""), r.read(4_000_000), ""
    except HTTPError as e:
        return e.code, e.geturl(), e.headers.get("Content-Type", ""), e.read(1_000_000), str(e)
    except Exception as e:
        return 0, "", "", b"", f"{type(e).__name__}: {e}"


def jsonld_products(soup):
    products = []
    def walk(v):
        if isinstance(v, dict):
            typ = v.get("@type", [])
            types = typ if isinstance(typ, list) else [typ]
            if any(str(t).lower() == "product" for t in types):
                products.append(v)
            for x in v.values():
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
    for node in soup.find_all("script", attrs={"type": re.compile(r"ld\+json", re.I)}):
        try:
            walk(json.loads(node.string or node.get_text()))
        except Exception:
            pass
    return products


def main():
    urls = [x.strip() for x in INPUT_PATH.read_text(encoding="utf-8-sig").splitlines()
            if x.strip() and not x.lstrip().startswith("#")]
    rows = []
    for i, original in enumerate(urls, 1):
        country, identifier, id_type = identify(original)
        translated = translated_url(original)
        status, final_url, ctype, raw, error = fetch(translated)
        html = raw.decode("utf-8", errors="replace")
        soup = BeautifulSoup(html, "html.parser")
        title = soup.title.get_text(" ", strip=True)[:300] if soup.title else ""
        canonical_tag = soup.find("link", rel=lambda x: x and "canonical" in x)
        canonical = canonical_tag.get("href", "") if canonical_tag else ""
        text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))
        low = text.lower()
        products = jsonld_products(soup)
        names, availabilities, prices = [], [], []
        for product in products:
            if product.get("name"):
                names.append(str(product["name"]))
            offers = product.get("offers", [])
            if isinstance(offers, dict):
                offers = [offers]
            for offer in offers if isinstance(offers, list) else []:
                if offer.get("availability"):
                    availabilities.append(str(offer["availability"]).split("/")[-1])
                if offer.get("price") is not None:
                    prices.append(f"{offer.get('priceCurrency','')} {offer.get('price')}".strip())

        unavailable = next((x for x in (
            "publicación pausada", "publicacion pausada", "publicación finalizada",
            "publicacion finalizada", "no hay stock", "agotado", "sin stock",
            "este producto no está disponible", "este producto no esta disponible",
            "producto no disponible", "this product is unavailable",
        ) if x in low), "")
        purchase = next((x for x in (
            "comprar ahora", "agregar al carrito", "add to cart", "buy now",
            "disponible", "en stock"
        ) if x in low), "")
        id_found = bool(identifier and identifier.lower() in html.lower())

        path = urlsplit(final_url).path.lower() if final_url else ""
        category_redirect = any(x in path for x in ("/listado-", "/audio/", "/bocinas/")) and not re.search(r"/(?:p|up)/ML[A-Z]", path, re.I)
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
        elif unavailable:
            verdict = "UNAVAILABLE_WORDING_FOUND_REVIEW"
        elif any(x.lower() in ("outofstock", "soldout", "discontinued") for x in availabilities):
            verdict = "STRUCTURED_DATA_UNAVAILABLE_REVIEW"
        elif any(x.lower() in ("instock", "limitedavailability", "onlineonly") for x in availabilities) or purchase:
            verdict = "PURCHASE_SIGNAL_FOUND_REVIEW"
        elif products:
            verdict = "PRODUCT_STRUCTURED_DATA_FOUND_STATUS_UNKNOWN"
        else:
            verdict = "PAGE_RETURNED_STATUS_UNKNOWN"

        rows.append({
            "Original_URL": original, "Country": country, "URL_Identifier": identifier,
            "Identifier_Type": id_type, "HTTP_Status": status, "Final_URL": final_url,
            "Canonical_URL": canonical, "Verdict": verdict, "Page_Title": title,
            "Product_Names": " | ".join(dict.fromkeys(names))[:1500],
            "Schema_Availability": " | ".join(dict.fromkeys(availabilities)),
            "Schema_Prices": " | ".join(dict.fromkeys(prices))[:500],
            "Unavailable_Wording": unavailable, "Purchase_Wording": purchase,
            "Identifier_Found_In_HTML": id_found, "Response_Bytes": len(raw),
            "Content_Type": ctype, "Error": error,
            "Checked_At": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
            "Notes": "Experimental translated-page signals; not proof of successful checkout or complaint-driven removal."
        })
        print(f"[{i}/{len(urls)}] {verdict} | {identifier} | {original}")
        with OUTPUT.open("w", newline="", encoding="utf-8-sig") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)
        time.sleep(1)
    print(f"Saved {len(rows)} results to {OUTPUT}")


if __name__ == "__main__":
    main()
