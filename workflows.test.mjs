import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkflows, validate } from './workflows/store.mjs';
import { targets, digest } from './workflows/deploy.mjs';
import { templates, templateFiles, registerTool } from './workflows/registry.mjs';
import { inspectRelease } from './engine.mjs';
import { createSourceControl } from './source-control/github.mjs';

const node = (id, type, from, params = {}) => ({
  id,
  label: id,
  type,
  inputs: from ? [{ id: from }] : [],
  ...params,
});
const trigger = node('start', 'Trigger', null, { value: 'hello' });
const graph = (...nodes) => ({ name: 'Trial', nodes: [trigger, ...nodes] });
const condition = node('branch', 'Condition', 'start', { value: 'ell' });
const transform = (id, from, when = 'success') =>
  node(id, 'Data Transformation', from, { ref: 'uppercase', inputs: [{ id: from, when }] });
function fixture(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-flow-'));
  const release = {
    id: 'release',
    status: 'completed',
    spec: { kind: 'landing' },
    files: templateFiles({ id: 'landing', title: 'Example', summary: 'Example project' }),
  };
  const published = [];
  const deps = {
    settings: { choices: () => ({ 'model:a': { name: 'A' } }), enforceApproval() {}, enforceWorkflow() {} },
    sourceControl: { status: () => ({ projects: [] }) },
    orchestration: { overview: () => ({ agents: [] }) },
    releases: () => [release],
    findRelease: (id) => (id === release.id ? release : null),
    checkRelease: ({ workflow }) => inspectRelease(release, workflow),
    adapters: [
      {
        id: 'local',
        name: 'Test target',
        send: async (html) => {
          published.push(html);
          return 'Verified';
        },
      },
    ],
    ...overrides,
  };
  const open = () => createWorkflows(join(dir, 'flows.sqlite'), deps);
  let store = open();
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const action = (action, args = {}) => store.action({ action, ...args });
  async function start(g, consent) {
    const { id, version } = await action('save', { graph: g });
    return action('start', { id, version, consent });
  }
  async function wait(id, status) {
    let r;
    for (let i = 0; i < 350; i++) {
      r = await action('detail', { id });
      if (r.status === status) return r;
      await delay(6);
    }
    assert.fail('Expected ' + status + ', got ' + JSON.stringify(r));
  }
  return {
    action,
    start,
    wait,
    published,
    release,
    deps,
    reopen() {
      store.close();
      store = open();
    },
  };
}
test('rejects cycles, invalid conditional branches, disconnected nodes and excessive retries', () => {
  assert.throws(() => validate(graph(transform('a', 'b'), transform('b', 'a'))), /Cycles/);
  assert.throws(() => validate(graph(transform('a', 'start', 'yes'))), /Invalid branch/);
  assert.throws(() => validate(graph(node('a', 'Condition', null))), /trigger/);
  assert.throws(() => validate(graph({ ...condition, retries: 3 })), /Retries/);
});
test('graphs persist, duplicate and execute conditional joins', async (t) => {
  const { start, wait, reopen, action } = fixture(t);
  const g = graph(condition, transform('a', 'branch', 'yes'), transform('b', 'branch', 'no'), {
    ...transform('c', 'a'),
    inputs: [{ id: 'a' }, { id: 'b' }],
  });
  const run = await start(g);
  const final = await wait(run.id, 'completed');
  assert.equal(final.nodes[3].status, 'skipped');
  assert.equal(final.nodes[4].output, 'HELLO');
  reopen();
  await action('save', { graph: { ...g, name: 'Copy' } });
  assert.equal((await action('overview')).graphs.length, 2);
  assert.equal((await action('detail', { id: run.id })).status, 'completed');
});
test('parallel model requests are bounded and persist retries, failures and measured usage', async (t) => {
  const { start, wait, deps } = fixture(t);
  let active = 0,
    peak = 0;
  deps.settings.invoke = async (_, role, payload, validate, { onUsage }) => {
    peak = Math.max(peak, ++active);
    await delay(15);
    active--;
    onUsage({ model: 'Model', input: 12, output: 4, cost: null });
    if (payload.system === 'bad') throw Error('Provider failed');
    return { value: 'OK' };
  };
  const g = graph(
    ...Array.from({ length: 6 }, (_, i) =>
      node('m' + i, 'Model Invocation', 'start', { value: i ? 'ok' : 'bad', ref: 'model:a', retries: 1 }),
    ),
    transform('catch', 'm0', 'failure'),
  );
  await assert.rejects(start(g), /Authorize/);
  const r = await wait((await start(g, true)).id, 'failed');
  assert.equal(peak, 4);
  assert.equal(r.nodes[1].attempts, 2);
  assert.equal(r.nodes[1].usage.length, 2);
  assert.equal(r.nodes.at(-1).output, 'PROVIDER FAILED');
});
test('approval blocks descendants, cannot be forged from graph fields and supports cancellation', async (t) => {
  const { start, wait, action } = fixture(t);
  const g = graph(node('check', 'Approval', 'start', { approved: true }), transform('next', 'check'));
  const r = await wait((await start(g)).id, 'waiting');
  assert.equal(r.nodes[2].status, 'queued');
  await assert.rejects(action('decide', { id: r.id, node: 'check', approve: true }), /approval/);
  await action('cancel', { id: r.id });
  assert.equal((await action('detail', { id: r.id })).nodes[2].status, 'cancelled');
});
test('real release gates block publication until exact approval and prevent replay', async (t) => {
  const { action, wait, published } = fixture(t);
  const r = await wait((await action('deploy', { release: 'release', target: 'local' })).id, 'waiting');
  assert.equal(published.length, 0);
  const { challenge, sha, destination } = r.nodes[1];
  const approval = { id: r.id, node: 'publish', approve: true, challenge, sha, destination };
  await assert.rejects(action('decide', { ...approval, sha: 'changed' }), /artifact/);
  await action('decide', approval);
  await assert.rejects(action('decide', approval), /approval/);
  await wait(r.id, 'completed');
  assert.equal(published.length, 1);
  assert.equal(digest(published[0]), sha);
});
test('changed artifact and potential secrets block deployment', async (t) => {
  const { action, wait, release, published } = fixture(t);
  const deploy = () => action('deploy', { release: 'release', target: 'local' });
  const r = await wait((await deploy()).id, 'waiting');
  const { challenge, sha, destination } = r.nodes[1];
  release.files['style.css'] += ' body{}';
  await action('decide', { id: r.id, node: 'publish', approve: true, challenge, sha, destination });
  await wait(r.id, 'failed');
  release.files['style.css'] += ' sk-' + 'a'.repeat(28);
  const failure = await wait((await deploy()).id, 'failed');
  assert.match(failure.nodes[1].error, /credentials/);
  assert.equal(published.length, 0);
});
test('extensions require explicit grants, cannot load code and enforce disable at execution', async (t) => {
  const { action, start, wait } = fixture(t);
  const change = (operation, params) => action('extension', { operation, id: 'outline', ...params });
  assert.throws(() => registerTool(new Map(), { api: 1, id: 'invalid' }, () => {}), /manifest/);
  await assert.rejects(change('install'), /permissions/);
  await assert.rejects(change('install', { id: 'https://example.com/' }), /Unknown/);
  await change('install', { permissions: ['input.read', 'usage.write'] });
  const g = graph(node('tool', 'Tool Execution', 'start', { ref: 'outline' }));
  await assert.rejects(start(g), /disabled/);
  await change('enable');
  await change('configure', { config: '+' });
  const run = await wait((await start(g)).id, 'completed');
  assert.equal(run.nodes[1].output, '+ hello');
  assert.equal((await action('overview')).extensions[0].state.uses, 1);
  await change('disable');
  await assert.rejects(start(g), /disabled/);
  await change('remove');
});
test('template registry creates an editable working project from escaped variables', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-template-'));
  const sourceControl = await createSourceControl({ dir, buildFiles: () => null, settings: {} });
  t.after(() => {
    sourceControl.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { action } = fixture(t, { sourceControl });
  for (const template of templates) {
    const project = await action('template', {
      id: template.id,
      title: 'Sample <name>',
      summary: 'Description',
    });
    const html = await sourceControl.readFile(project.id, 'index.html');
    assert.match(html, /Sample &lt;name&gt;/);
    assert.deepEqual((await sourceControl.listFiles(project.id)).sort(), [...template.files].sort());
  }
});
test('model timeouts abort the request and persist an error', async (t) => {
  const { start, wait, deps } = fixture(t);
  deps.settings.invoke = async (_, role, { signal }) => delay(3000, {}, { signal });
  const g = graph(node('m', 'Model Invocation', 'start', { ref: 'model:a', value: 'Go', timeout: 1 }));
  const r = await wait((await start(g, true)).id, 'failed');
  assert.match(r.nodes[1].error, /timed out/);
});
test('deployment adapters use configured services, require status verification and hide credentials', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, params) => {
    calls.push([String(url), params]);
    if (params.method === 'PUT') return new Response('');
    if (String(url).includes('example.com') || String(url).includes('blob.core'))
      return new Response('hello');
    return Response.json(
      params.method === 'POST'
        ? { id: 'receipt', workflow_run_id: 23 }
        : { readyState: 'READY', state: 'ready', status: 'completed', conclusion: 'success' },
    );
  });
  assert.deepEqual(await targets({}), []);
  const adapters = await targets({
    STUDIO_NETLIFY_SITE: 'site',
    STUDIO_NETLIFY_TOKEN: 'secret',
    STUDIO_VERCEL_PROJECT: 'app',
    STUDIO_VERCEL_TOKEN: 'secret',
    STUDIO_ACTIONS_REPO: 'user/repo',
    STUDIO_ACTIONS_WORKFLOW: 'deploy.yml',
    STUDIO_ACTIONS_REF: 'main',
    STUDIO_ACTIONS_TOKEN: 'secret',
    STUDIO_CUSTOM_DEPLOY_URL: 'https://example.com/index.html',
    STUDIO_CUSTOM_DEPLOY_TOKEN: 'secret',
    STUDIO_AZURE_BLOB_SAS_URL: 'https://demo.blob.core.windows.net/$web/index.html?sig=secret',
  });
  assert.equal(adapters.length, 5);
  assert.doesNotMatch(JSON.stringify(adapters), /secret/);
  for (const adapter of adapters)
    assert.match(await adapter.send('hello', new AbortController().signal, () => {}), /^Verified/);
  assert.equal(calls.length, 10);
  assert.ok(calls.every(([, p]) => p.redirect === 'error'));
});
test('agent nodes enforce handoff permissions and run enabled extension preprocessing', async (t) => {
  const agent = {
    name: 'Analyst',
    id: 'analyst',
    instructions: 'Analyze',
    enabled: true,
    routeRole: 'research',
    model: 'model:a',
    permissions: ['receiveContext'],
    tools: ['model'],
    maxIterations: 1,
    timeout: 10,
    maxOutputTokens: 50,
  };
  const { action, start, wait, deps } = fixture(t, {
    orchestration: { overview: () => ({ agents: [agent] }) },
    library: { pin: () => ({ assignment: 1 }), prepare: () => ({ instructions: 'Assigned context' }) },
  });
  const id = 'outline';
  await action('extension', { operation: 'install', permissions: ['input.read', 'usage.write'], id });
  await action('extension', { operation: 'enable', id });
  const g = graph(
    node('a', 'AI Agent', 'start', { ref: agent.id, tool: id, value: 'Analyze' }),
    transform('end', 'a'),
  );
  await assert.rejects(start(g, true), /sendContext/);
  agent.permissions.push('sendContext');
  deps.settings.invoke = async (model, role, payload) => {
    assert.match(payload.system, /Assigned context/);
    assert.equal(JSON.parse(payload.prompt).handoffs[0].context, '• hello');
    return { value: 'response', model: 'A' };
  };
  const r = await wait((await start(g, true)).id, 'completed');
  assert.equal(r.nodes.at(-1).output, 'RESPONSE');
});
test('failed parallel prerequisite prevents an unintended successful join', async (t) => {
  const { start, wait } = fixture(t);
  const g = graph(transform('ok', 'start'), node('bad', 'Data Transformation', 'start', { ref: 'json' }), {
    ...transform('join', 'ok'),
    inputs: [{ id: 'ok' }, { id: 'bad' }],
  });
  const r = await wait((await start(g)).id, 'failed');
  assert.equal(r.nodes.at(-1).status, 'skipped');
});
test('rejects stale graph execution and cancels approval on restart', async (t) => {
  const { action, start, wait, reopen } = fixture(t);
  const r = await wait((await start(graph(node('gate', 'Approval', 'start')))).id, 'waiting');
  await assert.rejects(action('start', { id: r.workflow, version: 0 }), /changed/);
  reopen();
  assert.equal((await action('detail', { id: r.id })).status, 'interrupted');
});

test('editor selection updates the inspector and saves edits to the selected node', async (t) => {
  const { mountWorkflows } = await import('./public/workflows.js');
  const { action } = fixture(t);
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
    }
    append(...children) {
      this.children.push(...children);
    }
    replaceChildren(...children) {
      this.children = children;
    }
    setAttribute(key, value) {
      this[key] = value;
    }
    add(child) {
      this.append(child);
    }
    querySelector() {
      return null;
    }
    scrollIntoView() {}
    descendants() {
      return [this, ...this.children.flatMap((c) => c.descendants())];
    }
  }
  const root = new Element('main');
  const nodes = (tag) => root.descendants().filter((e) => e.tag === tag);
  const button = (label) => nodes('button').find((b) => b.textContent === label);
  const previous = { document: globalThis.document, Option: globalThis.Option };
  t.after(() => Object.assign(globalThis, previous));
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
  };
  globalThis.Option = class extends Element {
    constructor(title, id) {
      super('option');
      this.textContent = title;
      this.value = id;
    }
  };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    return Response.json(await action(body.action, body));
  });
  const ui = mountWorkflows(root);
  await ui.open();
  assert.equal(nodes('svg')[0].class, 'flow-map');
  assert.ok(nodes('svg')[0].width > 200);
  nodes('g')[1].onclick();
  assert.equal(nodes('h3')[0].textContent, 'Data Transformation');
  const editor = nodes('input')[1];
  editor.value = 'Uppercase';
  editor.oninput();
  await button('Save').onclick();
  const saved = (await action('overview')).graphs[0];
  assert.equal(saved.nodes[1].label, 'Uppercase');
  assert.equal(saved.nodes[0].label, 'Trigger');
  nodes('g')[0].onclick();
  await button('Add after selected').onclick();
  assert.equal(nodes('h3')[0].textContent, 'Condition');
  assert.equal(nodes('g').length, 3);
  await button('Delete node').onclick();
  assert.equal(nodes('g').length, 2);
  ui.close();
});
