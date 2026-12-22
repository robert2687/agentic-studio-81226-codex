import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { hasUnsafeMarkup, zipFiles } from '../engine.mjs';
import { renderPreview } from '../prototype.mjs';
import { scanPatch } from '../source-control/publish.mjs';

export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export async function artifact(run, check, stage) {
  if (run?.status !== 'completed' || !run.files || run.buildType === 'full-stack')
    throw Error('Choose a completed static release.');
  for (const workflow of ['build', 'tests', 'review']) {
    stage(workflow === 'review' ? 'Security validation' : workflow === 'build' ? 'Build' : 'Test');
    await check({ workflow, run: run.id });
  }
  const files = Object.fromEntries(
    ['index.html', 'style.css', 'app.js'].filter((k) => run.files[k]).map((k) => [k, run.files[k]]),
  );
  for (const [name, value] of Object.entries(files)) {
    if (scanPatch('+++ b/' + name + '\n@@\n+' + value.replaceAll('\n', '\n+')).length)
      throw Error('Potential credentials in ' + name);
  }
  if (
    hasUnsafeMarkup(files['index.html']) ||
    /<\/script/i.test(files['app.js'] ?? '') ||
    /<\/style/i.test(files['style.css'])
  )
    throw Error('Unsafe release markup.');
  stage('Preview');
  const html = renderPreview(files);
  if (Buffer.byteLength(html) > 40000 || !html.includes('<h1>')) throw Error('Invalid static artifact.');
  return { html, sha: digest(html) };
}

const command = promisify(execFile);
async function docker(args, signal) {
  try {
    return (
      await command('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
        signal,
        timeout: 12000,
        maxBuffer: 16000,
        env: { PATH: process.env.PATH, HOME: process.env.HOME },
      })
    ).stdout.trim();
  } catch {
    throw Error('Local Docker operation failed. Check the daemon and local nginx:alpine image.');
  }
}
async function localDocker(html, signal, stage) {
  const name = 'studio-' + randomUUID(),
    dir = await mkdtemp(join(tmpdir(), 'studio-deploy-'));
  try {
    await writeFile(join(dir, 'index.html'), html, { mode: 0o644 });
    await docker(
      [
        'create',
        '--pull=never',
        '--name',
        name,
        '--memory=96m',
        '--pids-limit=64',
        '--cpus=0.5',
        '--security-opt=no-new-privileges',
        '-p',
        '127.0.0.1::80',
        'nginx:alpine',
      ],
      signal,
    );
    await docker(['cp', join(dir, 'index.html'), name + ':/usr/share/nginx/html/index.html'], signal);
    await docker(['start', name], signal);
    stage('Verify ' + name);
    const address = await docker(['port', name, '80/tcp'], signal);
    if (!/^127\.0\.0\.1:\d+$/.test(address)) throw Error('Invalid Docker port.');
    for (let i = 0; i < 10; i++) {
      await delay(350, null, { signal });
      const res = await fetch('http://' + address, { signal, redirect: 'error' }).catch(() => null);
      if (res?.ok && (await res.text()) === html)
        return 'Verified http://' + address + ' · container ' + name;
    }
    throw Error('Container did not serve the approved artifact.');
  } catch (e) {
    await docker(['rm', '-f', name]).catch(() => {});
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Only the server operator can configure destinations. Never accept URLs or credentials from graphs.
export async function targets(env = process.env) {
  const out = [];
  const add = (id, name, send) => out.push({ id, name, send });
  const e = (key) => env['STUDIO_' + key];
  const slug = (x) => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(x);
  if (e('DOCKER_DEPLOY') === '1' && (await stat('/var/run/docker.sock').catch(() => null))?.isSocket()) {
    try {
      await docker(['image', 'inspect', '--format', '{{.Id}}', 'nginx:alpine']);
      add('docker', 'Docker · local nginx:alpine', localDocker);
    } catch {}
  }
  const site = e('NETLIFY_SITE'),
    vercel = e('VERCEL_PROJECT'),
    repo = e('ACTIONS_REPO'),
    flow = e('ACTIONS_WORKFLOW'),
    ref = e('ACTIONS_REF');
  if (slug(site) && e('NETLIFY_TOKEN'))
    add('netlify', 'Netlify production · ' + site, async (html, signal, stage) => {
      const api = requester('https://api.netlify.com/api/v1', e('NETLIFY_TOKEN'), signal);
      const result = await api('/sites/' + site + '/deploys', zipFiles({ 'index.html': html }));
      return poll(stage, signal, api, '/deploys/' + identifier(result.id), (v) => v.state);
    });
  if (slug(vercel) && e('VERCEL_TOKEN'))
    add('vercel', 'Vercel production · ' + vercel, async (html, signal, stage) => {
      const api = requester('https://api.vercel.com', e('VERCEL_TOKEN'), signal);
      const result = await api('/v13/deployments', {
        name: vercel,
        target: 'production',
        files: [{ file: 'index.html', data: Buffer.from(html).toString('base64'), encoding: 'base64' }],
        projectSettings: { framework: null },
      });
      return poll(stage, signal, api, '/v13/deployments/' + identifier(result.id), (v) => v.readyState);
    });
  if (
    /^[\w-]+\/[\w.-]+$/.test(repo ?? '') &&
    /^[\w.-]+\.ya?ml$/.test(flow ?? '') &&
    ref &&
    e('ACTIONS_TOKEN')
  ) {
    add('actions', 'GitHub Actions · ' + repo + ' / ' + flow + ' @ ' + ref, async (html, signal, stage) => {
      const api = requester('https://api.github.com/repos/' + repo + '/actions', e('ACTIONS_TOKEN'), signal, {
        'X-GitHub-Api-Version': '2026-03-10',
      });
      const result = await api('/workflows/' + flow + '/dispatches', {
        ref,
        inputs: { html_base64: Buffer.from(html).toString('base64'), sha256: digest(html) },
      });
      return poll(stage, signal, api, '/runs/' + identifier(result.workflow_run_id), (v) =>
        v.status === 'completed' ? (v.conclusion === 'success' ? 'ready' : 'error') : v.status,
      );
    });
  }
  for (const azure of [true, false]) {
    const raw = e(azure ? 'AZURE_BLOB_SAS_URL' : 'CUSTOM_DEPLOY_URL');
    if (!raw) continue;
    let url;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) continue;
    if (
      azure &&
      (!/^[a-z0-9]+\.blob\.core\.windows\.net$/.test(url.hostname) ||
        !url.pathname.startsWith('/$web/') ||
        !url.searchParams.has('sig'))
    )
      continue;
    if (!azure && (url.search || !e('CUSTOM_DEPLOY_TOKEN'))) continue;
    add(
      azure ? 'azure' : 'custom',
      (azure ? 'Azure Blob' : 'Custom HTTPS') + ' · ' + url.origin + url.pathname,
      async (html, signal, stage) => {
        const headers = azure
          ? { 'x-ms-version': '2023-11-03' }
          : { Authorization: 'Bearer ' + e('CUSTOM_DEPLOY_TOKEN') };
        await request(url, {
          method: 'PUT',
          body: html,
          headers: {
            ...headers,
            'Content-Type': 'text/html; charset=utf-8',
            ...(azure ? { 'x-ms-blob-type': 'BlockBlob' } : {}),
          },
          signal,
        });
        stage('Verify content');
        const result = await request(url, { headers, signal });
        if (result !== html) throw Error('Remote content differs from approved HTML.');
        return 'Verified SHA-256 ' + digest(html);
      },
    );
  }
  return out;
}
function identifier(id) {
  if (!id || !/^[-\w]+$/.test(String(id))) throw Error('Deployment did not return a valid identifier.');
  return String(id);
}
async function request(url, options) {
  let res;
  try {
    res = await fetch(url, { ...options, redirect: 'error' });
  } catch {
    throw Error('Deployment connection failed. Check remote status before retrying.');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw Error('Deployment service returned HTTP ' + res.status);
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of res.body ?? []) {
    if ((bytes += chunk.length) > 2000000) throw Error('Deployment response too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}
function requester(base, token, signal, headers = {}) {
  return async (path, body) => {
    const zip = Buffer.isBuffer(body);
    const raw = await request(base + path, {
      signal,
      headers: {
        ...headers,
        Authorization: 'Bearer ' + token,
        'Content-Type': zip ? 'application/zip' : 'application/json',
      },
      method: body ? 'POST' : 'GET',
      body: zip ? body : JSON.stringify(body),
    });
    try {
      return JSON.parse(raw);
    } catch {
      throw Error('Missing deployment receipt. Check provider status.');
    }
  };
}
async function poll(stage, signal, api, path, state) {
  stage('Verify ' + path);
  for (let i = 0; i < 55; i++) {
    const result = await api(path);
    const status = String(state(result)).toLowerCase();
    if (status === 'ready') return 'Verified ' + path + ' · ready';
    if (['error', 'failed', 'canceled', 'cancelled'].includes(status))
      throw Error('Deployment failed at ' + path);
    await delay(2000, null, { signal });
  }
  throw Error('Verification pending. Check provider ' + path);
}
