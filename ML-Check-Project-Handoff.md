# ML Check --- Project Handoff & Technical Reference

**Purpose:** This document is a portable project brief for another AI
assistant or developer. It consolidates the project goals, architecture,
verified implementation details, deployment history, current defects,
and rules for making future changes.

**Repository:** https://github.com/TranDai108/ML-check\
**Production site:** https://ml-check.tpdai108.workers.dev\
**Owner/repository:** `TranDai108/ML-check`\
**Primary branch:** `main`\
**Last consolidated:** 25 December 2026 (Vietnam time)

------------------------------------------------------------------------

## 1. Project purpose and product intent

ML Check is a small web application for checking Mercado Libre listing
pages using **Google Translate's translated-page retrieval route**.

The intended workflow is:

1.  A user pastes Mercado Libre listing URLs or uploads a file
    containing URLs.
2.  The website submits the URLs as a job.
3.  The server saves the input list in the repository.
4.  A GitHub Actions workflow runs the Google Translate retrieval
    script.
5.  The script extracts page and product evidence into a CSV report.
6.  The user checks job progress, previews the results in the website,
    and chooses whether to download the full CSV.

### Critical product requirement

The website's checking engine must use the existing Google Translate
retrieval implementation in:

`check_translated_page_evidence.py`

Do **not** replace it with `check_ml.py` or direct requests to the
original Mercado Libre pages. `check_ml.py` is a separate direct-page
diagnostic/proof-of-concept script and is not the intended website
engine.

The Google Translate script builds `translate.goog` URLs and retrieves
those translated pages. Preserve this behavior unless the project owner
explicitly changes the requirement.

### Intended user experience

The website should feel like a normal, approachable tool. Do not expose
internal implementation details such as GitHub Actions, workflow
dispatch, artifacts, Worker APIs, or infrastructure in user-facing copy.

The user should only need to: - add listing URLs, - start a check, -
return with a check reference, - review results, - download the report.

------------------------------------------------------------------------

## 2. Visual design direction

The requested aesthetic is **Groovy Retro**, combining 1970s graphic
design, Memphis design, and playful Japanese web design.

### Visual language

-   Bold, colorful, nostalgic, youthful, playful.
-   Asymmetric editorial/poster layouts.
-   Chunky rounded typography and expressive hierarchy.
-   Geometric shapes, stickers, abstract patterns, subtle grain/paper
    texture.
-   Strong color blocking and layered compositions.
-   Not a generic SaaS template, minimalist portfolio, or corporate
    dashboard.

### Palette

-   Tomato red
-   Mustard yellow
-   Cobalt blue
-   Warm cream / beige
-   Dusty pink
-   Burnt orange
-   Dark chocolate brown

### Frontend files

-   `src/main.tsx` --- React/TypeScript application.
-   `src/style.css` --- application styling.
-   `index.html` --- Vite entry HTML.
-   `package.json` --- frontend dependencies and scripts.
-   `vite.config.ts` --- Vite configuration.

The root of the repository also contains older/duplicate-looking files
named `main.tsx` and `style.css`. The active Vite source files are under
`src/` because the build log compiles `src/main.tsx`. Do not delete
root-level duplicates until their purpose is confirmed.

------------------------------------------------------------------------

## 3. Repository structure and important files

The repository has included the following files/directories:

``` text
ML-check/
├── .github/
│   └── workflows/
│       ├── check-listings.yml
│       ├── check-translated-page-evidence.yml
│       ├── diagnose-ml-access.yml
│       ├── monitor.yml
│       └── test-translate-route.yml
├── jobs/
│   └── input/
├── src/
│   ├── main.tsx
│   ├── style.css
│   └── worker.ts
├── check_ml.py
├── check_translated_page_evidence.py
├── diagnose_ml_access.py
├── diagnose_translate_route.py
├── app.py
├── index.html
├── main.tsx                 # root-level duplicate/legacy file; verify before changing
├── style.css                # root-level duplicate/legacy file; verify before changing
├── package.json
├── requirements.txt
├── tsconfig.json
├── vite.config.ts
├── wrangler.jsonc
├── Dockerfile
├── README.md
└── SETUP.md
```

The exact tree may have changed since the last inspection. Always
inspect the current branch before assuming this list is still exact.

### Important distinction between Python scripts

#### `check_translated_page_evidence.py` --- intended production website engine

This script: - accepts an input file path as its first command-line
argument (defaults to `URLs.txt`); - converts the original URL into a
Google Translate proxy URL under `translate.goog`; - fetches the
translated URL; - parses HTML using BeautifulSoup; - extracts title,
canonical URL, visible text, JSON-LD Product data, product names, offer
availability and prices; - detects unavailable wording and purchase
wording; - identifies country and listing/product ID from the original
URL; - writes `status_evidence.csv`; - saves progress after each
processed URL; - currently processes URLs sequentially and sleeps one
second after each URL.

Key output columns include:

``` text
Original_URL
Country
URL_Identifier
Identifier_Type
HTTP_Status
Final_URL
Canonical_URL
Verdict
Page_Title
Product_Names
Schema_Availability
Schema_Prices
Unavailable_Wording
Purchase_Wording
Identifier_Found_In_HTML
Response_Bytes
Content_Type
Error
Checked_At
Notes
```

Its notes explicitly state that translated-page signals are experimental
and do not prove successful checkout or complaint-driven removal.

#### `check_ml.py` --- separate direct-page checker; not the website engine

This script: - uses `requests` and BeautifulSoup to request original
Mercado Libre URLs directly; - supports `--input`, `--output`,
`--timeout`, and `--delay`; - defaults to `URLs.txt` and
`results.csv`; - writes a different CSV schema; - is used by the older
manual `check-listings.yml` workflow.

Do not accidentally point the website's `monitor.yml` back to this
script.

------------------------------------------------------------------------

## 4. Correct GitHub Actions workflow for the website

The website should trigger:

`.github/workflows/monitor.yml`

This workflow accepts two required `workflow_dispatch` inputs:

-   `job_id`
-   `input_file`

It should: 1. check out the repository; 2. set up Python 3.12; 3.
install BeautifulSoup (`beautifulsoup4`) or the minimal dependencies
actually required by the translated-page script; 4. validate that the
input path is within `jobs/input/` and ends in `.txt`; 5. execute:

``` bash
python check_translated_page_evidence.py "$INPUT_FILE"
```

6.  upload `status_evidence.csv` as an Actions artifact.

### Critical artifact contract with the Worker

The artifact name must include the job ID in the format expected by the
Worker, currently:

``` yaml
name: ml-check-results-${{ inputs.job_id }}
```

The CSV inside the ZIP must be `status_evidence.csv`.

The Worker currently searches for artifacts whose names resemble
result/output/CSV, then downloads the selected artifact ZIP. Keep
artifact naming and file contents consistent with this logic.

### Other workflows

-   `check-listings.yml`: older manual direct-check workflow; preserve
    it separately.
-   `check-translated-page-evidence.yml`: existing manual
    translated-page evidence workflow. It originally runs the
    translated-page script with its default input path and uploads
    `status_evidence.csv`.
-   `diagnose-ml-access.yml` and `test-translate-route.yml`: diagnostic
    workflows; do not confuse them with the production job workflow.

------------------------------------------------------------------------

## 5. Cloudflare Worker and API architecture

The production website is hosted on Cloudflare Workers & Pages / Workers
Builds.

The Worker source is:

`src/worker.ts`

It serves static assets through `env.ASSETS.fetch(request)` and provides
API routes.

### Expected environment

The Worker expects:

``` ts
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  GITHUB_TOKEN: string;
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  GITHUB_BRANCH?: string;
  GITHUB_WORKFLOW_FILE?: string;
  GITHUB_INPUT_DIR?: string;
}
```

### Cloudflare production variables

The last verified settings shown in Cloudflare included:

  Name                     Value
  ------------------------ ----------------
  `GITHUB_OWNER`           `TranDai108`
  `GITHUB_REPO`            `ML-check`
  `GITHUB_BRANCH`          `main`
  `GITHUB_WORKFLOW_FILE`   `monitor.yml`
  `GITHUB_INPUT_DIR`       `jobs/input`
  Secret                   `GITHUB_TOKEN`

The secret must be named exactly `GITHUB_TOKEN` (uppercase). A previous
lowercase secret `github_secret` was added and later deleted; it is not
the correct binding name.

The GitHub token diagnostic previously returned: - GitHub API
authentication: HTTP 200 - private repository access: HTTP 200

This confirms token authentication and repository read access at the
time of the test. It does **not** by itself prove the token can write
repository contents or dispatch Actions. Those operations must be tested
through a real job submission.

### API routes used by the frontend

The previously inspected Worker implemented:

-   `GET /api/health`
-   `POST /api/jobs` --- validates URLs, creates a job ID, writes a TXT
    input file into the repository, then dispatches `monitor.yml`.
-   `GET /api/jobs/:jobId` --- checks workflow run status and whether an
    artifact exists.
-   `GET /api/jobs/:jobId/results` --- downloads the workflow artifact
    ZIP.
-   `GET /api/diagnostics/github` --- diagnostic endpoint added during
    troubleshooting.

The frontend depends on these routes. Do not rename them without
updating both Worker and frontend.

### Input validation

The Worker previously: - accepted HTTP/HTTPS URLs only; - checked that
the host relates to Mercado Libre/Mercado Livre; - removed duplicates; -
allowed up to 5,000 URLs per job; - saved input files under
`jobs/input/`; - generated IDs beginning with `ml-`.

The workflow should validate input paths to prevent arbitrary repository
path access.

### Security note

The job endpoints were previously unauthenticated/public. Before broad
team or public use, add suitable authentication/rate limiting (for
example Cloudflare Access or another appropriate access control). Do not
expose the GitHub token in frontend code, logs, or responses. Never ask
the user to paste the token into chat.

------------------------------------------------------------------------

## 6. Frontend behavior and result classification

The updated frontend source was provided and inspected on 25 December
2026.

### Frontend behavior in the updated `src/main.tsx`

-   Accepts pasted URLs and `.csv`, `.xlsx`, `.xls`, `.txt` uploads.
-   For spreadsheets, looks for a column containing `URL`, `Link`, or
    `Listing`; otherwise scores columns for Mercado Libre URLs.
-   Deduplicates URLs.
-   Submits to `POST /api/jobs`.
-   Allows the user to look up a check using the returned reference.
-   Calls `GET /api/jobs/:jobId` for status.
-   Calls `GET /api/jobs/:jobId/results` to retrieve the artifact ZIP.
-   Extracts the CSV from the ZIP using JSZip and parses it using
    SheetJS (`xlsx`).
-   Shows the results preview before the user downloads the CSV.
-   Keeps the full original CSV contents for download.

### Current user-facing terminology

Use plain product language: - "Check reference" rather than "Job ID" -
"Check progress" rather than "Check workflow" - "View results" rather
than "Download artifact" - "Your results are ready" rather than "GitHub
Actions completed"

Do not show internal infrastructure terminology to normal users.

### Preview columns

The refined table is designed to show only useful columns: - Listing -
Country - Product ID - HTTP status - Result - Product / page title -
Price found

The full CSV must retain all original evidence fields. The preview is a
simplified view only; do not discard evidence from the downloadable
report.

### Color classification

The frontend classification logic inspected in `src/main.tsx`:

-   **Green --- Possible unavailable**
    -   `UNAVAILABLE_WORDING_FOUND_REVIEW`
    -   `STRUCTURED_DATA_UNAVAILABLE_REVIEW`
    -   `HTTP_404_NOT_FOUND`
    -   `HTTP_GONE_SIGNAL`
    -   structured availability values such as `outofstock`, `soldout`,
        `discontinued`
-   **Red --- Likely active**
    -   `PURCHASE_SIGNAL_FOUND_REVIEW`
    -   `PAGE_REACHABLE_BUY_SIGNAL`
-   **Amber --- Needs review**
    -   all other verdicts, including access blocked, request errors,
        unknown statuses, category redirects, etc.

These labels are indicators, not definitive enforcement outcomes: -
Green does not prove the listing was removed. - Red does not prove a
successful checkout or that every seller offer is active. - Amber means
the evidence is inconclusive or needs manual review.

### Search, filters, pagination

The refined frontend includes: - search by URL, product, ID, country,
verdict, and price; - filters for all results, possible unavailable,
likely active, and needs review; - pagination at 10 rows per page; -
summary counts for each category; - a separate "Download full CSV"
action.

------------------------------------------------------------------------

## 7. Known defects and troubleshooting history

### A. Earlier GitHub 403 error

The website originally showed a 403 when trying to upload the input
file. The code was updated to add a `User-Agent` header and diagnostic
endpoint.

A later diagnostic returned HTTP 200 for both GitHub API authentication
and private repository access. This is positive, but actual upload and
workflow dispatch still require end-to-end verification.

### B. Cloudflare deployment configuration mismatch

A Cloudflare build log dated 24 December 2026 showed:

``` text
Config Worker name: ml-check-groovy
Expected Worker name: ml-check
```

It also showed:

``` text
Can't set compatibility date in the future: 2026-12-25
[code: 10021]
```

The log showed the frontend build and assets upload succeeded, but the
Worker deployment failed.

The relevant `wrangler.jsonc` settings need to match the actual deployed
Worker: - `name` should be `ml-check`. - `compatibility_date` must not
be in the future relative to the deployment date.

For the 24 December build, `2026-12-24` was a valid correction. Do not
blindly retain an old date forever; use a date no later than the current
date when changing it. Preserve all other existing `wrangler.jsonc`
configuration, especially assets configuration and bindings.

### C. TypeScript compile error in refined frontend

An earlier Cloudflare build failed with errors like:

``` text
Property 'Original_URL' does not exist on type '{ _kind: SignalKind; }'
Property 'Country' does not exist on type '{ _kind: SignalKind; }'
```

The cause was TypeScript inference for the enriched result record array.

The fix added an explicit type:

``` tsx
type ResultRecord = Record<string, string>;
type SignalKind = 'possible-removed' | 'active' | 'review';

type ClassifiedRecord = ResultRecord & {
  _kind: SignalKind;
};
```

and typed the memo:

``` tsx
const classified = useMemo<ClassifiedRecord[]>(
  () => records.map(
    (r): ClassifiedRecord => ({
      ...r,
      _kind: classify(r),
    })
  ),
  [records]
);
```

A later build log showed: - `tsc -b` passed; - Vite production build
passed; - assets uploaded; - Worker deployment then failed because of
the Wrangler name/date mismatch.

### D. Blank page / React runtime error

The user later saw a blank cream-colored page. Chrome DevTools Console
showed:

``` text
TypeError: Cannot read properties of undefined (reading 'length')
```

The stack trace referenced a minified JS bundle around line 40. The
likely issue identified was the URL shortening helper being called with
an undefined URL. The earlier helper assumed a string and accessed
`.length` in its catch path.

A defensive replacement was suggested:

``` tsx
function shortUrl(value?: string) {
  if (!value || typeof value !== 'string') {
    return 'URL unavailable';
  }

  try {
    const u = new URL(value);
    const path = u.pathname.length > 32
      ? `${u.pathname.slice(0, 29)}…`
      : u.pathname;

    return `${u.hostname}${path}`;
  } catch {
    return value.length > 44
      ? `${value.slice(0, 41)}…`
      : value;
  }
}
```

and the table should call:

``` tsx
shortUrl(r.Original_URL || r.Final_URL || '')
```

**Important:** This was a proposed targeted fix based on the console
error. Do not assume it has been committed or verified unless current
repository source confirms it. Also inspect other places that assume
required CSV fields exist. A single malformed row should not crash the
whole React application.

### E. Latest known deployment status

The latest verified source files uploaded by the user contained the
refined frontend implementation. The latest build log showed successful
TypeScript compilation and Vite build, but Worker deployment failure due
to Wrangler configuration mismatch.

The user subsequently reported a blank page and a runtime error. The
current live state must be re-tested; do not assume the page is fixed or
the latest source is deployed.

------------------------------------------------------------------------

## 8. Performance improvement plan --- Google Translate retrieval

The user wants faster checking while maintaining evidence quality.

### Current bottleneck

`check_translated_page_evidence.py` processes URLs sequentially and
calls `time.sleep(1)` between URLs. This is a major throughput
limitation for large batches.

### Recommended approach

Use **bounded concurrency**, not unlimited parallel requests.

A cautious starting point: - 3 concurrent workers; - 30--35 second
request timeout; - at most 2 retries for transient network errors and
retryable server errors; - exponential backoff with jitter; - do not
retry permanent 4xx errors such as 403/404 without a clear reason; -
preserve one result row per input URL; - write progress incrementally
and safely; - preserve input order in the final CSV; - retain all
current extraction logic and CSV fields; - record attempt count and
final error information if schema changes are approved; - never treat
timeout, blocked response, or failed retrieval as proof of removal.

### Quality requirements

Do not alter: - Google Translate URL construction; - URL identifier
extraction; - country identification; - BeautifulSoup parsing; - JSON-LD
product extraction; - unavailable/purchase wording rules; - verdict
semantics; - original evidence columns,

unless the change is separately reviewed and tested.

Concurrency should be implemented around the per-URL fetch/parse
function. Results should be collected with their original index and
written in input order. Protect CSV writing from concurrent workers:
workers should return records, and a single coordinator should persist
completed records or write atomically.

### Testing before rollout

Compare the existing sequential version and the concurrent version on
the same representative sample: - ordinary listing pages; -
unavailable/closed listing pages; - catalog product pages; - user
product URLs; - blocked/403/429 responses; - redirects to categories; -
malformed or unrecognized URLs.

Compare verdicts and key evidence fields. The concurrent version should
not silently change classification outcomes. Start with 3 workers and
increase only after measured stability.

------------------------------------------------------------------------

## 9. Build and validation checklist

The project owner explicitly requires that code be double-checked and
tested before it is provided.

**Do not claim code is tested unless it has actually been run.**

Before proposing or delivering code: 1. Inspect the current files and
exact paths. 2. Confirm whether the active file is under `src/` or at
repository root. 3. Preserve existing API contracts and Google Translate
behavior. 4. Run TypeScript validation:

``` bash
npx tsc -b
```

5.  Run frontend build:

``` bash
npm run build
```

6.  Test Python syntax:

``` bash
python -m py_compile check_translated_page_evidence.py
```

7.  Test workflow YAML syntax with an appropriate YAML parser or
    actionlint if available.
8.  Test result parsing with missing/null fields, empty CSV, malformed
    values, and unusual URLs.
9.  Check that the artifact name and CSV filename match what the Worker
    expects.
10. Review `wrangler.jsonc` before changing deployment configuration.
11. State clearly what was tested locally and what still needs live
    Cloudflare/GitHub testing.

If no local execution environment or repository access is available, say
so and provide a verification plan rather than claiming the code runs.

------------------------------------------------------------------------

## 10. Current environment and deployment configuration

### Cloudflare Build settings last shown

  Setting                     Value
  --------------------------- ------------------------------------
  Git repository              `TranDai108/ML-check`
  Production branch           `main`
  Build command               `npm run build`
  Deploy command              `npx wrangler deploy`
  Root directory              `/`
  Build watch include path    `*`
  Build watch exclude paths   shown as `node_modules/*`, `.git/`

The GitHub repository connection and production branch looked correct in
the screenshots. The `Trigger events` settings page (Cron, Queues, Email
triggers) is unrelated to Git-connected build triggers; do not ask the
user to configure those for automatic builds.

### Frontend stack observed in build logs

-   React 18
-   TypeScript 5.9
-   Vite 6
-   `xlsx` for spreadsheet/CSV parsing
-   `jszip` for extracting the downloaded artifact ZIP
-   `lucide-react` for icons
-   Wrangler 4

The build log also showed Python dependencies being installed from
`requirements.txt`, including Streamlit, pandas, openpyxl, requests, and
BeautifulSoup. This is unnecessary overhead for a workflow that only
needs BeautifulSoup, but do not change the build setup without checking
why `requirements.txt` is installed by the Cloudflare build environment.

------------------------------------------------------------------------

## 11. Working rules for any AI or developer continuing this project

These are mandatory project constraints:

1.  **Google Translate retrieval is the intended checker.** Never
    silently switch to direct Mercado Libre HTTP retrieval.
2.  Keep `check_translated_page_evidence.py` as the website's processing
    engine.
3.  Keep the frontend API contract synchronized with `src/worker.ts`.
4.  Keep the artifact name and CSV filename synchronized between
    `monitor.yml` and the Worker.
5.  Do not expose GitHub/Cloudflare implementation details in normal
    user-facing UI copy.
6.  Preserve the full CSV evidence even when the website preview hides
    technical columns.
7.  Green = possible unavailable; red = likely active/purchase signal;
    amber = needs review. These are evidence signals, not final
    enforcement determinations.
8.  Never classify a timeout, blocked page, or retrieval failure as
    removed.
9.  Do not modify working components just to simplify the code.
10. Do not delete root-level duplicate files until their role is
    verified.
11. Do not ask the user to regenerate secrets when diagnostics already
    show authentication is working, unless new evidence supports it.
12. Avoid repeated manual redeployments or deleting/recreating the
    Worker. Verify the Git-connected build and Wrangler configuration
    first.
13. Explain steps in beginner-friendly language. The user prefers exact
    file paths, exact replacement instructions, and clear next actions.
14. The user expects code to be double-checked and run through relevant
    validation before it is presented as ready to deploy.
15. Clearly distinguish verified facts, likely causes, and unverified
    assumptions.

------------------------------------------------------------------------

## 12. Immediate next actions

Based on the last known state, the next developer/AI should:

1.  Inspect the current `wrangler.jsonc` and confirm `name` is
    `ml-check` and compatibility date is not in the future.
2.  Inspect the latest deployed Worker and current GitHub commit; do not
    assume the previous build is now live.
3.  Investigate the blank page using the reported Chrome Console error
    (`Cannot read properties of undefined (reading 'length')`).
4.  Confirm whether the defensive `shortUrl` change was actually
    committed. If not, apply it and audit other fields for
    undefined/null assumptions.
5.  Run `npx tsc -b` and `npm run build` before asking the user to
    commit.
6.  Once the UI is restored, test job submission, progress lookup,
    result retrieval, preview, and CSV download end-to-end.
7.  Only after the end-to-end path is stable, implement bounded
    concurrency in the Google Translate script and compare output
    quality against the sequential version.

------------------------------------------------------------------------

## 13. Useful links

-   Repository: https://github.com/TranDai108/ML-check
-   Source folder: https://github.com/TranDai108/ML-check/tree/main/src
-   Frontend:
    https://github.com/TranDai108/ML-check/blob/main/src/main.tsx
-   Styles:
    https://github.com/TranDai108/ML-check/blob/main/src/style.css
-   Worker:
    https://github.com/TranDai108/ML-check/blob/main/src/worker.ts
-   Monitor workflow:
    https://github.com/TranDai108/ML-check/blob/main/.github/workflows/monitor.yml
-   Google Translate checker:
    https://github.com/TranDai108/ML-check/blob/main/check_translated_page_evidence.py
-   Production website: https://ml-check.tpdai108.workers.dev
-   GitHub Actions: https://github.com/TranDai108/ML-check/actions

------------------------------------------------------------------------

**End of handoff document.**

When continuing the project, read this document first, inspect the
current repository state, and then proceed from the immediate next
actions. The repository may have changed since this document was
written, so current source and deployment evidence always take
precedence over this historical snapshot.
