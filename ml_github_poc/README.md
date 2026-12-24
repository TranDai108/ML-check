# Mercado Libre checker — GitHub Actions proof of concept

This is a deliberately small connectivity test. It requests public listing URLs directly from a GitHub-hosted Ubuntu runner. It does not use a proxy, Mercado Libre login, Google CSE, or CAPTCHA solving.

## What the result means

- `PAGE_REACHABLE_BUY_SIGNAL`: the page rendered and contains purchase-related wording. This is only a positive availability signal, not proof the exact offer can be bought.
- `UNAVAILABLE_PAGE_SIGNAL`: the page contains explicit unavailable/closed wording. Confirm with another check before reporting removal.
- `SOLD_OUT_SIGNAL`: stock wording found; the listing may still exist.
- `HTTP_NOT_FOUND_SIGNAL` / `HTTP_GONE_SIGNAL`: HTTP-level evidence only, not proof the complaint caused removal.
- `ACCESS_BLOCKED`: 401/403/407/429 or challenge wording. No availability conclusion.
- `PAGE_REACHABLE_AVAILABILITY_UNKNOWN`: page loaded but no reliable status signal.
- `REQUEST_ERROR`: connection or timeout error.

`Enforcement_Outcome` is intentionally `NOT_CONFIRMED`. Public page availability cannot prove that Mercado Libre removed a listing because of a particular complaint. Complaint/case data or platform confirmation is needed for that.

## Create the GitHub repository

1. Create a **private** repository named `mercado-libre-status-checker`.
2. Upload all files and folders from this package, preserving `.github/workflows/check-listings.yml`.
3. Commit the files to the default branch.
4. Open the repository's **Actions** tab. If prompted, enable workflows.
5. Select **Check Mercado Libre listings** on the left.
6. Click **Run workflow** and confirm.
7. Open the run, inspect the log, and download the `mercado-libre-check-results` artifact.

## Change the test URLs

Edit `URLs.txt`, one full URL per line. Keep the repository private because the file contains enforcement targets. Commit the change, then run the workflow again.

## Cost

This uses the standard `ubuntu-latest` GitHub-hosted runner. Private repositories consume the account's included Actions compute allowance; check Settings > Billing and licensing > Usage. Do not enable larger runners. Public-repository standard runner use is free, but a public repository is not recommended for confidential enforcement URLs.

## Critical limitation

GitHub-hosted runner egress IPs are not fixed and can be blocked by Mercado Libre. This workflow is a test of reachability, not a guaranteed way around geographic or anti-bot restrictions. If it reports `ACCESS_BLOCKED`, do not try to evade the block with rotating proxies or CAPTCHA bypass. We will treat that as a failed route and consider permitted alternatives.
