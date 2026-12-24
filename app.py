import base64
import io
import json
import time
import uuid
import zipfile
from datetime import datetime, timezone

import pandas as pd
import requests
import streamlit as st

st.set_page_config(page_title="Mercado Libre Monitor", page_icon="🛍️", layout="wide")

GITHUB_API = "https://api.github.com"


def get_config():
    try:
        return st.secrets["github"]
    except Exception:
        return {}


def github_headers(token):
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }


def github_request(method, url, token, **kwargs):
    response = requests.request(
        method, url, headers=github_headers(token), timeout=45, **kwargs
    )
    if not response.ok:
        try:
            detail = response.json().get("message", response.text[:500])
        except Exception:
            detail = response.text[:500]
        raise RuntimeError(f"GitHub API {response.status_code}: {detail}")
    return response


def parse_urls_from_upload(uploaded_file):
    name = uploaded_file.name.lower()
    data = uploaded_file.getvalue()
    if name.endswith(".csv"):
        df = pd.read_csv(io.BytesIO(data), dtype=str, keep_default_na=False)
    elif name.endswith((".xlsx", ".xls")):
        df = pd.read_excel(io.BytesIO(data), dtype=str).fillna("")
    elif name.endswith(".txt"):
        return [
            line.strip() for line in data.decode("utf-8-sig").splitlines()
            if line.strip() and not line.lstrip().startswith("#")
        ]
    else:
        raise ValueError("Supported files: CSV, XLSX, XLS, TXT.")

    if df.empty:
        return []

    candidates = [c for c in df.columns if any(k in str(c).lower() for k in ("url", "link", "listing"))]
    if candidates:
        column = candidates[0]
    else:
        # Fallback: choose the column containing the most Mercado Libre URLs.
        scores = {
            c: df[c].astype(str).str.contains(r"mercadolibre|mercadolivre", case=False, regex=True).sum()
            for c in df.columns
        }
        column = max(scores, key=scores.get)
        if scores[column] == 0:
            raise ValueError("No URL column detected. Name a column URL, Link, or Listing URL.")
    return [str(x).strip() for x in df[column].tolist() if str(x).strip()]


def normalize_urls(text):
    return [x.strip() for x in text.splitlines() if x.strip() and not x.lstrip().startswith("#")]


def upload_input(owner, repo, branch, token, job_id, urls):
    content = "URL\n" + "\n".join(urls) + "\n"
    path = f"jobs/input/{job_id}.csv"
    url = f"{GITHUB_API}/repos/{owner}/{repo}/contents/{path}"
    payload = {
        "message": f"Add temporary input for job {job_id}",
        "content": base64.b64encode(content.encode("utf-8")).decode("ascii"),
        "branch": branch,
    }
    github_request("PUT", url, token, json=payload)
    return path


def dispatch_workflow(owner, repo, branch, token, job_id, input_path):
    url = f"{GITHUB_API}/repos/{owner}/{repo}/actions/workflows/monitor.yml/dispatches"
    payload = {"ref": branch, "inputs": {"job_id": job_id, "input_path": input_path}}
    response = requests.post(url, headers=github_headers(token), json=payload, timeout=45)
    if response.status_code not in (204,):
        try:
            detail = response.json().get("message", response.text[:500])
        except Exception:
            detail = response.text[:500]
        raise RuntimeError(f"Workflow dispatch failed ({response.status_code}): {detail}")


def find_run(owner, repo, token, job_id):
    url = f"{GITHUB_API}/repos/{owner}/{repo}/actions/workflows/monitor.yml/runs"
    response = github_request("GET", url, token, params={"per_page": 20})
    for run in response.json().get("workflow_runs", []):
        if job_id in (run.get("display_title") or "") or job_id in (run.get("name") or ""):
            return run
    return None


def get_artifact(owner, repo, token, run_id, job_id):
    url = f"{GITHUB_API}/repos/{owner}/{repo}/actions/runs/{run_id}/artifacts"
    response = github_request("GET", url, token)
    target = f"mercado-libre-results-{job_id}"
    for artifact in response.json().get("artifacts", []):
        if artifact.get("name") == target and not artifact.get("expired"):
            archive = requests.get(
                artifact["archive_download_url"],
                headers=github_headers(token),
                timeout=90,
            )
            if not archive.ok:
                raise RuntimeError(f"Artifact download failed: HTTP {archive.status_code}")
            with zipfile.ZipFile(io.BytesIO(archive.content)) as zf:
                csv_names = [n for n in zf.namelist() if n.lower().endswith(".csv")]
                if not csv_names:
                    raise RuntimeError("Artifact ZIP contains no CSV.")
                return zf.read(csv_names[0])
    return None


def delete_input(owner, repo, token, branch, path):
    url = f"{GITHUB_API}/repos/{owner}/{repo}/contents/{path}"
    response = github_request("GET", url, token, params={"ref": branch})
    sha = response.json()["sha"]
    github_request("DELETE", url, token, json={
        "message": "Remove temporary input after monitoring job",
        "sha": sha,
        "branch": branch,
    })


def status_badge(value):
    value = str(value)
    if "PURCHASE_SIGNAL" in value or "InStock" in value:
        return "🟢 " + value
    if "UNAVAILABLE" in value or "OutOfStock" in value:
        return "🔴 " + value
    if "REDIRECT" in value or "UNKNOWN" in value or "REVIEW" in value:
        return "🟡 " + value
    return "⚪ " + value


st.title("🛍️ Mercado Libre Monitor")
st.caption("Bulk product-page and availability-signal monitoring across Mercado Libre marketplaces.")

# Lightweight shared-password gate for an internal/team MVP.
try:
    app_password = st.secrets["app"]["team_password"]
except Exception:
    app_password = ""

if app_password:
    if not st.session_state.get("authenticated"):
        st.subheader("Team access")
        entered = st.text_input("Team password", type="password")
        if st.button("Sign in", type="primary"):
            if entered == app_password:
                st.session_state["authenticated"] = True
                st.rerun()
            else:
                st.error("Incorrect password.")
        st.stop()
else:
    st.warning("Team password is not configured. Configure it in .streamlit/secrets.toml before sharing this app.")

config = get_config()
required = ("owner", "repo", "token")
if not all(config.get(k) for k in required):
    st.error("GitHub integration is not configured. See SETUP.md and create .streamlit/secrets.toml.")
    st.stop()

owner = config["owner"]
repo = config["repo"]
branch = config.get("branch", "main")
token = config["token"]

with st.sidebar:
    st.header("About")
    st.write("Upload a URL file or paste listing links. The checker runs remotely through GitHub Actions.")
    st.caption("Google Translate retrieval is an experimental source. Signals are not guaranteed proof of live purchase or complaint-driven removal.")
    if st.button("Sign out"):
        st.session_state["authenticated"] = False
        st.rerun()

tab_check, tab_results = st.tabs(["➕ New check", "📊 Job results"])

with tab_check:
    st.subheader("Import listings")
    upload = st.file_uploader("Upload CSV, Excel or TXT", type=["csv", "xlsx", "xls", "txt"])
    pasted = st.text_area("Or paste listing URLs (one per line)", height=150, placeholder="https://www.mercadolibre.com.ar/...\nhttps://articulo.mercadolibre.com.mx/...")
    urls = []
    if upload is not None:
        try:
            urls.extend(parse_urls_from_upload(upload))
            st.success(f"Detected {len(urls)} URLs in {upload.name}.")
        except Exception as e:
            st.error(str(e))
    urls.extend(normalize_urls(pasted))
    urls = list(dict.fromkeys(urls))
    st.info(f"{len(urls)} unique URL(s) ready.")
    st.caption("The CSV/Excel importer looks for a column named URL, Link, or Listing. If none exists, it selects the column containing the most Mercado Libre URLs.")
    if st.button("Start checking", type="primary", disabled=(len(urls) == 0)):
        job_id = datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
        try:
            with st.spinner("Sending URLs to GitHub Actions..."):
                input_path = upload_input(owner, repo, branch, token, job_id, urls)
                dispatch_workflow(owner, repo, branch, token, job_id, input_path)
            st.session_state["job_id"] = job_id
            st.session_state["job_input_path"] = input_path
            st.session_state["job_started"] = time.time()
            st.success(f"Job submitted: {job_id}")
            st.link_button("Open GitHub Actions run history", f"https://github.com/{owner}/{repo}/actions")
        except Exception as e:
            st.error(str(e))

with tab_results:
    st.subheader("Check job status and download results")
    job_id = st.text_input("Job ID", value=st.session_state.get("job_id", ""))
    if st.button("Check job status", type="primary", disabled=not job_id.strip()):
        try:
            with st.spinner("Checking GitHub Actions..."):
                run = find_run(owner, repo, token, job_id.strip())
            if not run:
                st.warning("Run not found yet. Wait a few seconds and try again.")
            else:
                st.write(f"**Workflow:** {run.get('display_title')}")
                st.write(f"**Status:** {run.get('status')} | **Conclusion:** {run.get('conclusion') or 'In progress'}")
                st.link_button("Open workflow run", run["html_url"])
                if run.get("status") == "completed":
                    data = get_artifact(owner, repo, token, run["id"], job_id.strip())
                    if data:
                        df = pd.read_csv(io.BytesIO(data), dtype=str).fillna("")
                        st.success(f"Results ready: {len(df)} row(s).")
                        st.dataframe(df, use_container_width=True, hide_index=True)
                        st.download_button(
                            "Download results CSV",
                            data=data,
                            file_name=f"mercado-libre-results-{job_id}.csv",
                            mime="text/csv",
                            type="primary",
                        )
                        if st.button("Remove temporary input from GitHub repository"):
                            path = st.session_state.get("job_input_path", "")
                            if path:
                                delete_input(owner, repo, token, branch, path)
                                st.success("Temporary input removed from repository.")
                    else:
                        st.warning("The workflow completed, but the result artifact is not available yet.")
        except Exception as e:
            st.error(str(e))

st.divider()
st.caption("MVP: private/team deployment recommended. Do not commit secrets.toml or GitHub tokens to the repository.")
