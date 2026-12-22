import { buildPrototype } from '../prototype.mjs';
import { text } from '../orchestration/contracts.mjs';

// v1 extensions are trusted, bundled implementations. Only manifest data crosses the API.
export function registerTool(registry, manifest, execute) {
  const { id, api, version, permissions, capabilities } = manifest;
  if (
    api !== 1 ||
    !id ||
    !version ||
    registry.has(id) ||
    typeof execute !== 'function' ||
    !Array.isArray(permissions) ||
    !permissions.length ||
    permissions.some((p) => !['input.read', 'usage.write'].includes(p)) ||
    !Array.isArray(capabilities) ||
    !capabilities.length ||
    capabilities.some((c) => !['workflow', 'agent', 'completed'].includes(c))
  )
    throw Error('Unsupported extension manifest.');
  registry.set(id, { manifest, execute });
}
export function extensions(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS extensions(id TEXT PRIMARY KEY,version TEXT,enabled INTEGER,config TEXT,uses INTEGER)',
  );
  const registry = new Map();
  const base = {
    api: 1,
    version: '1.0.0',
    permissions: ['input.read', 'usage.write'],
    capabilities: ['workflow', 'agent', 'completed'],
    authentication: 'Studio session',
  };
  registerTool(
    registry,
    { ...base, id: 'outline', name: 'Line outline', setting: 'Line prefix', initial: '•' },
    (input, prefix) =>
      input
        .split('\n')
        .map((line) => prefix + ' ' + line)
        .join('\n'),
  );
  registerTool(
    registry,
    { ...base, id: 'counts', name: 'Text statistics', setting: 'Report title', initial: 'Summary' },
    (input, title) =>
      title + ' · ' + input.length + ' characters · ' + (input.match(/\S+/gu)?.length ?? 0) + ' words',
  );
  const lookup = (id) => {
    const tool = registry.get(id);
    if (!tool) throw Error('Unknown bundled extension.');
    return tool;
  };
  const state = (id) => db.prepare('SELECT * FROM extensions WHERE id=?').get(id);
  function change({ id, operation, config, permissions }) {
    const { manifest: m } = lookup(id);
    const old = state(id);
    if (operation === 'install') {
      if (old || JSON.stringify(permissions) !== JSON.stringify(m.permissions))
        throw Error('Review all required permissions.');
      db.prepare('INSERT INTO extensions VALUES(?,?,0,?,0)').run(id, m.version, m.initial);
    } else if (!old) throw Error('Install this extension first.');
    else if (operation === 'remove') db.prepare('DELETE FROM extensions WHERE id=?').run(id);
    else if (operation === 'configure')
      db.prepare('UPDATE extensions SET config=? WHERE id=?').run(text(config, 60, 'setting'), id);
    else if (['enable', 'disable'].includes(operation))
      db.prepare('UPDATE extensions SET enabled=? WHERE id=?').run(Number(operation === 'enable'), id);
    else throw Error('Invalid extension operation.');
  }
  function authorize(id, capability) {
    const tool = lookup(id),
      row = state(id);
    if (
      !row?.enabled ||
      row.version !== tool.manifest.version ||
      !tool.manifest.capabilities.includes(capability)
    )
      throw Error('Extension unavailable or disabled.');
    return { tool, row };
  }
  function invoke(id, input, capability) {
    const { tool, row } = authorize(id, capability);
    if (!tool.manifest.permissions.includes('input.read')) throw Error('Extension cannot read input.');
    const result = tool.execute(input, row.config);
    if (tool.manifest.capabilities.includes('completed') && tool.manifest.permissions.includes('usage.write'))
      db.prepare('UPDATE extensions SET uses=uses+1 WHERE id=?').run(id);
    return result;
  }
  return {
    change,
    authorize,
    invoke,
    list: () => [...registry.values()].map(({ manifest }) => ({ ...manifest, state: state(manifest.id) })),
  };
}

export const templates = [
  ['landing', 'Product landing page'],
  ['tracker', 'Task tracker'],
  ['calculator', 'Calculator'],
  ['converter', 'Length converter'],
].map(([id, name]) => ({
  id,
  name,
  version: '1.0',
  files: ['index.html', 'style.css', ...(id === 'landing' ? [] : ['app.js'])],
  dependencies: [],
  required: ['title', 'summary'],
  compatibility: 'Static HTML · modern browsers',
}));
export function templateFiles({ id, title, summary }) {
  if (!templates.some((t) => t.id === id)) throw Error('Unknown template.');
  const spec = {
    kind: id,
    title: text(title, 100, 'project name'),
    summary: text(summary, 500, 'description'),
    label: 'Task',
    sections: [],
    items: [],
  };
  return buildPrototype(spec, '#6244dd');
}
