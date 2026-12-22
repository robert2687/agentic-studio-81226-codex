const el = (tag, value = '', cls = '') =>
  Object.assign(document.createElement(tag), { className: cls, textContent: value });
function box(cls, ...items) {
  const d = el('div', '', cls);
  d.append(...items);
  return d;
}
const row = (...items) => box('settings-actions', ...items);
const card = (title, ...items) => box('config-card', el('h3', title), ...items);
const note = (t) => el('p', t, 'config-description');
const link = (text, path) => Object.assign(el('a', text, 'text-link'), { href: '#' + path });
const stamp = (t) => (t ? new Date(t).toLocaleString() : '—');
const money = (n) =>
  n == null
    ? 'Unknown'
    : '$' + n.toLocaleString('en-US', { maximumFractionDigits: 7, minimumFractionDigits: 2 });
const num = (n) => (n == null ? 'Unknown' : n.toLocaleString());
const metrics = (items) =>
  box(
    'cc-metrics',
    ...items.map(([name, value]) => box('cc-stat', el('small', name), el('strong', value ?? 'Unknown'))),
  );
function select(label, values, value, change) {
  const s = el('select');
  for (const [id, title] of values) s.add(new Option(title, id));
  s.value = value;
  s.onchange = () => change(s.value);
  const l = el('label', label, 'config-field');
  l.append(s);
  return l;
}
function table(title, head, rows) {
  const t = el('table'),
    h = el('tr'),
    body = el('tbody'),
    q = el('input');
  q.type = 'search';
  q.placeholder = 'Search ' + title.toLowerCase();
  q.setAttribute('aria-label', q.placeholder);
  t.setAttribute('aria-label', title);
  h.append(...head.map((name) => el('th', name)));
  t.append(h, body);
  const render = () => {
    const results = rows.filter((r) => r.join(' ').toLowerCase().includes(q.value.toLowerCase()));
    body.replaceChildren(
      ...results.map((values) => {
        const tr = el('tr');
        tr.append(...values.map((v) => el('td', v ?? '—')));
        return tr;
      }),
    );
    if (!results.length) {
      const tr = el('tr'),
        cell = el('td', 'No matching records');
      cell.colSpan = head.length;
      tr.append(cell);
      body.append(tr);
    }
  };
  q.oninput = render;
  render();
  return card(title, q, box('cc-scroll', t));
}
const post = (path, b) =>
  fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  });
export async function mountCommand(root, initial) {
  const filters = { project: initial ?? '', days: 7, model: '', actor: '' };
  const status = el('p', '', 'config-live'),
    tools = box('cc-tools'),
    nav = box('orch-tabs'),
    content = box('cc-content');
  status.role = 'status';
  root.replaceChildren(tools, nav, status, content);
  let data,
    tab = 'Overview',
    revision = 0;
  function button(name, fn, primary = false) {
    const b = el('button', name, primary ? 'primary' : 'subtle');
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      try {
        await fn();
      } catch (e) {
        status.textContent = e.message;
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  async function refresh(action = 'overview', confirm = false) {
    const ticket = ++revision;
    status.textContent = 'Checking Studio…';
    try {
      const request = () => post('command', { action, confirm, ...filters });
      let res = await request();
      if (res.status === 401 && action === 'overview' && (await post('settings/session', {})).ok)
        res = await request();
      const value = await res.json();
      if (ticket !== revision) return;
      if (!res.ok) throw Error(value.error);
      if (action !== 'overview') return refresh();
      data = value;
      render();
    } catch (e) {
      if (ticket === revision) {
        status.textContent = e.message;
        if (!data || action === 'overview') {
          content.replaceChildren();
          nav.replaceChildren();
          tools.replaceChildren(
            button('Retry', () => refresh()),
            link('Workspace', 'command'),
            link('Settings', 'settings'),
          );
        }
      }
    }
  }
  function render() {
    const { project: p, projects, checks, usage: u, security: s, backend, tests, errors } = data;
    const pid = p ? '/' + p.id : '';
    const reset = () => {
      filters.model = '';
      filters.actor = '';
    };
    tools.replaceChildren(
      select('Scope', [['', 'Workspace'], ...projects.map((x) => [x.id, x.name])], filters.project, (v) => {
        filters.project = v;
        reset();
        content.replaceChildren();
        nav.replaceChildren();
        history.replaceState(null, '', '#command' + (v ? '/' + v : ''));
        refresh();
      }),
      button('Refresh', () => refresh()),
      link('Compare models', 'library/lab' + pid),
    );
    nav.replaceChildren(
      ...['Overview', 'Health', 'Security', 'Events', 'Usage'].map((name) =>
        button(
          name,
          () => {
            tab = name;
            render();
          },
          name === tab,
        ),
      ),
    );
    status.textContent =
      'Snapshot · ' +
      stamp(data.at) +
      ' · ' +
      backend.node +
      ' · Settings DB ' +
      backend.database +
      ' · uptime ' +
      backend.uptime +
      ' s';
    content.replaceChildren();
    const events = (title, rows) =>
      table(
        title,
        ['Time', 'Service', 'Event', 'Status', 'Duration', 'Trace / request'],
        rows.map((r) => [
          stamp(r.at),
          r.source,
          r.detail,
          r.status,
          r.ms == null ? '—' : r.ms + ' ms',
          r.trace,
        ]),
      );
    const usageCards = () =>
      metrics([
        ['Requests', u.requests],
        ['Input tokens', num(u.input)],
        ['Output tokens', num(u.output)],
        ['Est. cost', money(u.cost)],
      ]);
    const coverage = () =>
      note(
        u.reported +
          ' / ' +
          u.requests +
          ' requests report both token counts · ' +
          u.priced +
          ' priced. Totals include available measurements only. Estimates can use provider pricing and approximate sizes.',
      );
    const alerts = u.alerts.map((x) =>
      el(
        'p',
        'Workspace budget · ' + x.label + ' ' + money(x.spent) + ' of ' + money(x.limit),
        'config-warning',
      ),
    );
    const scoped = () =>
      note('Select a working project above for project diagnostics, release checks and source auditing.');
    if (tab === 'Overview') {
      content.append(
        card(
          p?.name ?? 'Workspace',
          p
            ? note(
                [
                  p.status,
                  p.branch,
                  p.head?.slice(0, 10) ?? 'No commit',
                  p.changes == null ? '' : p.changes + ' changed files',
                ].join(' · '),
              )
            : note(projects.length + ' working projects · Select a project to see its version and health.'),
          metrics([
            ['Active agents', data.activeAgents],
            ['Running or waiting', data.running],
            ['Recent errors', errors.length === 20 ? '20+' : errors.length],
            ['Latest deployment', data.deployment?.status ?? 'No records'],
            ...(p
              ? [
                  ['GitHub', p.sync],
                  ['Latest test', tests[0]?.status ?? 'Not run'],
                  ['Release', p.build ?? 'Unlinked'],
                  ['Knowledge documents', p.knowledge.documents],
                ]
              : []),
          ]),
          row(
            link('Agents', 'orchestration'),
            link('Workflows & deployment', 'workflows'),
            link('Tests', 'quality' + pid),
            link('GitHub', 'settings/github'),
            ...(p
              ? [link('Editor', 'edit/project' + pid), link('Knowledge', 'library/knowledge' + pid)]
              : []),
          ),
        ),
        card(
          'AI usage · ' + filters.days + ' days' + (filters.actor || filters.model ? ' · filtered' : ''),
          usageCards(),
          coverage(),
          ...alerts,
          button('Usage details', () => {
            tab = 'Usage';
            render();
          }),
        ),
        events('Recent errors', errors),
      );
    }
    if (tab === 'Health') {
      if (!p) return content.append(scoped());
      const health = checks.health;
      content.append(
        card(
          'Working copy',
          metrics([
            ['Status', p.status],
            ['Git version', p.head?.slice(0, 10) ?? 'No commit'],
            ['GitHub sync', p.sync],
            ['Last scan', checks.scan ? checks.scan.total + ' findings' : 'Not scanned'],
          ]),
          note((p.repo ?? 'No repository') + ' · last recorded sync ' + stamp(p.synced)),
          row(
            link('GitHub', 'settings/github'),
            link('Technical Studio', 'technical' + pid),
            link('Test project', 'quality' + pid),
          ),
        ),
        card(
          'Linked release',
          note(p.release ?? 'No linked build. Working copy checks are separate.'),
          ...(p.release
            ? [
                metrics([
                  ['Generation', p.build],
                  ['Build validation', health?.build ?? 'Not run'],
                  ['Release tests', health?.tests ?? 'Not run'],
                ]),
                note('Checked ' + stamp(health?.at)),
                button('Run release checks', () => refresh('health'), true),
              ]
            : []),
        ),
        card(
          'Deployment',
          note(
            data.deployment
              ? [data.deployment.status, data.deployment.stage, stamp(data.deployment.ended)].join(' · ')
              : 'No deployment records',
          ),
          link('Inspect runs', 'workflows'),
        ),
        table(
          'Test history',
          ['Started', 'Mode', 'Status', 'Passed', 'Failed', 'Run'],
          tests.map((t) => [stamp(t.at), t.mode, t.status, t.passed, t.failed, t.id]),
        ),
        events(
          'Runtime diagnostics',
          data.events.filter((e) => ['frontend', 'preview', 'backend'].includes(e.source)),
        ),
      );
    }
    if (tab === 'Security') {
      const { scan, github, npm } = checks;
      content.append(
        card(
          'Workspace protection',
          metrics([
            ['Settings password', s.passwordRequired ? 'Required' : 'Not configured'],
            ['Encryption key', s.encryptionReady ? 'Available' : 'Unavailable'],
            ['Stored model credentials', s.credentials],
          ]),
          note(
            'Approval policies · ' +
              Object.entries(s.policies)
                .map(([k, v]) => k + ' ' + (v ? 'required' : 'optional'))
                .join(' · '),
          ),
          note('Workflow publication always requires separate approval.'),
          row(link('Edit policies', 'settings/automation'), link('Credentials', 'settings/security')),
        ),
      );
      if (p) {
        content.append(
          card(
            'Project security',
            note(
              'Local scan covers supported Git-listed text files, up to 1,000 paths. It checks credentials, risky code patterns and npm dependency integrity. Findings require review.',
            ),
            row(
              button('Scan source', () => refresh('scan'), true),
              button(
                'Audit npm packages',
                () =>
                  confirm(
                    'Send eligible package names and versions from package-lock.json to registry.npmjs.org?',
                  ) && refresh('npm', true),
              ),
              ...(p.repo
                ? [
                    button(
                      'Check Dependabot',
                      () =>
                        confirm('Read open alerts from GitHub for ' + p.repo + '?') &&
                        refresh('github', true),
                    ),
                  ]
                : []),
            ),
            ...(scan
              ? [
                  note(
                    stamp(scan.at) +
                      ' · ' +
                      scan.checked +
                      ' files · ' +
                      scan.skipped +
                      ' skipped · ' +
                      (scan.dependencies ?? 'Unknown') +
                      ' direct dependencies · ' +
                      scan.total +
                      ' findings. Results reflect the scanned snapshot.',
                  ),
                ]
              : []),
          ),
        );
        if (scan)
          content.append(
            table(
              'Source findings',
              ['File', 'Review'],
              scan.findings.map((x) => [x.file, x.rule]),
            ),
          );
        for (const [name, report] of [
          ['npm', npm],
          ['Dependabot', github],
        ])
          if (report)
            content.append(
              table(
                name + ' · ' + stamp(report.at) + ' · first 100 alerts',
                ['Package', 'Severity', 'Advisory / alert'],
                report.alerts.map((x) => [x.package, x.severity, x.number]),
              ),
            );
      } else content.append(scoped());
      content.append(
        table(
          'Workspace agent permissions',
          ['Agent', 'Role', 'Enabled', 'Tools', 'Context'],
          data.agents.map((a) => [
            a.name,
            a.routeRole,
            a.enabled ? 'Yes' : 'No',
            a.tools.join(', '),
            a.permissions.join(', ') || 'None',
          ]),
        ),
        link('Manage agents', 'orchestration'),
        table(
          'Workspace security log',
          ['Time', 'Scope', 'Operation', 'HTTP'],
          s.audit.map((a) => [stamp(a.time), a.scope, a.action, a.status]),
        ),
      );
    }
    if (tab === 'Events')
      content.append(
        note(
          'Recent API traces, application diagnostics, agent tasks, workflows and model calls. Request bodies and headers are excluded.',
        ),
        events('Diagnostic events', data.events),
      );
    if (tab === 'Usage') {
      const filter = (label, key, items) =>
        select(label, [['', 'All'], ...items.map((i) => [i, i])], filters[key], (v) => {
          filters[key] = v;
          refresh();
        });
      content.append(
        card(
          'Model usage',
          row(
            select(
              'Lookback',
              [1, 7, 30, 90].map((d) => [d, d + ' days']),
              filters.days,
              (v) => {
                filters.days = Number(v);
                reset();
                refresh();
              },
            ),
            filter('Model', 'model', u.models),
            filter('Agent or role', 'actor', u.actors),
          ),
          usageCards(),
          coverage(),
          ...alerts,
          note(
            'Workspace budget · daily ' +
              money(s.budget.daily) +
              ' · monthly ' +
              money(s.budget.monthly) +
              ' · warning at ' +
              (s.budget.threshold ?? 80) +
              '%',
          ),
          row(link('Set thresholds', 'settings/usage'), link('Model registry', 'settings/models')),
        ),
      );
      for (const [key, items] of Object.entries(u.groups))
        content.append(
          table(
            'By ' + (key === 'actor' ? 'agent or role' : key),
            ['Name', 'Requests', 'Input', 'Output', 'Est. USD', 'Both counts', 'Priced'],
            items.map((x) => [
              x.name,
              x.requests,
              num(x.input),
              num(x.output),
              money(x.cost),
              x.reported,
              x.priced,
            ]),
          ),
        );
    }
  }
  await refresh();
}
