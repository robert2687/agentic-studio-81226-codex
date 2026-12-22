const el = (tag, text = '', cls = '') =>
  Object.assign(document.createElement(tag), { textContent: text, className: cls });
function box(cls, ...kids) {
  const x = el('div', '', cls);
  x.append(...kids);
  return x;
}
const row = (...kids) => box('settings-actions', ...kids);
const card = (title, ...kids) => box('config-card', el('h3', title), ...kids);
const note = (t) => el('p', t, 'config-description');
const pre = (t) => el('pre', t, 'orch-result');
function field(title, control) {
  const x = el('label', '', 'config-field');
  x.append(el('span', title), control);
  return x;
}
function input(value = '', change, type = 'text') {
  const x = el(type === 'area' ? 'textarea' : 'input');
  if (type !== 'area') x.type = type;
  x.value = value;
  x.oninput = () => change?.(type === 'number' ? Number(x.value) : x.value);
  return x;
}
function select(items, value, change) {
  const x = el('select');
  for (const [id, title] of items) x.add(new Option(title, id));
  if (value !== undefined) x.value = value;
  if (x.selectedIndex < 0) x.selectedIndex = 0;
  x.onchange = () => change?.(x.value);
  return x;
}
const options = (items) => items.map((x) => [x.id, x.name ?? x.title]);
const id = () => crypto.randomUUID();
const seconds = (start, end) =>
  start ? (Math.max(0, (end ?? Date.now()) - start) / 1000).toFixed(1) + ' s' : '—';
const tabs = ['Builder', 'Monitor', 'Extensions', 'Deployment', 'Templates'];
function vertex(type, source) {
  return {
    id: id(),
    label: type,
    type,
    inputs: source ? [{ id: source, when: 'success' }] : [],
    timeout: type === 'Deployment' ? 180 : 60,
    retries: 0,
    value: '',
    ref: type === 'Data Transformation' ? 'uppercase' : '',
    tool: '',
  };
}
function fresh() {
  const trigger = vertex('Trigger');
  trigger.value = 'Hello Studio';
  return { name: 'New workflow', nodes: [trigger, vertex('Data Transformation', trigger.id)] };
}
async function request(action, params = {}) {
  const post = (path, b) =>
    fetch('/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(b),
    });
  let res = await post('workflows', { action, ...params });
  if (res.status === 401 && action === 'overview' && (await post('settings/session', {})).ok)
    res = await post('workflows', { action });
  const result = await res.json();
  if (!res.ok) throw Error(result.error ?? 'Open Settings for a session.');
  return result;
}
function svg(tag, attrs = {}, text = '') {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
  e.textContent = text;
  return e;
}
function diagram(nodes, selected, pick) {
  const positions = new Map(),
    layers = [];
  // Topological layout. Invalid connections are still visible while editing.
  for (let pass = 0; pass < nodes.length; pass++) {
    for (const n of nodes) {
      if (positions.has(n.id) || n.inputs.some((e) => !positions.has(e.id))) continue;
      const level = Math.max(0, ...n.inputs.map((e) => positions.get(e.id).level + 1));
      const col = layers[level] ?? 0;
      layers[level] = col + 1;
      positions.set(n.id, { level, x: 22 + col * 218, y: 24 + level * 128 });
    }
  }
  for (const n of nodes)
    if (!positions.has(n.id)) {
      positions.set(n.id, { x: 22, y: 24 + layers.length * 128 });
      layers.push(1);
    }
  const width = Math.max(250, Math.max(...layers) * 218 + 26);
  const art = svg('svg', {
    class: 'flow-map',
    width,
    height: Math.max(300, layers.length * 128 + 12),
    role: 'group',
    'aria-label': 'Workflow connections',
  });
  const marker = svg('marker', {
    id: 'flow-tip',
    markerWidth: 7,
    markerHeight: 7,
    refX: 6,
    refY: 3,
    orient: 'auto',
  });
  marker.append(svg('path', { d: 'M0 0 L6 3 L0 6Z', fill: 'currentColor' }));
  art.append(marker);
  for (const n of nodes) {
    const to = positions.get(n.id);
    for (const edge of n.inputs) {
      const from = positions.get(edge.id);
      if (!from) continue;
      const x = from.x + 93,
        y = from.y + 72,
        end = to.x + 93,
        mid = y + (to.y - y) / 2;
      art.append(
        svg('path', {
          d: 'M' + x + ' ' + y + ' C' + x + ' ' + mid + ' ' + end + ' ' + mid + ' ' + end + ' ' + (to.y - 3),
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 1.6,
          'marker-end': 'url(#flow-tip)',
        }),
      );
      if (edge.when !== 'success')
        art.append(svg('text', { x: (x + end) / 2 + 7, y: mid, class: 'flow-edge' }, edge.when));
    }
  }
  nodes.forEach((n, i) => {
    const { x, y } = positions.get(n.id),
      g = svg('g', {
        transform: 'translate(' + x + ' ' + y + ')',
        class: 'flow-node' + (selected === n.id ? ' chosen' : ''),
        role: 'button',
        tabindex: 0,
        'aria-label': n.label,
      });
    g.append(
      svg('rect', { width: 186, height: 72, rx: 11 }),
      svg('text', { x: 13, y: 23, class: 'flow-kind' }, i + 1 + ' · ' + n.type),
      svg('text', { x: 13, y: 49 }, n.label.length > 20 ? n.label.slice(0, 19) + '…' : n.label),
    );
    g.onclick = () => pick(n.id);
    g.onkeydown = (e) => {
      if (['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        pick(n.id);
      }
    };
    art.append(g);
  });
  return art;
}

export function mountWorkflows(root) {
  let data,
    tab = 'Builder',
    graph = fresh(),
    selected = graph.nodes[0].id,
    execution,
    timer,
    epoch = 0,
    dirty = false,
    kind = 'Condition';
  const nav = box('orch-tabs'),
    feedback = el('p', '', 'config-live'),
    body = box('flow-content');
  feedback.role = 'status';
  root.replaceChildren(nav, feedback, body);
  function error(e) {
    feedback.textContent = e.message;
    feedback.scrollIntoView({ block: 'nearest' });
  }
  function button(title, fn, primary = false) {
    const b = el('button', title, primary ? 'primary' : 'subtle');
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      feedback.textContent = '';
      try {
        await fn();
      } catch (e) {
        error(e);
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  function close() {
    clearTimeout(timer);
    epoch++;
  }
  async function show(next = tab) {
    close();
    const token = epoch;
    const result = await request('overview');
    if (token !== epoch) return;
    data = result;
    tab = next;
    feedback.textContent = '';
    nav.replaceChildren(...tabs.map((name) => button(name, () => show(name), tab === name)));
    body.replaceChildren();
    ({
      Builder: builder,
      Monitor: monitor,
      Extensions: extensions,
      Deployment: deployment,
      Templates: templates,
    })[tab]();
  }
  function load(g) {
    if (dirty && !confirm('Discard unsaved workflow changes?')) return;
    graph = structuredClone(g);
    selected = graph.nodes[0].id;
    dirty = false;
    builder();
  }
  async function save() {
    graph = await request('save', { graph });
    dirty = false;
    await show();
    feedback.textContent = 'Saved version ' + graph.version + '.';
  }
  async function follow(run) {
    execution = run.id;
    await show('Monitor');
  }
  function builder() {
    const registry = select([['', 'Saved workflows'], ...options(data.graphs)], graph.id);
    const title = input(graph.name, (v) => {
      graph.name = v;
      dirty = true;
    });
    const palette = select(
      data.types.filter((t) => t !== 'Trigger').map((t) => [t, t]),
      kind,
      (v) => (kind = v),
    );
    const canvas = box('flow-canvas'),
      inspector = box('flow-inspector');
    const label = (n) => graph.nodes.indexOf(n) + 1 + ' · ' + n.label;
    function paint(focus = false) {
      canvas.replaceChildren(
        diagram(graph.nodes, selected, (key) => {
          selected = key;
          paint();
          inspect();
          canvas.querySelector('.chosen')?.focus({ preventScroll: true });
        }),
      );
      if (focus) canvas.querySelector('.chosen')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    function change() {
      dirty = true;
      paint();
    }
    function redraw() {
      change();
      inspect();
    }
    function inspect() {
      const n = graph.nodes.find((item) => item.id === selected);
      const fields = [
        field(
          'Node name',
          input(n.label, (v) => {
            n.label = v;
            change();
          }),
        ),
      ];
      const pick = (title, key, list) =>
        field(
          title,
          select([['', 'Choose…'], ...list], n[key], (v) => {
            n[key] = v;
            if (key === 'ref') n.tool = '';
            redraw();
          }),
        );
      const value = (title) =>
        field(
          title,
          input(
            n.value,
            (v) => {
              n.value = v;
              dirty = true;
            },
            'area',
          ),
        );
      const ext = options(data.extensions.filter((t) => t.state?.enabled));
      switch (n.type) {
        case 'Trigger':
          fields.push(value('Manual input'));
          break;
        case 'Condition':
          fields.push(value('Input contains · case sensitive'));
          break;
        case 'Approval':
          fields.push(value('Review instructions'));
          break;
        case 'Data Transformation':
          fields.push(
            pick(
              'Operation',
              'ref',
              ['uppercase', 'lowercase', 'trim', 'json'].map((t) => [t, t]),
            ),
          );
          break;
        case 'AI Agent':
          fields.push(
            pick('Agent · global prompts', 'ref', options(data.agents)),
            value('Task'),
            pick('Optional input tool', 'tool', ext),
          );
          break;
        case 'Model Invocation':
          fields.push(
            pick(
              'Model',
              'ref',
              Object.entries(data.models)
                .filter(([id]) => id !== 'agent')
                .map(([id, m]) => [id, m.name]),
            ),
            value('Instructions'),
          );
          break;
        case 'Testing':
          fields.push(pick('Release to test', 'ref', options(data.releases)));
          break;
        case 'Tool Execution':
          fields.push(
            pick('Tool', 'ref', [
              ['build', 'Build check'],
              ['review', 'Review assets'],
              ['documentation', 'Read documentation'],
              ...ext,
            ]),
          );
          if (['build', 'review', 'documentation'].includes(n.ref))
            fields.push(pick('Release', 'tool', options(data.releases)));
          break;
        case 'GitHub Operation':
          fields.push(pick('List Actions runs for', 'ref', options(data.projects)));
          break;
        case 'Deployment':
          fields.push(
            pick('Static release', 'ref', options(data.releases.filter((r) => r.static))),
            pick('Destination', 'tool', options(data.targets)),
            note('Requires separate publication approval.'),
          );
          break;
      }
      fields.push(
        field(
          'Timeout · seconds (1–180)',
          input(
            n.timeout,
            (v) => {
              n.timeout = v;
              dirty = true;
            },
            'number',
          ),
        ),
      );
      if (!['Deployment', 'Approval'].includes(n.type))
        fields.push(
          field(
            'Retries (0–2)',
            input(
              n.retries,
              (v) => {
                n.retries = v;
                dirty = true;
              },
              'number',
            ),
          ),
        );
      if (n.type !== 'Trigger') {
        fields.push(el('h4', 'Incoming connections'));
        for (const edge of n.inputs) {
          const parent = graph.nodes.find((item) => item.id === edge.id);
          const branches = ['success', 'failure', ...(parent.type === 'Condition' ? ['yes', 'no'] : [])];
          fields.push(
            note(label(parent)),
            row(
              select(
                branches.map((t) => [t, t]),
                edge.when,
                (v) => {
                  edge.when = v;
                  change();
                },
              ),
              button('Disconnect', () => {
                n.inputs = n.inputs.filter((e) => e !== edge);
                redraw();
              }),
            ),
          );
        }
        const available = graph.nodes.filter((item) => item !== n && !n.inputs.some((e) => e.id === item.id));
        if (available.length) {
          const from = select(available.map((item) => [item.id, label(item)]));
          fields.push(
            field('Connect from', from),
            button('Connect', () => {
              const visited = new Set();
              function depends(key) {
                if (key === n.id) return true;
                if (visited.has(key)) return false;
                visited.add(key);
                return graph.nodes.find((v) => v.id === key).inputs.some((e) => depends(e.id));
              }
              if (depends(from.value)) throw Error('This edge would create a cycle.');
              n.inputs.push({ id: from.value, when: 'success' });
              redraw();
            }),
          );
        }
        fields.push(
          button('Delete node', () => {
            graph.nodes = graph.nodes.filter((v) => v !== n);
            for (const other of graph.nodes) other.inputs = other.inputs.filter((e) => e.id !== n.id);
            selected = graph.nodes[0].id;
            redraw();
          }),
        );
      }
      inspector.replaceChildren(card(n.type, ...fields));
    }
    body.replaceChildren(
      row(
        registry,
        button('Load', () => {
          const g = data.graphs.find((x) => x.id === registry.value);
          if (g) load(g);
        }),
        button('New', () => load(fresh())),
        button('Duplicate', async () => {
          const copy = structuredClone(graph);
          delete copy.id;
          delete copy.version;
          copy.name += ' copy';
          graph = await request('save', { graph: copy });
          dirty = false;
          await show();
        }),
      ),
      row(
        field('Workflow name', title),
        button('Save', save),
        button(
          'Save & run',
          async () => {
            const model = graph.nodes.some((n) => ['AI Agent', 'Model Invocation'].includes(n.type));
            if (
              model &&
              !confirm(
                'Send workflow inputs, upstream results and assigned prompts to configured models? Retries can incur charges.',
              )
            )
              return;
            await save();
            await follow(await request('start', { id: graph.id, version: graph.version, consent: model }));
          },
          true,
        ),
      ),
      row(
        palette,
        button('Add after selected', () => {
          if (graph.nodes.length >= 24) throw Error('Workflow limit is 24 nodes.');
          const v = vertex(kind, selected);
          graph.nodes.push(v);
          selected = v.id;
          redraw();
          paint(true);
        }),
      ),
      note(
        'Select a node to edit it. Add siblings for parallel work. Set incoming connections to yes or no for conditional branches.',
      ),
      box('flow-grid', canvas, inspector),
    );
    paint();
    inspect();
  }
  function monitor() {
    const list = box('flow-history'),
      detail = box('flow-detail');
    body.append(box('flow-monitor', list, detail));
    if (!data.runs.length) {
      list.append(note('No runs yet.'));
      return;
    }
    if (!data.runs.some((r) => r.id === execution)) execution = data.runs[0].id;
    for (const r of data.runs)
      list.append(
        button(
          r.name + ' · ' + r.status + ' · ' + new Date(r.started).toLocaleString(),
          () => {
            execution = r.id;
            return show();
          },
          execution === r.id,
        ),
      );
    const token = epoch;
    async function update() {
      const run = await request('detail', { id: execution });
      if (epoch !== token) return;
      const active = ['waiting', 'running'].includes(run.status);
      list.children[data.runs.findIndex((r) => r.id === execution)].textContent =
        run.name + ' · ' + run.status + ' · ' + new Date(run.started).toLocaleString();
      const stats = ['running', 'waiting', 'completed', 'failed', 'skipped']
        .map((s) => run.nodes.filter((n) => n.status === s).length + ' ' + s)
        .join(' · ');
      const header = card(
        run.name + ' · ' + run.status,
        note(stats + ' · ' + seconds(run.started, run.ended)),
        note(run.error ?? ''),
      );
      if (active)
        header.append(
          button('Cancel workflow', async () => {
            if (confirm('Stop local execution? A remote deployment already submitted may continue.')) {
              await request('cancel', { id: run.id });
              await show();
            }
          }),
        );
      const panels = run.nodes.map((n) => {
        const panel = card(
          n.label + ' · ' + n.status,
          note(n.type + ' · ' + seconds(n.started, n.ended) + ' · ' + n.attempts + ' attempts'),
        );
        if (n.stage) panel.append(note(n.stage));
        if (n.branch) panel.append(note('Branch · ' + n.branch));
        if (n.status === 'waiting') {
          const deploy = n.type === 'Deployment';
          if (deploy) {
            const link = el('a', 'Open release preview', 'text-link');
            link.href = '/api/runs/' + n.ref + '/preview';
            link.target = '_blank';
            link.rel = 'noopener';
            panel.append(el('strong', n.destination), note('Release ' + n.ref + ' · SHA-256 ' + n.sha), link);
          } else panel.append(note(n.value), pre(n.review));
          const decide = async (approve) => {
            if (
              approve &&
              deploy &&
              !confirm(
                'Publish this release to ' +
                  n.destination +
                  '? This may replace live content and incur charges.',
              )
            )
              return;
            await request('decide', {
              id: run.id,
              node: n.id,
              approve,
              challenge: n.challenge,
              sha: n.sha,
              destination: n.destination,
            });
            await show();
          };
          panel.append(
            row(
              button(deploy ? 'Approve & deploy' : 'Approve', () => decide(true), true),
              button('Reject', () => decide(false)),
            ),
          );
        }
        for (const u of n.usage)
          panel.append(
            note(
              u.model +
                ' · input ' +
                (u.input ?? 'unknown') +
                ' · output ' +
                (u.output ?? 'unknown') +
                ' · estimated USD ' +
                (u.cost ?? 'unknown'),
            ),
          );
        if (n.errors) panel.append(pre(n.errors.join('\n')));
        if (n.output) panel.append(pre(n.output));
        return panel;
      });
      detail.replaceChildren(header, ...panels);
      if (active) timer = setTimeout(() => update().catch(error), 1800);
    }
    update().catch(error);
  }
  function extensions() {
    body.append(note('Bundled tools only. Review permissions before installation. Tools start disabled.'));
    for (const m of data.extensions) {
      const config = input(m.state?.config ?? m.initial);
      const change = async (operation) => {
        if (operation === 'install' && !confirm('Grant ' + m.permissions.join(', ') + ' to ' + m.name + '?'))
          return;
        if (operation === 'remove' && !confirm('Remove this tool and its settings?')) return;
        await request('extension', { id: m.id, operation, permissions: m.permissions, config: config.value });
        await show();
      };
      body.append(
        card(
          m.name + ' · v' + m.version,
          note('API ' + m.api + ' · ' + m.authentication + ' · ' + m.capabilities.join(', ')),
          note('Required permissions · ' + m.permissions.join(', ')),
          ...(m.state
            ? [
                note((m.state.enabled ? 'Enabled' : 'Disabled') + ' · ' + m.state.uses + ' completed calls'),
                field(m.setting, config),
                row(
                  ...['configure', m.state.enabled ? 'disable' : 'enable', 'remove'].map((op) =>
                    button(op, () => change(op)),
                  ),
                ),
              ]
            : [button('Install', () => change('install'))]),
        ),
      );
    }
  }
  function deployment() {
    const release = select(options(data.releases.filter((r) => r.static))),
      target = select(options(data.targets));
    body.append(
      card(
        'Deployment center',
        note('Build → tests → security validation → preview → approval → publish → verify'),
        ...(!data.targets.length
          ? [note('No configured destinations. See README for server configuration.')]
          : !release.value
            ? [note('Generate a static prototype first.')]
            : [
                field('Static release', release),
                field('Destination', target),
                button(
                  'Prepare deployment',
                  async () =>
                    follow(await request('deploy', { release: release.value, target: target.value })),
                  true,
                ),
              ]),
      ),
    );
    for (const run of data.runs)
      for (const d of run.deployments)
        body.append(
          card(
            run.name,
            note((d.destination ?? d.label) + ' · ' + d.status + ' · ' + (d.stage ?? 'Queued')),
            button('Inspect run', () => follow(run)),
          ),
        );
  }
  function templates() {
    for (const t of data.templates) {
      const title = input(),
        summary = input('', null, 'area');
      body.append(
        card(
          t.name + ' · v' + t.version,
          note(t.compatibility + ' · dependencies ' + (t.dependencies.join(', ') || 'none')),
          note(t.files.join(' · ')),
          field('Project name · required', title),
          field('Description · required', summary),
          button('Create project', async () => {
            const p = await request('template', { id: t.id, title: title.value, summary: summary.value });
            location.hash = 'edit/project/' + p.id;
          }),
        ),
      );
    }
  }
  return { open: (section,run) => {if(run)execution=run;return show(tabs.find(name=>name.toLowerCase()===section)??tab);}, close };
}
