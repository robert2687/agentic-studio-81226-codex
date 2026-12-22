import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import http from 'node:http';
import assert from 'node:assert/strict';
const dir = await mkdtemp(join(tmpdir(), 'studio-command-'));
const password = randomUUID(),
  calls = [];
const model = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  calls.push(JSON.parse(raw));
  res.end(JSON.stringify({ message: { content: '{"result":"ok"}' }, prompt_eval_count: 19, eval_count: 5 }));
});
let server,
  base,
  cookie = '';
async function stop() {
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
async function start() {
  server = spawn(process.execPath, ['server.mjs'], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: '0',
      STUDIO_DATA_DIR: dir,
      STUDIO_SETTINGS_PASSWORD: password,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [chunk] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(20000) });
  base = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
}
async function api(path, body, expected, headers = {}) {
  const r = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const value = await r.json();
  assert.equal(
    expected ? r.status === expected : r.ok,
    true,
    path + ' ' + r.status + ' ' + (value.error ?? ''),
  );
  if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  return value;
}
async function wait(path, status) {
  for (let i = 0; i < 100; i++) {
    const r = await api(path);
    if (r.status === status) return r;
    await delay(100);
  }
  throw Error('Timed out waiting for ' + path);
}
try {
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  await start();
  const overview = { action: 'overview' };
  await api('library', overview, 401);
  await api('command', overview, 401);
  await api('settings/session', { password: 'incorrect' }, 401);
  await api('settings/session', { password });
  await api('command', overview, 403, { origin: 'https://example.com' });
  await api('command', { ...overview, project: randomUUID() }, 404);
  const run = await api('runs', {
    brief: 'Build a calculator with arithmetic input controls',
    route: 'local',
    mode: 'fast',
  });
  await wait('runs/' + run.id, 'completed');
  const { id: project } = await api('github/projects', { name: 'Fixture', run: run.id });
  const memory = await api('library', {
    action:'save', scope:project, kind:'document', name:'Calculator requirements',
    content:'Arithmetic controls', category:'Project requirements', source:'brief', origin:'agent'
  });
  await api('library', {action:'preview', scope:project, documents:[memory], budget:4096}, 400);
  const other = await api('workflows', {
    action: 'template',
    id: 'tracker',
    title: 'Other',
    summary: 'Other project',
  });
  const command = (action, params = {}) => api('command', { action, project, ...params });
  await command('scan');
  await command('health');
  await api('command', { action: 'npm', project }, 400);
  const testPath = 'quality/projects/' + project + '/run';
  await api(testPath, { mode: 'release' }, 400);
  const qa = await api(testPath, { mode: 'release', confirm: true });
  await wait('quality/runs/' + qa.id, 'PASSED');
  await api('quality/diagnostics', { source: 'frontend', project, message: 'api_key=SECRET_CANARY' });
  const address = model.address();
  assert.ok(address && typeof address !== 'string');
  const provider = await api('settings/providers', {
    name: 'Fixture',
    type: 'ollama',
    base: 'http://127.0.0.1:' + address.port,
  });
  const models = [];
  for (const name of ['First', 'Second']) {
    const m = await api('settings/models', {
      name,
      provider: provider.id,
      identifier: name,
      type: 'chat',
      inputPrice: 1,
      outputPrice: 2,
    });
    models.push('model:' + m.id);
  }
  const prompt = await api('library', {
    action: 'save',
    name: 'Lab',
    content: 'Reply in JSON, {{model_name}}',
  });
  for (const selection of models) {
    const trial = await api('library', {
      action: 'test',
      scope: project,
      id: prompt.id,
      version: 1,
      model: selection,
      comparison: 'shared',
      confirm: true,
      criterion: 'json',
      documents: [],
      budget: 1000,
    });
    assert.equal(trial.passed, true);
  }
  assert.deepEqual(calls[0].messages, calls[1].messages);
  const agent = await api('orchestration/agents', { name: 'Planner', tools: ['model'], model: models[0] });
  await api('library', {
    action: 'assign',
    scope: project,
    id: agent.id,
    slots: { 'Task instructions': prompt },
    documents: [],
    budget: 1000,
  });
  const job = await api('orchestration/runs', {
    title: 'Agent',
    confirmModel: true,
    tasks: [
      { agent: agent.id, key: 'a', tool: 'model', input: { project }, description: 'Plan', expected: 'JSON' },
    ],
  });
  await wait('orchestration/runs/' + job.id, 'COMPLETED');
  const dashboard = await command('overview');
  const audit = dashboard.security.audit.filter((entry) => entry.scope === 'command');
  assert.equal(
    audit.filter((entry) => entry.action === 'POST /api/command scan' && entry.status === 200).length,
    1,
  );
  assert.equal(audit.filter((entry) => entry.status === 200).length, 2);
  assert.ok(audit.some((entry) => entry.status === 401));
  assert.ok(audit.some((entry) => entry.action === 'POST /api/command npm' && entry.status === 400));
  assert.equal(dashboard.checks.health.build, 'Passed');
  assert.equal(dashboard.checks.health.tests, 'Passed');
  assert.equal(dashboard.tests[0].status, 'PASSED');
  assert.ok(dashboard.checks.scan.checked > 0);
  assert.equal(dashboard.usage.requests, 3);
  assert.equal(dashboard.usage.input, 57);
  assert.equal(dashboard.usage.output, 15);
  assert.ok(Math.abs(dashboard.usage.cost - 87 / 1e6) < 1e-10);
  assert.equal((await command('overview', { actor: 'Planner' })).usage.requests, 1);
  assert.ok(dashboard.events.some((e) => e.source === 'Agent' && e.ms != null));
  assert.ok(dashboard.events.some((e) => e.source === 'API' && e.trace && e.ms >= 0));
  assert.doesNotMatch(JSON.stringify(dashboard), /SECRET_CANARY/);
  const second = await command('overview', { project: other.id });
  assert.equal(second.usage.requests, 0);
  assert.equal(second.checks.scan, undefined);
  await stop();
  await start();
  await api('command', overview, 401);
  await api('settings/session', { password });
  const persisted = await api('library', { ...overview, scope:project });
  assert.equal(persisted.documents[0].id, memory.id);
  assert.equal(persisted.documents[0].review, 'unverified');
  const after = await command('overview');
  assert.equal(after.checks.scan.at, dashboard.checks.scan.at);
  assert.equal(after.usage.requests, 3);
  console.log(
    'Command HTTP checks passed: authentication, scope, generation, release QA, lab, agent, traces, costs and restart.',
  );
} finally {
  await stop();
  model.close();
  await rm(dir, { recursive: true, force: true });
}
