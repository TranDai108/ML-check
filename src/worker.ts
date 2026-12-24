interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  GITHUB_TOKEN: string;
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  GITHUB_BRANCH?: string;
  GITHUB_WORKFLOW_FILE?: string;
  GITHUB_INPUT_DIR?: string;
}

const GH = 'https://api.github.com';
const headers = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'Content-Type': 'application/json',
  'User-Agent': 'ML-Check-Cloudflare',
});
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const err = (message: string, status = 400) => json({ error: message }, status);

async function gh(env: Env, path: string, init: RequestInit = {}) {
  const response = await fetch(`${GH}${path}`, {
    ...init,
    headers: { ...headers(env.GITHUB_TOKEN), ...(init.headers || {}) },
  });
  return response;
}
function b64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}
function safeJobId(value: string) { return /^[a-zA-Z0-9_-]{6,80}$/.test(value); }
function repoPath(env: Env) { return `/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`; }

async function createJob(request: Request, env: Env): Promise<Response> {
  let body: { urls?: unknown };
  try { body = await request.json() as { urls?: unknown }; } catch { return err('Request body must be valid JSON.'); }
  const urls = Array.isArray(body.urls) ? [...new Set(body.urls.map(v => String(v).trim()).filter(Boolean))] : [];
  if (!urls.length) return err('Add at least one product URL.');
  if (urls.length > 5000) return err('A maximum of 5,000 URLs can be submitted in one job.');
  const invalid = urls.find(url => {
    try { const parsed = new URL(url); return !['http:', 'https:'].includes(parsed.protocol) || !/mercadolibre|mercadolivre/i.test(parsed.hostname); }
    catch { return true; }
  });
  if (invalid) return err(`This does not look like a Mercado Libre URL: ${invalid}`);
  if (!env.GITHUB_TOKEN) return err('The backend is missing its GITHUB_TOKEN secret.', 500);

  const jobId = `ml-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomUUID().slice(0, 8)}`;
  const fileName = `${jobId}.txt`;
  const filePath = `${(env.GITHUB_INPUT_DIR || 'jobs/input').replace(/^\/+|\/+$/g, '')}/${fileName}`;
  const contentUrl = `${repoPath(env)}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}`;
  const upload = await gh(env, contentUrl, {
    method: 'PUT',
    body: JSON.stringify({ message: `Add ML Check input ${jobId}`, content: b64(urls.join('\n') + '\n'), branch: env.GITHUB_BRANCH || 'main' }),
  });
  if (!upload.ok) return err(`Could not upload the input file to GitHub (${upload.status}): ${await upload.text()}`, 502);

  const workflow = encodeURIComponent(env.GITHUB_WORKFLOW_FILE || 'monitor.yml');
  const dispatch = await gh(env, `${repoPath(env)}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({
      ref: env.GITHUB_BRANCH || 'main',
      inputs: { job_id: jobId, input_file: filePath },
    }),
  });
  if (!dispatch.ok) return err(`Input was uploaded, but GitHub Actions could not be triggered (${dispatch.status}). Check that ${env.GITHUB_WORKFLOW_FILE || 'monitor.yml'} accepts workflow_dispatch inputs named job_id and input_file. GitHub says: ${await dispatch.text()}`, 502);
  return json({ job_id: jobId, input_file: filePath, message: `Submitted ${urls.length} unique URL(s) to GitHub Actions.` }, 202);
}

async function findRun(env: Env, jobId: string) {
  const workflow = encodeURIComponent(env.GITHUB_WORKFLOW_FILE || 'monitor.yml');
  const response = await gh(env, `${repoPath(env)}/actions/workflows/${workflow}/runs?branch=${encodeURIComponent(env.GITHUB_BRANCH || 'main')}&per_page=100`);
  if (!response.ok) throw new Error(`GitHub run lookup failed (${response.status}): ${await response.text()}`);
  const data = await response.json() as { workflow_runs?: Array<Record<string, unknown>> };
  const runs = data.workflow_runs || [];
  return runs.find(run => String(run.display_title || '').includes(jobId) || String(run.name || '').includes(jobId));
}
async function jobStatus(env: Env, jobId: string) {
  if (!safeJobId(jobId)) return err('Invalid job ID.');
  try {
    const run = await findRun(env, jobId);
    if (!run) return json({ job_id: jobId, status: 'queued', artifact_ready: false, message: 'The workflow has not appeared in GitHub yet. Wait a few seconds and check again.' });
    const status = String(run.status || 'queued');
    const conclusion = run.conclusion == null ? null : String(run.conclusion);
    const artifactsResponse = await gh(env, `${repoPath(env)}/actions/runs/${run.id}/artifacts`);
    let artifactReady = false;
    if (artifactsResponse.ok) {
      const artifacts = await artifactsResponse.json() as { artifacts?: Array<{ expired?: boolean }> };
      artifactReady = Boolean(artifacts.artifacts?.some(a => !a.expired));
    }
    return json({
      job_id: jobId,
      status: status === 'completed' ? 'completed' : status,
      conclusion,
      artifact_ready: artifactReady,
      html_url: run.html_url,
      run_id: run.id,
      message: status === 'completed' ? `Workflow finished: ${conclusion || 'unknown conclusion'}.` : `GitHub Actions is ${status}.`,
    });
  } catch (e) { return err(e instanceof Error ? e.message : 'Could not retrieve job status.', 502); }
}
async function jobResults(env: Env, jobId: string): Promise<Response> {
  if (!safeJobId(jobId)) return err('Invalid job ID.');
  try {
    const run = await findRun(env, jobId);
    if (!run) return err('The GitHub Actions run has not appeared yet.', 404);
    const response = await gh(env, `${repoPath(env)}/actions/runs/${run.id}/artifacts`);
    if (!response.ok) return err(`Could not list workflow artifacts (${response.status}).`, 502);
    const data = await response.json() as { artifacts?: Array<{ id: number; name: string; expired?: boolean }> };
    const artifacts = (data.artifacts || []).filter(a => !a.expired);
    if (!artifacts.length) return err('No downloadable artifact is available yet. Confirm the workflow uploads its CSV output as a GitHub Actions artifact.', 404);
    const preferred = artifacts.find(a => /result|output|csv/i.test(a.name)) || artifacts[0];
    const download = await gh(env, `${repoPath(env)}/actions/artifacts/${preferred.id}/zip`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!download.ok) return err(`Could not download artifact (${download.status}).`, 502);
    return new Response(download.body, { headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${jobId}-results.zip"`,
      'Cache-Control': 'no-store',
    } });
  } catch (e) { return err(e instanceof Error ? e.message : 'Could not download results.', 502); }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') return json({ ok: true, service: 'ml-check-api' });
    if (url.pathname === '/api/jobs' && request.method === 'POST') return createJob(request, env);
    const match = url.pathname.match(/^\/api\/jobs\/([^/]+)(\/results)?$/);
    if (match && request.method === 'GET') {
      const jobId = decodeURIComponent(match[1]);
      return match[2] ? jobResults(env, jobId) : jobStatus(env, jobId);
    }
    if (url.pathname.startsWith('/api/')) return err('API route not found.', 404);
    return env.ASSETS.fetch(request);
  },
};
