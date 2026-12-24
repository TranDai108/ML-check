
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
const APP_USER_AGENT = 'TranDai108';

type GitHubError = {
  message?: string;
  documentation_url?: string;
};

type WorkflowRun = {
  id: number;
  name?: string;
  display_title?: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
  run_number?: number;
};

type WorkflowRunsResponse = {
  workflow_runs?: WorkflowRun[];
};

type ArtifactsResponse = {
  artifacts?: Array<{
    id: number;
    name: string;
    expired?: boolean;
  }>;
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function err(message: string, status = 400): Response {
  return json({ error: message }, status);
}

function repoPath(env: Env): string {
  return `/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`;
}

// Centralized GitHub API request helper.
// Every GitHub request receives the same authentication and headers.
async function gh(
  env: Env,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const requestHeaders = new Headers(init.headers);

  requestHeaders.set(
    'Authorization',
    `Bearer ${env.GITHUB_TOKEN}`,
  );

  requestHeaders.set(
    'Accept',
    'application/vnd.github+json',
  );

  requestHeaders.set(
    'X-GitHub-Api-Version',
    '2022-11-28',
  );

  requestHeaders.set(
    'User-Agent',
    APP_USER_AGENT,
  );

  if (init.body !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }

  return fetch(`${GH}${path}`, {
    ...init,
    headers: requestHeaders,
  });
}

// Read GitHub error responses without exposing credentials.
async function githubError(response: Response): Promise<string> {
  const requestId = response.headers.get('x-github-request-id');
  const contentType = response.headers.get('content-type') || 'unknown';

  let message = '';

  try {
    const text = await response.text();

    try {
      const data = JSON.parse(text) as GitHubError;
      message = data.message || text;
    } catch {
      message = text;
    }
  } catch {
    message = 'Unable to read GitHub response.';
  }

  return [
    `HTTP ${response.status}`,
    message.slice(0, 1500),
    `Content-Type: ${contentType}`,
    requestId ? `GitHub Request ID: ${requestId}` : 'No GitHub Request ID returned.',
  ].join('\n');
}

function b64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function safeJobId(value: string): boolean {
  return /^ml-[a-zA-Z0-9_-]{6,80}$/.test(value);
}

function validEnv(env: Env): string | null {
  if (!env.GITHUB_TOKEN) return 'GITHUB_TOKEN secret is missing.';
  if (!env.GITHUB_OWNER) return 'GITHUB_OWNER is missing.';
  if (!env.GITHUB_REPO) return 'GITHUB_REPO is missing.';
  return null;
}

function getInputDirectory(env: Env): string {
  return (env.GITHUB_INPUT_DIR || 'jobs/input')
    .replace(/^\/+|\/+$/g, '');
}

// Validate and normalize Mercado Libre URLs.
function validateUrls(input: unknown): string[] | string {
  if (!Array.isArray(input)) {
    return 'URLs must be supplied as an array.';
  }

  const urls = [
    ...new Set(
      input
        .filter((v): v is string => typeof v === 'string')
        .map(v => v.trim())
        .filter(Boolean),
    ),
  ];

  if (!urls.length) {
    return 'Add at least one product URL.';
  }

  if (urls.length > 5000) {
    return 'A maximum of 5,000 URLs can be submitted in one job.';
  }

  for (const value of urls) {
    try {
      const parsed = new URL(value);

      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return `Invalid URL protocol: ${value}`;
      }

      if (
        !/(^|\.)mercadolibre\./i.test(parsed.hostname) &&
        !/(^|\.)mercadolivre\./i.test(parsed.hostname)
      ) {
        return `This does not look like a Mercado Libre URL: ${value}`;
      }
    } catch {
      return `Invalid URL: ${value}`;
    }
  }

  return urls;
}

// Create a new monitoring job.
async function createJob(
  request: Request,
  env: Env,
): Promise<Response> {
  const configError = validEnv(env);

  if (configError) {
    return err(configError, 500);
  }

  let body: { urls?: unknown };

  try {
    body = await request.json() as { urls?: unknown };
  } catch {
    return err('Request body must be valid JSON.');
  }

  const validated = validateUrls(body.urls);

  if (typeof validated === 'string') {
    return err(validated);
  }

  const urls = validated;

  const jobId = `ml-${new Date()
    .toISOString()
    .replace(/[-:.TZ]/g, '')
    .slice(0, 14)}-${crypto.randomUUID().slice(0, 8)}`;

  const filePath = `${getInputDirectory(env)}/${jobId}.txt`;

  const encodedPath = filePath
    .split('/')
    .map(encodeURIComponent)
    .join('/');

  const contentUrl = `${repoPath(env)}/contents/${encodedPath}`;

  // STEP 1: Upload input file to GitHub.
  let upload: Response;

  try {
    upload = await gh(env, contentUrl, {
      method: 'PUT',
      body: JSON.stringify({
        message: `Add ML Check input ${jobId}`,
        content: b64(urls.join('\n') + '\n'),
        branch: env.GITHUB_BRANCH || 'main',
      }),
    });
  } catch (e) {
    return err(
      `GitHub upload request failed: ${
        e instanceof Error ? e.message : 'Unknown network error.'
      }`,
      502,
    );
  }

  if (!upload.ok) {
    return err(
      `Could not upload input file to GitHub:\n${await githubError(upload)}`,
      502,
    );
  }

  // STEP 2: Trigger GitHub Actions.
  const workflow = encodeURIComponent(
    env.GITHUB_WORKFLOW_FILE || 'monitor.yml',
  );

  let dispatch: Response;

  try {
    dispatch = await gh(
      env,
      `${repoPath(env)}/actions/workflows/${workflow}/dispatches`,
      {
        method: 'POST',
        body: JSON.stringify({
          ref: env.GITHUB_BRANCH || 'main',
          inputs: {
            job_id: jobId,
            input_file: filePath,
          },
        }),
      },
    );
  } catch (e) {
    return err(
      `Input was uploaded, but workflow dispatch failed: ${
        e instanceof Error ? e.message : 'Unknown network error.'
      }. Input file: ${filePath}`,
      502,
    );
  }

  if (!dispatch.ok) {
    return err(
      `Input was uploaded, but GitHub Actions could not be triggered:\n${await githubError(dispatch)}\n\nCheck workflow_dispatch inputs: job_id and input_file.`,
      502,
    );
  }

  return json(
    {
      success: true,
      job_id: jobId,
      input_file: filePath,
      total_urls: urls.length,
      message: `Successfully submitted ${urls.length} unique URL(s) to GitHub Actions.`,
    },
    202,
  );
}

// Find the GitHub Actions execution associated with a job.
async function findRun(
  env: Env,
  jobId: string,
): Promise<WorkflowRun | undefined> {
  const workflow = encodeURIComponent(
    env.GITHUB_WORKFLOW_FILE || 'monitor.yml',
  );

  const branch = encodeURIComponent(
    env.GITHUB_BRANCH || 'main',
  );

  const response = await gh(
    env,
    `${repoPath(env)}/actions/workflows/${workflow}/runs?branch=${branch}&event=workflow_dispatch&per_page=100`,
  );

  if (!response.ok) {
    throw new Error(
      `GitHub run lookup failed:\n${await githubError(response)}`,
    );
  }

  const data = await response.json() as WorkflowRunsResponse;
  const runs = data.workflow_runs || [];

  return runs.find(run =>
    String(run.display_title || '').includes(jobId) ||
    String(run.name || '').includes(jobId),
  );
}

// Check job status.
async function jobStatus(
  env: Env,
  jobId: string,
): Promise<Response> {
  if (!safeJobId(jobId)) {
    return err('Invalid job ID.');
  }

  const configError = validEnv(env);

  if (configError) {
    return err(configError, 500);
  }

  try {
    const run = await findRun(env, jobId);

    if (!run) {
      return json({
        job_id: jobId,
        status: 'queued',
        artifact_ready: false,
        message: 'The workflow has not appeared in GitHub yet. Please wait and check again.',
      });
    }

    const status = run.status || 'queued';
    const conclusion = run.conclusion ?? null;

    let artifactReady = false;

    if (status === 'completed') {
      const response = await gh(
        env,
        `${repoPath(env)}/actions/runs/${run.id}/artifacts`,
      );

      if (response.ok) {
        const data = await response.json() as ArtifactsResponse;

        artifactReady = Boolean(
          data.artifacts?.some(artifact => !artifact.expired),
        );
      }
    }

    return json({
      job_id: jobId,
      status,
      conclusion,
      artifact_ready: artifactReady,
      html_url: run.html_url,
      run_id: run.id,
      run_number: run.run_number,
      message: status === 'completed'
        ? `Workflow finished: ${conclusion || 'unknown conclusion'}.`
        : `GitHub Actions is ${status}.`,
    });
  } catch (e) {
    return err(
      e instanceof Error ? e.message : 'Could not retrieve job status.',
      502,
    );
  }
}

// Download the output artifact.
async function jobResults(
  env: Env,
  jobId: string,
): Promise<Response> {
  if (!safeJobId(jobId)) {
    return err('Invalid job ID.');
  }

  const configError = validEnv(env);

  if (configError) {
    return err(configError, 500);
  }

  try {
    const run = await findRun(env, jobId);

    if (!run) {
      return err('The GitHub Actions run has not appeared yet.', 404);
    }

    if (run.status !== 'completed' || run.conclusion !== 'success') {
      return err('The monitoring workflow has not completed successfully yet.', 409);
    }

    const response = await gh(
      env,
      `${repoPath(env)}/actions/runs/${run.id}/artifacts`,
    );

    if (!response.ok) {
      return err(
        `Could not list workflow artifacts:\n${await githubError(response)}`,
        502,
      );
    }

    const data = await response.json() as ArtifactsResponse;

    const artifacts = (data.artifacts || []).filter(
      artifact => !artifact.expired,
    );

    if (!artifacts.length) {
      return err(
        'No downloadable artifact is available. Confirm that monitor.yml uploads its CSV output.',
        404,
      );
    }

    const preferred =
      artifacts.find(artifact => /result|output|csv/i.test(artifact.name)) ||
      artifacts[0];

    const download = await gh(
      env,
      `${repoPath(env)}/actions/artifacts/${preferred.id}/zip`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
        },
      },
    );

    if (!download.ok) {
      return err(
        `Could not download artifact:\n${await githubError(download)}`,
        502,
      );
    }

    return new Response(download.body, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${jobId}-results.zip"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return err(
      e instanceof Error ? e.message : 'Could not download results.',
      502,
    );
  }
}

// Diagnostic endpoint: verifies GitHub authentication and repository access.
// It never returns the token.
async function githubDiagnostics(env: Env): Promise<Response> {
  const configError = validEnv(env);

  if (configError) {
    return err(configError, 500);
  }

  try {
    const [rateResponse, repoResponse] = await Promise.all([
      gh(env, '/rate_limit'),
      gh(env, repoPath(env)),
    ]);

    const rateText = await rateResponse.text();
    const repoText = await repoResponse.text();

    let rateData: Record<string, unknown> = {};
    let repoData: Record<string, unknown> = {};

    try {
      rateData = JSON.parse(rateText);
    } catch {}

    try {
      repoData = JSON.parse(repoText);
    } catch {}

    const rateCore = rateData.resources &&
      typeof rateData.resources === 'object'
      ? (rateData.resources as Record<string, unknown>).core
      : undefined;

    return json({
      github_api: {
        status: rateResponse.status,
        success: rateResponse.ok,
        request_id: rateResponse.headers.get('x-github-request-id'),
        message: rateResponse.ok
          ? 'GitHub API authentication request succeeded.'
          : (rateData as GitHubError).message || rateText.slice(0, 500),
        rate_limit: rateCore || null,
      },
      repository: {
        status: repoResponse.status,
        success: repoResponse.ok,
        request_id: repoResponse.headers.get('x-github-request-id'),
        message: repoResponse.ok
          ? 'Repository access succeeded.'
          : (repoData as GitHubError).message || repoText.slice(0, 500),
      },
    });
  } catch (e) {
    return err(
      e instanceof Error ? e.message : 'GitHub diagnostic request failed.',
      502,
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Health check.
    if (url.pathname === '/api/health') {
      return json({
        ok: true,
        service: 'ml-check-api',
      });
    }

    // Temporary diagnostic endpoint.
    if (
      url.pathname === '/api/diagnostics/github' &&
      request.method === 'GET'
    ) {
      return githubDiagnostics(env);
    }

    // Create job.
    if (
      url.pathname === '/api/jobs' &&
      request.method === 'POST'
    ) {
      return createJob(request, env);
    }

    // Check status or download results.
    const match = url.pathname.match(
      /^\/api\/jobs\/([^/]+)(\/results)?$/,
    );

    if (match && request.method === 'GET') {
      let jobId: string;

      try {
        jobId = decodeURIComponent(match[1]);
      } catch {
        return err('Invalid job ID.');
      }

      return match[2]
        ? jobResults(env, jobId)
        : jobStatus(env, jobId);
    }

    if (url.pathname.startsWith('/api/')) {
      return err('API route not found.', 404);
    }

    // Serve React frontend.
    return env.ASSETS.fetch(request);
  },
};
