# Experiment 4 — Translated-page evidence inspection

This version builds on the positive retrieval signal from Experiment 3.
It inspects the translated HTML for:
- canonical and final URLs
- Schema.org Product JSON-LD
- Offer availability values (InStock, OutOfStock, etc.)
- product names and prices
- explicit unavailable wording
- purchase-related wording
- whether the original URL identifier appears in the returned HTML

## Add to your private GitHub repository
Upload these files:
- check_translated_page_evidence.py
- requirements.txt
- URLs.txt
- .github/workflows/check-translated-page-evidence.yml

Keep the other workflows and scripts.

## Run
Actions -> Check Mercado Libre translated-page evidence -> Run workflow.
Download artifact `mercado-libre-status-evidence`.

## Interpret carefully
- PURCHASE_SIGNAL_FOUND_REVIEW is a purchase-related signal, not proof checkout succeeds.
- UNAVAILABLE_WORDING_FOUND_REVIEW is text evidence requiring review.
- STRUCTURED_DATA_UNAVAILABLE_REVIEW is structured-data evidence requiring review.
- REDIRECTED_TO_CATEGORY_NOT_LISTING means it did not verify the requested listing.
- PAGE_RETURNED_STATUS_UNKNOWN means content loaded but status is unresolved.
- This cannot prove the platform removed a listing because of a complaint.

Translated pages may be cached, incomplete, or modified by translation. Validate important takedown outcomes against official complaint/moderation evidence.
