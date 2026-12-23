import { sanitize } from '../quality/diagnostics.mjs';
import { sharedText } from '../orchestration/tools.mjs';
import { requireEditable } from './validation.mjs';
import { randomUUID } from 'node:crypto';

const modes = ['ask', 'edit', 'agent'];
const validators = {
  text: (v) => typeof v === 'string' && v.trim() && v.length <= 6000,
  path: (v) => typeof v === 'string' && requireEditable(v),
  paths: (v) =>
    Array.isArray(v) && v.length <= 150 && v.every((s) => typeof s === 'string' && s.length <= 700),
  bool: (v) => typeof v === 'boolean',
  number: (v) => Number.isSafeInteger(v) && v >= 0,
  refs: (v) =>
    Array.isArray(v) &&
    v.length <= 20 &&
    v.every((r) => r && typeof r.id === 'string' && Number.isInteger(r.version)),
  string: (v) => typeof v === 'string' && v.length <= 6000,
};
function check(schema, args) {
  if (!args || Array.isArray(args) || typeof args !== 'object') throw Error('Expected tool arguments.');
  for (const key of Object.keys(args))
    if (!Object.hasOwn(schema, key)) throw Error('Unexpected tool argument.');
  for (const [key, rule] of Object.entries(schema)) {
    if (rule.endsWith('?') && args[key] === undefined) continue;
    if (!validators[rule.replace('?', '')](args[key])) throw Error('Invalid argument: ' + key);
  }
}
export function copilotTools(service, { vite, memory, quality, withDiff }) {
  const { editor } = service,
    { jobs } = editor.assistant,
    tools = new Map(),
    previews = new Map();
  function add(id, input, output, permission, handler, timeout = 30000, risk = 'read') {
    const outputType = ['files', 'dependencies', 'messages', 'matches', 'changes', 'changed'].includes(output)
      ? 'array'
      : output === 'draft'
        ? 'object'
        : output === 'rejected'
          ? 'boolean'
          : 'string';
    tools.set(id, {
      id,
      input,
      output: { key: output, type: outputType },
      permission,
      timeout,
      risk,
      handler,
    });
  }
  const safe = async (id, path) => {
    const data = await editor.read(id, path);
    if (data.length > 175000) throw Error('File exceeds the context limit.');
    return sanitize(sharedText(data), 20000);
  };
  add('project.list_files', {}, 'files', 'ask', async (id) => ({ files: (await editor.describe(id)).files }));
  add('project.read_file', { path: 'path' }, 'content', 'ask', async (id, a) => ({
    content: await safe(id, a.path),
  }));
  add('project.search', { query: 'text' }, 'matches', 'ask', async (id, a, signal) => {
    const matches = [],
      query = a.query.toLowerCase();
    const files = (await editor.describe(id)).files;
    let scanned = 0;
    for (const path of files.slice(0, 100)) {
      signal.throwIfAborted();
      if (matches.length >= 40) break;
      let source;
      try {
        source = await safe(id, path);
      } catch {
        continue;
      }
      scanned++;
      const lines = source.split('\n'),
        index = lines.findIndex((line) => line.toLowerCase().includes(query));
      if (index >= 0 || path.toLowerCase().includes(query))
        matches.push({ path, line: index + 1, excerpt: lines[index]?.slice(0, 200) });
    }
    return { matches, scanned, total: files.length };
  });
  add('project.get_metadata', {}, 'name', 'ask', async (id) => {
    const { project, files, entry } = await editor.describe(id);
    return {
      name: project.name,
      entry,
      documents: files.filter((p) => /\.md$/i.test(p)),
      configuration: files.filter((p) => /config|package.json|requirements.txt/i.test(p)),
    };
  });
  add('project.get_dependencies', {}, 'dependencies', 'ask', async (id) => {
    const pkg = JSON.parse(await editor.read(id, 'package.json'));
    return {
      dependencies: Object.keys(pkg.dependencies ?? {}),
      devDependencies: Object.keys(pkg.devDependencies ?? {}),
      scripts: Object.keys(pkg.scripts ?? {}),
    };
  });
  const git = async (id) => {
    const { branch, head, files } = await service.project(id);
    return { branch, head, files };
  };
  add('git.status', {}, 'branch', 'ask', git);
  add('git.diff', { scope: 'text?' }, 'text', 'ask', async (id, a) => ({
    text: sanitize(await service.diff(id, a), 16000),
  }));
  add('git.prepare_pull_request', {}, 'draft', 'ask', async (id) => {
    const { branch, files, commits } = await service.project(id);
    return {
      draft: {
        branch,
        title: commits[0]?.subject ?? branch,
        uncommitted: files.map((f) => f.path),
        published: false,
      },
    };
  });
  for (const [action, fields] of Object.entries({
    'create-branch': { name: 'text' },
    stage: { paths: 'paths' },
    commit: { message: 'text' },
    fetch: {},
    pull: {},
  })) {
    add(
      'git.' + action.replace('-', '_'),
      fields,
      'branch',
      'agent',
      async (id, a) => {
        const { branch, head, files } = await service.action(id, action, a);
        return { branch, head, files };
      },
      120000,
      'write',
    );
  }
  const chat = {
    instruction: 'text',
    model: 'text',
    paths: 'paths',
    active: 'string?',
    component: 'string?',
    start: 'number?',
    end: 'number?',
    create: 'string?',
    documents: 'refs?',
    diagnostics: 'string?',
    includeDiff: 'bool?',
  };
  for (const [name, permission] of [
    ['assistant.ask', 'ask'],
    ['editor.propose_patch', 'edit'],
  ]) {
    add(
      name,
      chat,
      'messages',
      permission,
      async (id, a, signal, mode) => {
        const context = await git(id);
        if (a.includeDiff) {
          const selected = new Set(a.paths);
          const diffs = [];
          for (const file of context.files
            .filter((f) => selected.has(f.path) && f.unstaged && !f.untracked)
            .slice(0, 8)) {
            requireEditable(file.path);
            diffs.push(await service.diff(id, { scope: 'unstaged', path: file.path }));
          }
          context.diff = diffs.join('\n');
        }
        const sources = a.documents?.length ? (await memory(id, a.documents)).sources : [];
        const answer = await editor.assistant.chat(
          id,
          { ...a, mode: name === 'assistant.ask' ? 'ask' : mode, confirm: true },
          context,
          signal,
          sources,
        );
        return { ...answer, changes: withDiff(answer.changes) };
      },
      120000,
      'share',
    );
  }
  add('editor.validate_patch', { proposal: 'text' }, 'changes', 'edit', async (id, a) => ({
    changes: withDiff(await editor.inspectProposal(id, a.proposal)),
  }));
  add(
    'editor.apply_patch',
    { proposal: 'text' },
    'changed',
    'edit',
    async (id, a) => {
      jobs.current().step('VALIDATING');
      return editor.applyProposal(id, { ...a, confirm: true });
    },
    60000,
    'write',
  );
  add(
    'editor.reject_patch',
    { proposal: 'text' },
    'rejected',
    'edit',
    (id, a) => editor.rejectProposal(id, a.proposal),
    30000,
    'write',
  );
  add(
    'editor.create_snapshot',
    { title: 'text' },
    'id',
    'edit',
    (id, a) => editor.createSnapshot(id, a),
    60000,
    'write',
  );
  add(
    'build.start',
    {},
    'url',
    'agent',
    async (id, a, signal) => {
      try {
        const result = await vite.build(id, signal);
        editor.assistant.record(id, 'build', 'Vite preview produced index.html. Tests not run.');
        return result;
      } catch (error) {
        editor.assistant.record(
          id,
          'build',
          signal.aborted ? 'Build stopped.' : 'Build failed: ' + sanitize(error.message),
        );
        throw error;
      }
    },
    260000,
    'execute',
  );
  for (const name of ['build.get_status', 'build.get_logs', 'build.cancel']) {
    add(name, { id: 'text' }, 'status', name === 'build.cancel' ? 'agent' : 'ask', async (id, a) => {
      const job = jobs.lookup(id, a.id);
      if (job?.tool !== 'build.start') throw Error('Build unavailable.');
      if (name === 'build.cancel') jobs.cancel(id, a.id);
      const log =
        name === 'build.get_logs'
          ? (await editor.assistant.history(id, job.conversation)).find(
              (m) => m.execution === job.id && m.role === 'build',
            )?.content
          : undefined;
      return { status: job.status, error: job.error, summary: job.summary, log };
    });
  }
  add(
    'tests.run',
    { tests: 'paths' },
    'id',
    'agent',
    (id, a) => quality().start(id, { ...a, confirm: true }),
    30000,
    'execute',
  );
  for (const action of ['get_results', 'cancel']) {
    add('tests.' + action, { id: 'text' }, 'status', action === 'cancel' ? 'agent' : 'ask', (id, a) => {
      const result = quality().runById(a.id);
      if (result.project !== id) throw Error('Test run unavailable.');
      return action === 'cancel' ? quality().stop(a.id) : result;
    });
  }
  for (const action of ['start', 'restart', 'stop', 'get_status']) {
    add('preview.' + action, {}, 'status', action === 'get_status' ? 'ask' : 'agent', async (id) => {
      if (action === 'stop' || previews.get(id)?.expires < Date.now()) previews.delete(id);
      if (['start', 'restart'].includes(action)) {
        const { entry } = await editor.describe(id);
        if (!entry) throw Error('No HTML entry.');
        await editor.preview(id, entry, false);
        previews.set(id, { entry, token: randomUUID(), expires: Date.now() + 1800000 });
      }
      return { status: previews.has(id) ? 'READY' : 'STOPPED', ...previews.get(id) };
    });
  }
  return {
    async preview(id, token) {
      const session = previews.get(id);
      if (!session || session.token !== token || session.expires < Date.now())
        throw Error('This preview stopped or expired.');
      return editor.preview(id, session.entry, false);
    },
    list: () => [...tools.values()].map(({ handler, ...info }) => info),
    async execute(project, body) {
      await editor.describe(project);
      const item = tools.get(body.tool);
      if (!item || modes.indexOf(body.mode) < modes.indexOf(item.permission))
        throw Object.assign(Error('Tool unavailable in this mode.'), { status: 403 });
      if (item.risk !== 'read' && body.confirm !== true) throw Error('Explicit confirmation required.');
      if (typeof body.execution !== 'string' && item.risk !== 'read')
        throw Error('An execution ID is required.');
      const args = body.args ?? {};
      check(item.input, args);
      return jobs.run(project, { ...body, model: args.model }, item.id, item.timeout, async () => {
        const result = await item.handler(project, args, jobs.current().signal, body.mode);
        if (
          !result ||
          !Object.hasOwn(result, item.output.key) ||
          (item.output.type === 'array'
            ? !Array.isArray(result[item.output.key])
            : typeof result[item.output.key] !== item.output.type)
        )
          throw Error('Invalid tool response.');
        return result;
      });
    },
  };
}
