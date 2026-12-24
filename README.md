# Mercado Libre Access Diagnostic (Experiment 2)

This experiment tests whether GitHub-hosted Ubuntu can reach public Mercado Libre
marketplace homepages, the supplied listing URLs, and unauthenticated item API
endpoints for IDs explicitly present as Item IDs in URLs.

No Mercado Libre login, API token, proxy, CAPTCHA solving, or access-control
bypass is used.

## Run locally
Python 3.10+:
    python diagnose_ml_access.py

## Run on GitHub
Commit this folder's files into the root of your private repository. The workflow
appears under Actions as "Diagnose Mercado Libre access". Run it manually.

## Interpret the CSV
- ACCOUNT_VERIFICATION_REDIRECT: marketplace sent request to account verification.
- CHALLENGE_OR_CAPTCHA: challenge page detected.
- HTTP_403_FORBIDDEN / HTTP_401_UNAUTHORIZED: request not permitted.
- HTTP_404_NOT_FOUND: endpoint/page returned not found; not conclusive takedown evidence.
- HTTP_200_MARKETPLACE_HTML: marketplace HTML returned; still inspect page title/content.
- HTTP_200_JSON: JSON endpoint returned; inspect the body in a follow-up diagnostic if needed.
- REQUEST_ERROR: DNS, TLS, timeout, or other network error.

This diagnostic is not an availability verdict and does not claim a listing was
removed. A 200 response may still be a verification page or generic page. A 404
may be stale, region-specific, or otherwise inconclusive. Enforcement outcome
requires platform complaint/moderation evidence.
