# Experiment 3 — Google Translate retrieval route

Purpose: compare direct page retrieval (control) with Google's public translated
website hostname for the same Mercado Libre URLs.

No Mercado Libre account, token, paid proxy, CAPTCHA solving, or challenge
bypass is used. The Translate route may fail or itself return a challenge.

## Add to your existing private GitHub repository
Upload:
- diagnose_translate_route.py
- URLs.txt
- .github/workflows/test-translate-route.yml

Keep your existing workflows. This adds a separate workflow.

## Run
GitHub repository -> Actions -> Test Google Translate retrieval route -> Run workflow.

Download artifact:
mercado-libre-translate-diagnostic

## Interpretation
- MARKETPLACE_CONTENT_RETURNED: translated route returned marketplace-like content.
  This is not by itself proof that the offer is purchasable.
- PAGE_HAS_UNAVAILABLE_WORDING: explicit unavailable wording found; requires
  manual review and corroboration.
- ACCOUNT_VERIFICATION_REDIRECT / CHALLENGE_OR_CAPTCHA: route still blocked.
- HTTP_403_FORBIDDEN / HTTP_404_NOT_FOUND / REQUEST_ERROR: route failed.
- HTTP_200_CONTENT_UNCLASSIFIED: 200 response, but no reliable page classification.

This is an experiment only. It does not establish that a complaint caused a removal.
