# Mercado Libre Monitor — Team MVP

## What this MVP does
- Accepts pasted Mercado Libre URLs or CSV/XLSX/TXT uploads.
- Detects a URL/Link/Listing column, or chooses the column with the most Mercado Libre URLs.
- Uploads a temporary job input CSV to your private GitHub repository.
- Triggers the `monitor.yml` GitHub Actions workflow.
- Lets the user check the job status and download the result CSV in the website.
- Removes the temporary input file from the repository when the user clicks the cleanup button.

The worker uses the Google Translate retrieval method from the prototype and extracts page titles, canonical URLs, Schema.org Product/Offer availability, prices, and text signals.

## Important limitations
- Translated-page output may be cached, incomplete, or changed by Google Translate.
- `PURCHASE_SIGNAL_FOUND_REVIEW` and `UNAVAILABLE_WORDING_FOUND_REVIEW` are evidence signals, not definitive live checkout results.
- The tool cannot prove that Mercado Libre removed a listing because of a complaint.
- GitHub Actions and Google Translate availability, rate limits, and marketplace access may change.
- This MVP has no multi-user audit log or per-user permissions. Its shared password is suitable only for a controlled internal pilot. For production team use, add company SSO and role-based access.

## A. GitHub repository setup

Use your existing PRIVATE repository, e.g. `ML-check`.

Upload/commit these project files to the repository root:
- `app.py`
- `check_translated_page_evidence.py`
- `requirements.txt`
- `.github/workflows/monitor.yml`
- `.gitignore`
- `Dockerfile`

Do not upload `.streamlit/secrets.toml`.

The workflow must be present at exactly:
`.github/workflows/monitor.yml`

Enable Actions for the repository. The workflow is manually dispatched by the website.

## B. Create a fine-grained GitHub token

GitHub -> Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new token.

Recommended:
- Resource owner: your account or organization.
- Repository access: Only select your private `ML-check` repository.
- Repository permissions:
  - Actions: Read and write
  - Contents: Read and write
  - Metadata: Read-only (automatically required)

Set an expiry consistent with your team's security policy. Copy the token once. Never paste it into source code or commit it.

Why Contents write? The app temporarily uploads each job's input CSV into `jobs/input/` so GitHub Actions can read it. The app can delete that input after downloading the result.

## C. Configure the Streamlit app

Copy `.streamlit/secrets.example.toml` to `.streamlit/secrets.toml`.

Fill in:
- `app.team_password`: a long shared password for the internal pilot.
- `github.owner`: GitHub username or organization.
- `github.repo`: repository name.
- `github.branch`: normally `main`.
- `github.token`: fine-grained token.

Keep `secrets.toml` private. It is ignored by `.gitignore`.

## D. Run locally for a team pilot

Python 3.10+ recommended.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
streamlit run app.py
```

Open `http://localhost:8501`.

To make it reachable on your office LAN, run:

```bash
streamlit run app.py --server.address 0.0.0.0 --server.port 8501
```

Only do this on a trusted company network or behind a VPN/firewall. Do not expose the unauthenticated development server directly to the public internet.

## E. Run with Docker

```bash
docker build -t mercado-libre-monitor .
docker run --rm -p 8501:8501 \
  -v "$PWD/.streamlit/secrets.toml:/app/.streamlit/secrets.toml:ro" \
  mercado-libre-monitor
```

## F. User workflow

1. Open the website.
2. Enter the team password.
3. Paste URLs or upload CSV/XLSX/TXT.
4. Click Start checking.
5. Copy the generated Job ID.
6. Open Job results, enter the Job ID and click Check job status.
7. When the workflow completes, preview and download the CSV.
8. Click Remove temporary input from GitHub repository after download.

If the app is restarted, users can still enter a Job ID manually. The app searches recent workflow runs.

## G. First test

Start with 5–10 URLs. Confirm:
- Workflow is dispatched.
- GitHub Actions completes.
- Artifact is created.
- The app downloads and displays the CSV.
- Temporary input can be deleted.

Do not begin with thousands of URLs until the end-to-end workflow is confirmed.

## Known MVP constraints
- The app polls GitHub only when the user clicks Check job status; it does not continuously poll.
- Job input CSVs are stored temporarily in the private repository until cleaned up.
- GitHub Actions workflow artifacts expire after 7 days.
- Team password is shared; use company SSO before broad rollout.
