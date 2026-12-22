import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLibrary } from './library.mjs';
import { taskTools } from './orchestration/tools.mjs';
import { createOrchestration } from './orchestration/store.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-library-'));
  const agent = {
    id: 'writer',
    name: 'Writer',
    tools: ['model'],
    routeRole: 'research',
    model: 'model:x',
    permissions: ['receiveContext'],
    instructions: 'Base',
  };
  const calls = [];
  const settings = {
    choices: () => ({ 'model:x': { name: 'Example' } }),
    invoke: async (model, role, payload, validate, options) => {
      calls.push(payload);
      options.onUsage?.({ input: 14, output: null, cost: null });
      return { model: 'Example', value: 'Response' };
    },
  };
  const deps = {
    settings,
    projects: () => [
      { id: 'a', name: 'Alpha' },
      { id: 'b', name: 'Beta' },
    ],
    agents: () => [agent],
  };
  const open = () => createLibrary(join(dir, 'library.sqlite'), deps);
  let lib = open();
  t.after(() => {
    lib.close();
    rmSync(dir, { recursive: true });
  });
  return {
    agent,
    settings,
    calls,
    lib,
    reopen() {
      lib.close();
      lib = open();
    },
    run: (action, body = {}) => lib.action({ ...body, action }),
  };
}
const document = {
  kind: 'document',
  scope: 'a',
  name: 'Storage',
  content: 'Use SQLite transactions',
  category: 'Architecture decisions',
  source: 'docs/storage.md',
};
const prompt = {
  name: 'Plan',
  tags: 'plan,plan, code',
  content: 'Plan {{task_description}} for {{project_name}}',
};
test('registry persists, compares and restores without overwriting newer edits', async (t) => {
  const { run, reopen } = fixture(t);
  const first = await run('save', prompt);
  assert.deepEqual(first.tags, ['plan', 'code']);
  assert.deepEqual(first.variables, ['task_description', 'project_name']);
  const next = await run('save', { ...prompt, id: first.id, version: 1, content: 'changed' });
  await assert.rejects(run('save', { ...prompt, id: first.id, version: 1 }), /Version changed/);
  assert.ok((await run('compare', { id: first.id, from: 1, to: 2 })).some((x) => x.added));
  await run('restore', { id: first.id, version: next.version, restore: 1 });
  reopen();
  const [item] = (await run('overview')).prompts;
  assert.equal(item.version, 3);
  assert.equal(item.content, prompt.content);
  await run('delete', { id: item.id, version: 3 });
  assert.equal((await run('overview')).prompts.length, 0);
});
test('index updates, isolates project documents and warns on budget overflow', async (t) => {
  const { run } = fixture(t);
  const d = await run('save', document);
  const [hit] = await run('search', { scope: 'a', query: 'sqlite' });
  assert.equal(hit.permissions.project, 'a');
  assert.equal(hit.source, document.source);
  assert.match(hit.excerpt, /SQLite/);
  assert.deepEqual(await run('search', { scope: 'b', query: 'sqlite' }), []);
  const params = { documents: [d], budget: 2, scope: 'a' };
  assert.deepEqual((await run('preview', params)).omitted, ['Storage']);
  await assert.rejects(run('preview', { ...params, scope: 'b' }), /unavailable/);
  await assert.rejects(run('overview', { scope: 'deleted' }), /unavailable/);
  await run('save', { ...document, id: d.id, version: 1, content: 'Postgres' });
  assert.deepEqual(await run('search', { scope: 'a', query: 'sqlite' }), []);
  assert.equal((await run('preview', { ...params, budget: 1000 })).sources[0].version, 1);
});
test('model execution uses pinned instructions, citations and current context permissions', async (t) => {
  const { run, lib, agent, settings, calls } = fixture(t);
  const p = await run('save', prompt),
    d = await run('save', document);
  const assignment = {
    scope: 'a',
    id: agent.id,
    slots: { 'Task instructions': p },
    documents: [d],
    budget: 1000,
  };
  await run('assign', assignment);
  await run('save', { ...prompt, id: p.id, version: 1, content: 'new' });
  const task = { description: 'migration', input: lib.pin(agent, { project: 'a' }) };
  const result = await taskTools({ settings, library: lib }).model({ task, agent });
  assert.match(calls[0].system, /Plan migration for Alpha/);
  assert.equal(JSON.parse(calls[0].prompt).knowledge[0].content, d.content);
  assert.equal(result.references.documents[0].source, d.source);
  assert.equal(result.references.prompts[0].version, 1);
  agent.permissions = [];
  assert.throws(() => lib.prepare(agent, task, agent.model), /revoked/);
  await assert.rejects(run('assign', { ...assignment, version: 1 }), /receiveContext/);
});
test('test lab validates before invocation, stores actual usage and preserves unknowns', async (t) => {
  const { run, calls, reopen } = fixture(t);
  const p = await run('save', prompt);
  const params = {
    id: p.id,
    version: 1,
    scope: 'a',
    model: 'model:x',
    documents: [],
    budget: 1000,
    confirm: true,
    expected: 'Resp',
  };
  await assert.rejects(run('test', params), /task_description/);
  assert.equal(calls.length, 0);
  await run('test', { ...params, values: { task_description: 'storage' } });
  reopen();
  const [trial] = (await run('overview', { scope: 'a' })).trials;
  assert.deepEqual(trial.usage, { input: 14, output: null, cost: null });
  assert.equal(trial.contains, true);
  assert.ok(trial.ms >= 0);
  assert.equal((await run('overview', { scope: 'b' })).trials.length, 0);
});
test('project model handoff cannot escape into a global task', (t) => {
  const service = createOrchestration(':memory:', {
    models: () => ({ agent: {} }),
    runners: {},
    pin: (_, input) => input,
  });
  t.after(() => service.close());
  const agent = service.saveDefinition({
    name: 'Writer',
    tools: ['model'],
    permissions: ['sendContext', 'receiveContext'],
  });
  const entry = { agent: agent.id, tool: 'model', description: 'Analyze', expected: 'Summary' };
  assert.throws(
    () =>
      service.start({
        title: 'Cross project',
        confirmModel: true,
        tasks: [
          { ...entry, key: 'source', input: { project: 'a' } },
          { ...entry, key: 'target', dependsOn: ['source'], handoff: true },
        ],
      }),
    /same project/,
  );
});

import http from 'node:http';
import { PassThrough } from 'node:stream';
import { createSettings } from './settings/store.mjs';
test('configured routing resolves model_name and accounts for provider usage in orchestration and tests', async (t) => {
  const requests = [];
  t.mock.method(http, 'request', (_url, _options, receive) => ({
    on() {},
    end(body) {
      requests.push(JSON.parse(body));
      const res = new PassThrough();
      res.statusCode = 200;
      res.headers = { 'content-type': 'application/json' };
      receive(res);
      res.end(JSON.stringify({ message: { content: 'Done' }, prompt_eval_count: 12, eval_count: 3 }));
    },
  }));
  const settings = createSettings(':memory:');
  const provider = settings.providerSave(null, { name: 'Fixture', type: 'ollama' });
  const model = settings.modelSave(null, {
    name: 'Writer model',
    identifier: 'fixture',
    type: 'chat',
    provider,
    inputPrice: 1,
    outputPrice: 2,
  });
  settings.routeSave('planning', { primary: model });
  const library = createLibrary(':memory:', {
    settings,
    projects: () => [],
    agents: () => service.overview().agents,
  });
  const service = createOrchestration(':memory:', {
    models: settings.choices,
    pin: library.pin,
    runners: taskTools({ settings, library }),
  });
  t.after(() => {
    service.close();
    library.close();
    settings.close();
  });
  const a = service.saveDefinition({ name: 'Writer', tools: ['model'] });
  const p = await library.action({ action: 'save', name: 'Test', content: 'Use {{model_name}}' });
  await library.action({
    action: 'assign',
    id: a.id,
    slots: { 'System instructions': p },
    documents: [],
    budget: 1000,
  });
  const job = service.start({
    title: 'Try prompt',
    confirmModel: true,
    tasks: [{ agent: a.id, key: 'one', tool: 'model', description: 'Plan', expected: 'Text' }],
  });
  for (let i = 0; i < 100 && !service.detail(job.id).finished; i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const run = service.detail(job.id);
  assert.equal(run.status, 'COMPLETED', run.tasks[0].error);
  assert.match(requests[0].messages[0].content, /Use Writer model/);
  assert.equal(run.usage[0].input, 12);
  const result = await library.action({
    action: 'test',
    id: p.id,
    model: 'model:' + model,
    confirm: true,
    documents: [],
    budget: 2000,
  });
  assert.equal(result.usage.cost, 18 / 1e6);
  assert.equal(result.usage.output, 3);
  assert.equal(requests[1].messages[1].content, 'Use Writer model');
});

test('memory review gates pinned versions, assignments and restored entries across restarts', async t => {
  const {run, reopen, agent, lib} = fixture(t);
  const draft = await run('save', {...document, origin:'agent', category:'Agent execution summaries'});
  const request = {scope:'a', documents:[draft], budget:4096, id:agent.id, slots:{}};
  await assert.rejects(run('assign', request), /Unverified/);
  const approval = {...draft, kind:'document', review:'reviewed'};
  await assert.rejects(run('save', approval), /Confirm review/);
  const approved = await run('save', {...approval, confirm:true});
  await assert.rejects(run('preview', request), /Unverified/);
  await run('assign', {...request, documents:[approved]});
  const task = {input:{project:'a', assignment:1}};
  assert.equal(lib.prepare(agent, task, agent.model).sources[0].version, 2);
  await run('restore', {...document, id:draft.id, version:2, restore:2});
  assert.throws(() => lib.prepare(agent, task, agent.model), /Unverified/);
  reopen();
  await assert.rejects(run('preview', {...request, documents:[approved]}), /Unverified/);
  await assert.rejects(run('history', {...document, id:draft.id, scope:'b'}), /unavailable/);
  assert.equal((await run('history', {...document, id:draft.id})).length, 3);
});
