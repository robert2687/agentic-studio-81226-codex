import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { migrate } from '../platform/sqlite.mjs';
import { integer, text } from '../orchestration/contracts.mjs';
import { sharedText, taskTools } from '../orchestration/tools.mjs';
import { artifact } from './deploy.mjs';
import { extensions, templates, templateFiles } from './registry.mjs';

export const types = [
  'Trigger',
  'AI Agent',
  'Model Invocation',
  'Tool Execution',
  'Condition',
  'Data Transformation',
  'Approval',
  'Testing',
  'GitHub Operation',
  'Deployment',
];
const terminal = ['completed', 'failed', 'skipped', 'cancelled'];
const uid = (value) => text(value, 64, 'identifier');
const check = (condition, message) => {
  if (!condition) throw Error(message);
};
const decode = (row) => row && JSON.parse(row.data);
const optional = (value) => text(value, 4000, 'node value', { optional: true });
export function validate(graph) {
  check(Array.isArray(graph?.nodes) && graph.nodes.length > 0 && graph.nodes.length <= 24, 'Use 1–24 nodes.');
  const nodes = graph.nodes.map((n) => {
    check(
      types.includes(n.type) && Array.isArray(n.inputs) && n.inputs.length <= 8,
      'Invalid node or too many inputs.',
    );
    const node = {
      id: uid(n.id),
      type: n.type,
      label: text(n.label, 90, 'node label'),
      value: optional(n.value),
      ref: optional(n.ref),
      tool: optional(n.tool),
      timeout: integer(n.timeout ?? 60, 1, 180, 'Timeout'),
      retries: integer(n.retries ?? 0, 0, 2, 'Retries'),
      inputs: n.inputs.map((edge) => ({ id: uid(edge.id), when: edge.when ?? 'success' })),
    };
    check(
      node.type === 'Trigger' ? !node.inputs.length : node.inputs.length,
      'Only the trigger may have no inputs.',
    );
    if (['Condition', 'AI Agent', 'Model Invocation'].includes(n.type))
      check(node.value, 'Enter a condition or instruction.');
    if (
      [
        'AI Agent',
        'Model Invocation',
        'Tool Execution',
        'Testing',
        'GitHub Operation',
        'Deployment',
      ].includes(n.type)
    )
      check(node.ref, 'Configure ' + node.label + '.');
    if (n.type === 'Data Transformation')
      check(['uppercase', 'lowercase', 'trim', 'json'].includes(node.ref), 'Choose a transformation.');
    if (n.type === 'Deployment')
      check(node.tool && !node.retries, 'Select a deployment target. Deployment retries must be zero.');
    return node;
  });
  const index = new Map(nodes.map((n) => [n.id, n]));
  check(
    index.size === nodes.length && nodes.filter((n) => n.type === 'Trigger').length === 1,
    'Use unique IDs and one trigger.',
  );
  const done = new Set(),
    pending = new Set();
  function visit(n) {
    check(!pending.has(n.id), 'Cycles are not allowed.');
    if (done.has(n.id)) return;
    pending.add(n.id);
    const seen = new Set();
    for (const edge of n.inputs) {
      const source = index.get(edge.id);
      check(source && !seen.has(edge.id), 'Missing or duplicate connection.');
      seen.add(edge.id);
      check(
        ['success', 'failure'].includes(edge.when) ||
          (source.type === 'Condition' && ['yes', 'no'].includes(edge.when)),
        'Invalid branch.',
      );
      visit(source);
    }
    pending.delete(n.id);
    done.add(n.id);
  }
  nodes.forEach(visit);
  return { name: text(graph.name, 100, 'workflow name'), nodes };
}
export function createWorkflows(
  file,
  { settings, sourceControl, orchestration, library, releases, findRelease, checkRelease, adapters, notify=()=>{} },
) {
  const db = new DatabaseSync(file);
  migrate(db, 'Workflows', [
    `
 CREATE TABLE graphs(id TEXT PRIMARY KEY,data TEXT);
 CREATE TABLE executions(id TEXT PRIMARY KEY,data TEXT);
 `,
  ]);
  const tools = extensions(db),
    active = new Map(),
    controllers = new Map();
  const writeExecution=db.prepare('INSERT OR REPLACE INTO executions VALUES(?,?)');
  const persist=run=>{
    writeExecution.run(run.id,JSON.stringify(run));
    for(const node of run.nodes){
      if(node.type!=='Deployment'||!['completed','failed'].includes(node.status))continue;
      notify({type:node.status==='completed'?'DEPLOYMENT_COMPLETED':'DEPLOYMENT_FAILED',
        key:run.id+':'+node.key,resource:'workflow',resourceId:run.id});
    }
  };
  const read = (id) => decode(db.prepare('SELECT data FROM executions WHERE id=?').get(uid(id)));
  const graph = (id) => decode(db.prepare('SELECT data FROM graphs WHERE id=?').get(uid(id)));
  const all = () => db.prepare('SELECT data FROM graphs ORDER BY rowid DESC').all().map(decode);
  const agents = () => orchestration.overview().agents.filter((a) => a.enabled && a.tools.includes('model'));
  const runner = taskTools({ settings, library });
  const target = (id) => adapters.find((a) => a.id === id);
  const agent = (id) => agents().find((a) => a.id === id);
  const running = () => controllers.size;
  const projects = () =>
    sourceControl
      .status()
      .projects.filter((p) => p.remote)
      .map((p) => ({ id: p.id, name: p.remote.fullName }));
  function finish(run, status) {
    run.status = status;
    run.ended = Date.now();
    active.delete(run.id);
    for (const n of run.nodes)
      if (!terminal.includes(n.status)) {
        n.status = 'cancelled';
        n.ended = run.ended;
        controllers.get(n.key)?.abort(Error('Cancelled'));
      }
    persist(run);
  }
  for (const row of db
    .prepare("SELECT data FROM executions WHERE json_extract(data,'$.status') IN ('running','waiting')")
    .all()) {
    const run = decode(row);
    run.error = 'Studio restarted. Check any remote deployment before starting again.';
    finish(run, 'interrupted');
  }
  function verify(n) {
    switch (n.type) {
      case 'Tool Execution':
        if (!['build', 'documentation', 'review'].includes(n.ref)) tools.authorize(n.ref, 'workflow');
        else check(findRelease(n.tool)?.status === 'completed', 'Select a release.');
        break;
      case 'Testing':
        check(findRelease(n.ref)?.status === 'completed', 'Select a release.');
        break;
      case 'Deployment':
        check(
          target(n.tool) &&
            findRelease(n.ref)?.status === 'completed' &&
            findRelease(n.ref).buildType !== 'full-stack',
          'Select an available target and static release.',
        );
        break;
      case 'GitHub Operation':
        check(
          projects().some((p) => p.id === n.ref),
          'Choose a connected GitHub project.',
        );
        break;
      case 'AI Agent':
        check(agent(n.ref), 'Select an enabled model agent.');
        if (n.tool) tools.authorize(n.tool, 'agent');
        break;
      case 'Model Invocation':
        check(
          n.ref.startsWith('model:') && Object.hasOwn(settings.choices(), n.ref),
          'Select an enabled model.',
        );
        break;
    }
  }
  function start(g, consent, version) {
    check(g && (!g.id || version === g.version), 'Workflow changed. Reload before running.');
    check(active.size < 4, 'Four workflows are already active.');
    const definition = validate(g);
    definition.nodes.forEach(verify);
    if (definition.nodes.some((n) => ['AI Agent', 'Model Invocation'].includes(n.type)))
      check(consent === true, 'Authorize sending workflow data to configured models.');
    const run = { ...definition, id: randomUUID(), workflow: g.id, status: 'running', started: Date.now() };
    for (const n of run.nodes) {
      Object.assign(n, { key: randomUUID(), status: 'queued', attempts: 0, usage: [] });
      if (n.type === 'AI Agent') {
        const a = agent(n.ref);
        check(n.retries < a.maxIterations, 'Retries exceed the agent iteration limit.');
        if (run.nodes.some((next) => next.inputs.some((edge) => edge.id === n.id)))
          check(a.permissions.includes('sendContext'), 'Agent needs sendContext for outgoing connections.');
        n.assignment = library.pin(a, {});
      }
    }
    active.set(run.id, run);
    persist(run);
    pump();
    return run;
  }
  function matches(source, when) {
    if (when === 'failure') return source.status === 'failed';
    return source.status === 'completed' && (when === 'success' || source.branch === when);
  }
  function dependencies(run, n) {
    return n.inputs.map((edge) => ({ source: run.nodes.find((s) => s.id === edge.id), when: edge.when }));
  }
  function pump() {
    for (const run of active.values()) {
      let changed;
      do {
        changed = false;
        for (const n of run.nodes) {
          if (n.status !== 'queued') continue;
          const deps = dependencies(run, n);
          if (!deps.every((d) => terminal.includes(d.source.status))) continue;
          const selected = deps.filter((d) => matches(d.source, d.when));
          if (
            deps.length &&
            (!selected.length || deps.some((d) => d.source.status === 'failed' && d.when !== 'failure'))
          ) {
            n.status = 'skipped';
            changed = true;
            continue;
          }
          if (running() >= 4) continue;
          const input = selected.map((d) => d.source.output ?? d.source.error ?? '').join('\n');
          launch(run, n, input);
        }
      } while (changed);
      if (run.nodes.every((n) => terminal.includes(n.status)))
        finish(run, run.nodes.some((n) => n.status === 'failed') ? 'failed' : 'completed');
      else {
        run.status = run.nodes.some((n) => n.status === 'waiting') ? 'waiting' : 'running';
        persist(run);
      }
    }
  }
  function launch(run, n, input) {
    const controller = new AbortController();
    controllers.set(n.key, controller);
    n.started ??= Date.now();
    n.status = 'running';
    n.attempts++;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(n.timeout * 1000)]);
    const stage = (label) => {
      signal.throwIfAborted();
      n.stage = label;
      persist(run);
    };
    const onUsage = (u) => {
      n.usage.push(u);
      if (db.isOpen) persist(run);
    };
    async function execute() {
      signal.throwIfAborted();
      verify(n);
      for (const { source, when } of dependencies(run, n)) {
        if (source.type === 'AI Agent' && matches(source, when))
          check(agent(source.ref)?.permissions.includes('sendContext'), 'Agent sharing permission revoked.');
      }
      check(input.length <= 16000, 'Combined input exceeds 16,000 characters.');
      switch (n.type) {
        case 'Trigger':
          return n.value;
        case 'Condition':
          n.branch = input.includes(n.value) ? 'yes' : 'no';
          return input;
        case 'Data Transformation':
          return {
            uppercase: () => input.toUpperCase(),
            lowercase: () => input.toLowerCase(),
            trim: () => input.trim(),
            json: () => JSON.stringify(JSON.parse(input), null, 2),
          }[n.ref]();
        case 'Approval':
          n.review = input;
          return n.approved ? input : null;
        case 'Testing':
          return (await checkRelease({ run: n.ref, workflow: 'tests' })).output;
        case 'Tool Execution':
          return ['build', 'documentation', 'review'].includes(n.ref)
            ? (await checkRelease({ run: n.tool, workflow: n.ref })).output
            : tools.invoke(n.ref, input, 'workflow');
        case 'GitHub Operation':
          return JSON.stringify(await sourceControl.listActions(n.ref, signal));
        case 'Model Invocation': {
          const result = await settings.invoke(
            n.ref,
            'research',
            { system: sharedText(n.value), prompt: sharedText(input) || 'Proceed.', signal, max: 1500 },
            undefined,
            { maxRequests: 1, onUsage },
          );
          check(result, 'Model unavailable.');
          return result.value;
        }
        case 'AI Agent': {
          const a = agent(n.ref);
          check(!input || a.permissions.includes('receiveContext'), 'Agent needs receiveContext permission.');
          check(n.attempts <= a.maxIterations, 'Agent iteration limit reached.');
          if (n.tool) input = tools.invoke(n.tool, input, 'agent');
          check(input.length <= 20000, 'Agent input exceeds 20,000 characters.');
          const result = await runner.model({
            agent: a,
            task: {
              description: n.value,
              expected: 'Workflow result',
              attempt: n.attempts,
              input: n.assignment,
            },
            signal: AbortSignal.any([signal, AbortSignal.timeout(a.timeout * 1000)]),
            context: [{ context: sharedText(input) }],
            onUsage,
          });
          n.references = result.references;
          return result.text;
        }
        case 'Deployment': {
          const adapter = target(n.tool);
          const { html, sha } = await artifact(findRelease(n.ref), checkRelease, stage);
          signal.throwIfAborted();
          if (!n.approved) {
            n.sha = sha;
            n.destination = adapter.name;
            n.stage = 'Awaiting publication approval';
            return null;
          }
          check(n.sha === sha && n.destination === adapter.name, 'Deployment changed. Start a new run.');
          settings.enforceApproval('deployment', true);
          stage('Publishing');
          return adapter.send(html, signal, stage);
        }
      }
    }
    Promise.resolve()
      .then(execute)
      .then((result) => {
        signal.throwIfAborted();
        if (result === null) {
          n.status = 'waiting';
          n.challenge = randomUUID();
          n.attempts--;
          return;
        }
        check(typeof result === 'string' && result.length <= 20000, 'Node output exceeds 20,000 characters.');
        n.output = sharedText(result);
        n.status = 'completed';
        n.ended = Date.now();
        delete n.error;
        if (n.type === 'Deployment') n.stage = 'Verified';
      })
      .catch((error) => {
        if (!active.has(run.id)) return;
        n.error = signal.aborted
          ? 'Node timed out.'
          : String(error.message ?? 'Operation failed.').slice(0, 600);
        if (n.type === 'Deployment' && n.approved) n.error += ' Check provider status before retrying.';
        n.errors ??= [];
        n.errors.push(n.error);
        n.status = n.attempts <= n.retries ? 'queued' : 'failed';
        if (n.status === 'failed') n.ended = Date.now();
      })
      .finally(() => {
        controllers.delete(n.key);
        if (db.isOpen) pump();
      });
  }
  function summary({ id, name, status, started, ended, nodes, error }) {
    return {
      id,
      name,
      status,
      started,
      ended,
      error,
      deployments: nodes
        .filter((n) => n.type === 'Deployment')
        .map((n) => ({ label: n.label, destination: n.destination, stage: n.stage, status: n.status })),
    };
  }
  function overview() {
    const recent = db.prepare('SELECT data FROM executions ORDER BY rowid DESC LIMIT 40').all().map(decode);
    return {
      types,
      graphs: all(),
      runs: [...new Map([...active.values(), ...recent].map((r) => [r.id, summary(r)])).values()],
      extensions: tools.list(),
      templates,
      targets: adapters.map(({ id, name }) => ({ id, name })),
      agents: agents().map(({ id, name }) => ({ id, name })),
      models: settings.choices(),
      projects: projects(),
      releases: releases().map((r) => ({ ...r, static: findRelease(r.id).buildType !== 'full-stack' })),
    };
  }
  async function action(b) {
    switch (b.action) {
      case 'overview':
        return overview();
      case 'save': {
        const g = validate(b.graph);
        g.nodes.forEach(verify);
        g.id = b.graph.id ? uid(b.graph.id) : randomUUID();
        const previous = graph(g.id);
        check(
          b.graph.id ? previous && previous.version === b.graph.version : all().length < 100,
          'Workflow changed or registry full.',
        );
        g.version = (previous?.version ?? 0) + 1;
        db.prepare('INSERT OR REPLACE INTO graphs VALUES(?,?)').run(g.id, JSON.stringify(g));
        return g;
      }
      case 'start':
        return start(graph(b.id), b.consent, b.version);
      case 'deploy':
        return start({
          name: 'Deploy · ' + uid(b.release),
          nodes: [
            { id: 'start', type: 'Trigger', label: 'Manual', inputs: [] },
            {
              id: 'publish',
              type: 'Deployment',
              label: 'Publish',
              ref: b.release,
              tool: b.target,
              inputs: [{ id: 'start' }],
              timeout: 180,
            },
          ],
        });
      case 'detail': {
        const r = read(b.id);
        check(r, 'Execution not found.');
        return r;
      }
      case 'cancel': {
        const r = active.get(b.id);
        check(r, 'Execution no longer active.');
        finish(r, 'cancelled');
        pump();
        return summary(r);
      }
      case 'decide': {
        const r = active.get(b.id),
          n = r?.nodes.find((node) => node.id === b.node);
        check(
          n?.status === 'waiting' && b.challenge === n.challenge && typeof b.approve === 'boolean',
          'Review the current pending approval.',
        );
        if (n.type === 'Deployment' && b.approve)
          check(
            b.sha === n.sha && b.destination === n.destination,
            'Review the exact destination and artifact.',
          );
        delete n.challenge;
        n.decisionAt = Date.now();
        n.approved = b.approve;
        if (!b.approve) finish(r, 'cancelled');
        else {
          n.status = 'queued';
          persist(r);
          pump();
        }
        return summary(r);
      }
      case 'extension':
        tools.change(b);
        return tools.list();
      case 'template':
        settings.enforceWorkflow('generate');
        return sourceControl.createStarter(b.title, templateFiles(b));
      default:
        throw Error('Unknown workflow action.');
    }
  }
  return {
    activity(project,release){
      return db.prepare(`SELECT data FROM executions WHERE ? IS NULL OR EXISTS(
        SELECT 1 FROM json_each(executions.data,'$.nodes') n WHERE
        (n.value->>'type'='GitHub Operation' AND n.value->>'ref'=?) OR
        (n.value->>'type' IN ('Deployment','Testing') AND n.value->>'ref'=?) OR
        (n.value->>'type'='Tool Execution' AND n.value->>'tool'=?))
        ORDER BY json_extract(data,'$.status') IN ('waiting','running') DESC,rowid DESC LIMIT 100`).all(project,project,release,release).map(decode).map(run=>({
         id:run.id,name:run.name,status:run.status,started:run.started,ended:run.ended,
         agents:project?[]:run.nodes.filter(n=>n.type==='AI Agent').map(n=>({id:n.ref,name:n.label,tool:'workflow',status:n.status.toUpperCase(),created:run.started,started:n.started,finished:n.ended})),
         deployments:run.nodes.filter(n=>n.type==='Deployment'&&(!project||n.ref===release)).map(n=>({status:n.status,stage:n.stage,started:n.started,ended:n.ended}))
        }));
    },
    action,
    close() {
      for (const r of active.values()) finish(r, 'interrupted');
      db.close();
    },
  };
}
