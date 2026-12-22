import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSettings } from './settings/store.mjs';
import { summarize, scanSnapshot, auditPackages } from './platform/command.mjs';
import { createLibrary } from './library.mjs';
import { createWorkflows } from './workflows/store.mjs';
import { setTimeout as delay } from 'node:timers/promises';

test('settings v2 migration preserves historical billing and keeps attribution nullable', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'settings.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE usage(time TEXT,provider TEXT,model TEXT,agent TEXT,ok INTEGER,input INTEGER,output INTEGER,cost REAL,latency INTEGER);
 CREATE TABLE configuration(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));
 CREATE TABLE credentials(id TEXT PRIMARY KEY, encrypted TEXT NOT NULL);
 CREATE TABLE settings_audit(time TEXT,scope TEXT,action TEXT,status INTEGER);
 PRAGMA user_version=2;`);
  db.prepare('INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,?)').run(
    new Date().toISOString(),
    'provider',
    'existing',
    'coding',
    1,
    21,
    null,
    0.9,
    18,
  );
  const oldWriter = db.prepare('INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,?)');
  const settings = createSettings(file);
  oldWriter.run(
    new Date(Date.now() - 86400000).toISOString(),
    'provider',
    'legacy',
    'testing',
    1,
    null,
    null,
    null,
    1,
  );
  db.close();
  settings.profileSave({ budget: { daily: 1, threshold: 80 } });
  assert.equal(settings.usage(new URLSearchParams()).alerts[0].spent, 0.9);
  const [row] = settings.ledger('');
  assert.equal(row.project, null);
  assert.equal(row.input, 21);
  assert.equal(row.output, null);
  settings.recordLegacy('ollama', 'local', 'release', { eval_count: 0 }, 30);
  settings.close();
  const reopened = createSettings(file);
  assert.equal(reopened.diagnostics().schema, 3);
  const rows = reopened.ledger('');
  assert.equal(rows.length, 3);
  assert.equal(rows.find((r) => r.model === 'legacy').actor, null);
  assert.equal(rows.find((r) => r.release === 'release').output, 0);
  assert.equal(summarize(rows).reported, 0);
  assert.equal(summarize([row]).output, null);
  assert.equal(summarize([]).cost, null);
  reopened.close();
});
test('local source audit detects credentials and insecure patterns without echoing content', () => {
  const token = 'ghp_' + 'a'.repeat(38);
  const findings = scanSnapshot({
    files: new Map([
      ['index.js', Buffer.from('const value="' + token + '"; eval(value);')],
      ['package.json', Buffer.from('{"dependencies":{"test":"latest"}}')],
    ]),
    skipped: [],
  });
  assert.ok(findings.findings.some((f) => f.rule === 'GitHub token'));
  assert.equal(findings.total, 4);
  assert.ok(!JSON.stringify(findings).includes(token));
});
test('npm advisory request excludes private packages, local files and arbitrary metadata', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, params) => {
    assert.equal(url, 'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk');
    assert.deepEqual(JSON.parse(params.body), { foo: ['1.0.0'] });
    return Response.json({ foo: [{ id: 2, severity: 'low' }] });
  });
  const entry = { version: '1.0.0', resolved: 'https://registry.npmjs.org/foo/-/foo-1.0.0.tgz' };
  const result = await auditPackages(
    JSON.stringify({
      packages: {
        'node_modules/foo': entry,
        'node_modules/private': { ...entry, private: true },
        'node_modules/other': { ...entry, resolved: 'file:secret' },
      },
    }),
  );
  assert.equal(result.total, 1);
});
test('comparison validates exact, excluded, and JSON criteria and retains unknown usage', async (t) => {
  const lib = createLibrary(':memory:', {
    agents: () => [],
    projects: () => [],
    settings: { choices: () => ({ 'model:a': { name: 'a' } }), invoke: async () => ({ value: 'text' }) },
  });
  t.after(() => lib.close());
  const p = await lib.action({ action: 'save', name: 'Lab', content: 'Prompt' });
  const call = (criterion) =>
    lib.action({
      action: 'test',
      id: p.id,
      model: 'model:a',
      documents: [],
      budget: 10,
      criterion,
      expected: 'text',
      confirm: true,
    });
  assert.equal((await call('equals')).passed, true);
  assert.equal((await call('excludes')).passed, false);
  const json = await call('json');
  assert.equal(json.passed, false);
  assert.equal(json.usage, undefined);
  await assert.rejects(call('unsupported'), /criterion/);
});
test('deployment snapshots match only the linked release and record rejection', async (t) => {
  const store = createWorkflows(':memory:', {
    adapters: [{ id: 'docker', name: 'Local' }],
    findRelease: () => ({ status: 'completed', files: { 'index.html': '<h1>Test</h1>' } }),
    checkRelease: async () => {},
  });
  t.after(() => store.close());
  const run = await store.action({ action: 'deploy', release: 'fixture', target: 'docker' });
  await delay(20);
  const [item] = store.activity('project', 'fixture');
  assert.equal(item.deployments[0].status, 'waiting');
  assert.equal(store.activity('unrelated', 'different').length, 0);
  const detail = await store.action({ action: 'detail', id: run.id });
  await store.action({
    action: 'decide',
    id: run.id,
    node: 'publish',
    approve: false,
    challenge: detail.nodes[1].challenge,
  });
  assert.equal(store.activity('project', 'fixture')[0].status, 'cancelled');
});

import { EventEmitter } from 'node:events';
import { auditMutations } from './platform/audit.mjs';

test('successful polling does not evict security events and arbitrary actions stay private', () => {
  const events = [];
  function record(pathname, action, status) {
    const response = new EventEmitter();
    response.statusCode = status;
    auditMutations(
      { method: 'POST' },
      response,
      { requestId: 'test', pathname, append: (e) => events.push(e) },
      () => action,
    );
    response.emit('finish');
  }
  record('/api/workflows', 'detail', 200);
  record('/api/library', 'search', 200);
  record('/api/command', 'overview', 200);
  assert.equal(events.length, 0);
  record('/api/workflows', 'decide', 200);
  record('/api/command', 'overview', 401);
  record('/api/library', 'SECRET_CANARY', 400);
  assert.deepEqual(
    events.map((e) => e.route),
    ['/api/workflows decide', '/api/command overview', '/api/library'],
  );
  assert.doesNotMatch(JSON.stringify(events), /SECRET_CANARY/);
});
