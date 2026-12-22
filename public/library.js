const el = (tag, content = '', cls = '') =>
  Object.assign(document.createElement(tag), { textContent: content, className: cls });
function box(cls, ...children) {
  const d = el('div', '', cls);
  d.append(...children);
  return d;
}
const row = (...kids) => box('settings-actions', ...kids);
const card = (title, ...kids) => box('config-card', el('h3', title), ...kids);
const note = (t) => el('p', t, 'config-description');
const pre = (t) => el('pre', t, 'orch-result');
function field(title, input) {
  const label = el('label', title);
  label.append(input);
  return label;
}
function input(value = '', lines = 0) {
  const x = el(lines ? 'textarea' : 'input');
  x.value = value;
  if (lines) x.rows = lines;
  return x;
}
function select(items, value) {
  const x = el('select');
  for (const [id, title] of items) x.add(new Option(title, id));
  if (value != null) x.value = value;
  return x;
}
const post = (path, b) =>
  fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  });
export async function mountLibrary(root, builtins, initial={}) {
  let scope = initial.scope??'',
    tab = initial.tab??'Prompts',
    data,
    agentId = '',
    promptId = '',
    revision = 0;
  const message = el('p', '', 'config-live'),
    body = el('div'),
    nav = el('div', '', 'orch-tabs'),
    header = el('div');
  message.role = 'status';
  root.replaceChildren(header, nav, message, body);
  async function api(action, params = {}) {
    const requested = scope;
    const res = await post('library', { scope, action, ...params });
    const result = await res.json();
    if (requested !== scope) throw Error('Project changed.');
    if (!res.ok) throw Object.assign(Error(result.error), { status: res.status });
    return result;
  }
  function guard(fn) {
    return async (event) => {
      const rev = revision;
      message.textContent = '';
      try {
        await fn(event);
      } catch (e) {
        if (rev === revision) {
          message.textContent = e.message;
          message.scrollIntoView({ block: 'nearest' });
        }
      }
    };
  }
  function button(label, fn, primary = false) {
    const x = el('button', label, primary ? 'primary' : 'subtle');
    x.type = 'button';
    x.onclick = guard(async () => {
      x.disabled = true;
      try {
        await fn();
      } finally {
        x.disabled = false;
      }
    });
    return x;
  }
  async function refresh(status = '') {
    const rev = ++revision;
    const fresh = await api('overview');
    if (rev !== revision) return;
    data = fresh;
    const project = select(
      [['', 'Global · no knowledge'], ...data.projects.map((p) => [p.id, p.name])],
      scope,
    );
    project.onchange = guard(async () => {
      scope = project.value;
      body.replaceChildren();
      nav.replaceChildren();
      await refresh();
    });
    header.replaceChildren(field('Working project', project));
    draw();
    message.textContent = status;
  }
  function draw() {
    message.textContent = '';
    body.replaceChildren();
    nav.replaceChildren(
      ...['Prompts', 'Knowledge', 'Assignments', 'Test lab'].map((t) =>
        button(
          t === 'Knowledge' ? 'Project Memory' : t,
          () => {
            tab = t;
            draw();
          },
          tab === t,
        ),
      ),
    );
    if (tab === 'Prompts') return catalog(false);
    if (tab === 'Knowledge')
      return scope
        ? catalog(true)
        : body.append(
            note('Choose a working project above. Create one in the Application Editor if needed.'),
          );
    if (tab === 'Assignments') return assignments();
    lab();
  }
  function catalog(doc) {
    const query = input(),
      list = el('div'),
      items = doc ? data.documents : data.prompts;
    const category = select([['', 'All categories'], ...data.categories.map(c => [c,c])]);
    const status = d => d.review ?? 'legacy';
    const review = select([['', 'All review states'], ...['legacy','manual','unverified','reviewed'].map(r => [r,r])]);
    function usage(item) {
      const pins = data.assignments.flatMap(a => a.documents.filter(d => d.id === item.id).map(d => {
        const agent = data.agents.find(x => x.id === a.id);
        const blocked = !agent?.permissions.includes('receiveContext') || item.review === 'unverified';
        return (agent?.name ?? a.id) + ' · v' + d.version + (blocked ? ' (blocked)' : '');
      }));
      return note(pins.length ? 'Pinned by ' + pins.join(', ') : 'No agent assignments');
    }
    const display = (rows) =>
      list.replaceChildren(
        ...(!rows.length && items.length ? [note('No matching entries.')] : []),
        ...rows.map((item) =>
          card(
            item.name + ' · v' + item.version,
            note(doc ? item.category + ' · ' + item.source : item.description),
            ...(doc ? [note((item.origin ?? 'Unknown origin') + ' · ' + status(item)), usage(item)] : []),
            note(
              doc ? (item.excerpt ?? item.content.slice(0, 160)) : item.tags.map((t) => '#' + t).join(' '),
            ),
            row(
              button('Edit', () => edit(item, doc)),
              button('Versions', () => history(item, doc)),
              ...(!doc
                ? [
                    button('Duplicate', () =>
                      edit({ ...item, id: undefined, version: undefined, name: item.name + ' copy' }, false),
                    ),
                    button('Test', () => {
                      promptId = item.id;
                      tab = 'Test lab';
                      draw();
                    }),
                  ]
                : []),
              button('Delete', async () => {
                if (confirm('Delete ' + item.name + '?')) {
                  await api('delete', {
                    kind: doc ? 'document' : 'prompt',
                    id: item.id,
                    version: item.version,
                  });
                  await refresh('Deleted.');
                }
              }),
            ),
          ),
        ),
      );
    const search = async () => {
      const q = query.value.trim().toLowerCase();
      const matches = !q
        ? items
        : doc
          ? await api('search', { query: q })
          : items.filter((x) =>
              [x.name, x.description, x.content, ...x.tags].join(' ').toLowerCase().includes(q),
            );
      if (q === query.value.trim().toLowerCase()) display(matches.filter(d =>
        (!category.value || d.category === category.value) && (!review.value || status(d) === review.value)
      ));
    };
    query.oninput = category.onchange = review.onchange = guard(search);
    if (doc) body.append(card('Project Memory',
      note(items.length + ' entries · ' + items.filter(d => d.review === 'unverified').length + ' unverified'),
      note('Search by title or content. Assign relevant versions in Assignments. Unverified entries are private to the local workspace. Legacy entries retain their original sharing rules.'),
      row(field('Category', category), field('Review state', review))));
    body.append(
      row(
        field(doc ? 'Search indexed documents' : 'Search names, tags and content', query),
        button(doc ? 'New memory' : 'New prompt', () => edit({}, doc), true),
      ),
    );
    if (!doc) {
      const source = select(builtins.map((x) => [x, x]));
      body.append(
        row(
          source,
          button('Copy built-in', async () => {
            const res = await fetch('/api/prompts/' + source.value);
            if (!res.ok) throw Error('Cannot read built-in.');
            edit({ name: source.value, content: (await res.json()).content }, false);
          }),
        ),
      );
    }
    body.append(list);
    display(items);
    if (!items.length)
      list.append(
        note(
          doc
            ? 'Add project documentation or a decision to begin.'
            : 'Create a reusable template or copy a built-in prompt.',
        ),
      );
  }
  function edit(item, doc) {
    const origin = select([['user','User'],['agent','AI-generated']], item.origin);
    const approved = input();
    approved.type = 'checkbox';
    const name = input(item.name),
      description = input(item.description),
      tags = input(item.tags?.join(', ')),
      content = input(item.content, 14),
      source = input(item.source),
      category = select(
        data.categories.map((t) => [t, t]),
        item.category,
      );
    body.replaceChildren(
      card(
        item.id ? 'Edit version ' + item.version : doc ? 'New memory' : 'New prompt',
        field('Name', name),
        ...(doc
          ? [field('Category', category), field('Source · path, URL or citation', source),
             field('Origin', origin), field('I reviewed this version for agent use', approved),
             note('Saving without review blocks all assignments using this entry. Do not include secrets.')]
          : [
              field('Description', description),
              field('Tags · comma separated', tags),
              note(
                'Required placeholders include {{project_name}}, {{project_description}}, {{selected_files}}, {{agent_role}}, {{task_description}}, {{model_name}} or your own names.',
              ),
            ]),
        field('Content', content),
        row(
          button(
            'Save version',
            async () => {
              await api('save', {
                kind: doc ? 'document' : 'prompt',
                id: item.id,
                version: item.version,
                name: name.value,
                description: description.value,
                tags: tags.value,
                content: content.value,
                source: source.value,
                category: category.value,
                ...(doc ? {origin:origin.value, review:approved.checked ? 'reviewed' : 'unverified', confirm:approved.checked} : {}),
              });
              await refresh('Version saved.');
            },
            true,
          ),
          button('Cancel', draw),
        ),
      ),
    );
  }
  async function history(item, doc) {
    const kind = doc ? 'document' : 'prompt',
      versions = await api('history', { kind, id: item.id });
    const choices = versions.map((x) => [
      x.version,
      'v' + x.version + ' · ' + new Date(x.updated).toLocaleString(),
    ]);
    const from = select(choices, versions[1]?.version),
      to = select(choices),
      out = el('div');
    async function compare() {
      const parts = await api('compare', { id: item.id, from: +from.value, to: +to.value });
      out.replaceChildren(
        ...parts.map((x) =>
          el(
            'pre',
            (x.added ? '+ ' : x.removed ? '− ' : '  ') + x.value,
            x.added ? 'lib-add' : x.removed ? 'lib-remove' : '',
          ),
        ),
      );
    }
    body.replaceChildren(
      card(
        item.name,
        note(item.id + ' · Created ' + new Date(item.created).toLocaleString()),
        button('Back', draw),
        ...(!doc ? [row(field('From', from), field('To', to), button('Compare content', compare)), out] : []),
      ),
      ...versions.map((v) =>
        card(
          'Version ' + v.version + ' · ' + v.name,
          note(v.updated),
          note(doc ? v.category + ' · ' + v.source + ' · ' + (v.review ?? 'legacy') : v.description + ' · ' + v.tags.join(', ')),
          pre(v.content),
          button('Restore as new version', async () => {
            if (doc && !confirm('Restore as an unverified version? Agent access will pause until reviewed.')) return;
            await api('restore', { kind, id: item.id, restore: v.version, version: item.version });
            await refresh('Version restored.');
          }),
        ),
      ),
    );
  }
  function context(saved = {}) {
    const budget = input(saved.budget ?? 4096);
    budget.type = 'number';
    budget.min = '1';
    const checks = data.documents.map((d) => {
      const x = input();
      x.type = 'checkbox';
      x.disabled = d.review === 'unverified';
      x.checked = !x.disabled && !!saved.documents?.some((ref) => ref.id === d.id);
      return { x, d };
    });
    const read = () => ({
      budget: +budget.value,
      documents: checks.filter((c) => c.x.checked).map(({ d }) => ({ id: d.id, version: d.version })),
    });
    const output = el('div');
    const panel = card(
      'Knowledge context',
      note(
        'Selections use current document versions. The budget counts one token per UTF-8 byte as a conservative estimate. Over-budget documents are skipped in preview and block submission.',
      ),
      field('Knowledge token budget', budget),
      ...checks.map(({ x, d }) => field((x.disabled ? 'Unverified · ' : '') + d.name + ' · v' + d.version + ' · ' + d.source, x)),
      button('Preview context', async () => {
        const result = await api('preview', read());
        output.replaceChildren(
          note(result.bytes + ' / ' + result.budget + ' estimated tokens'),
          el(
            'strong',
            result.omitted.length ? 'Excluded: ' + result.omitted.join(', ') : 'All selected documents fit.',
          ),
          ...result.sources.map((d) => pre(JSON.stringify(d, null, 2))),
        );
      }),
      output,
    );
    panel.oninput = () => output.replaceChildren();
    return { panel, read };
  }
  function variables(parent, prompts, saved = {}, assignment = false) {
    const names = new Set(prompts.flatMap((p) => p?.variables ?? []));
    for (const key of [
      'model_name',
      ...(scope ? ['project_name'] : []),
      ...(assignment ? ['agent_role', 'task_description'] : []),
    ])
      names.delete(key);
    const fields = [...names].map((key) => [key, input(saved[key], 2)]);
    parent.replaceChildren(...fields.map(([key, x]) => field(key + ' · required', x)));
    return () => Object.fromEntries(fields.map(([key, x]) => [key, x.value]));
  }
  const promptChoices = () => data.prompts.map((p) => [p.id, p.name + ' · v' + p.version]);
  const find = (id) => data.prompts.find((p) => p.id === id);
  function assignments() {
    if (!data.agents.length) return body.append(note('Create a model agent in Agent Orchestration first.'));
    const agent = select(
      data.agents.map((a) => [a.id, a.name]),
      data.agents.some((a) => a.id === agentId) ? agentId : undefined,
    );
    agentId = agent.value;
    agent.onchange = () => {
      agentId = agent.value;
      draw();
    };
    const a = data.assignments.find((x) => x.id === agentId) ?? {};
    const ctx = context(a),
      vars = el('div'),
      log = el('div');
    const controls = data.slots.map((slot) => [
      slot,
      select([['', 'None'], ...promptChoices()], a.prompts?.find((r) => r.slot === slot)?.id),
    ]);
    let read;
    function update() {
      read = variables(
        vars,
        controls.map(([, x]) => find(x.value)),
        read?.() ?? a.values,
        true,
      );
    }
    for (const [, x] of controls) x.onchange = update;
    update();
    body.append(
      card(
        'Agent assignment · ' + (a.version ? 'v' + a.version : 'Unassigned'),
        field('Agent', agent),
        ...(a.version
          ? [
              note(
                'Active prompts · ' +
                  (a.prompts.map((r) => r.slot + ' → ' + find(r.id)?.name + ' v' + r.version).join(' · ') ||
                    'None'),
              ),
              note(
                'Active documents · ' +
                  (a.documents
                    .map((r) => data.documents.find((d) => d.id === r.id)?.name + ' v' + r.version)
                    .join(' · ') || 'None'),
              ),
            ]
          : []),
        note(
          'Saving pins the latest selected versions. Global instructions apply to unscoped model tasks. Choose the project in Agent Orchestration to use its assignment instead. Selected knowledge is sent to the agent’s model.',
        ),
        ...controls.map(([slot, x]) => field(slot, x)),
        vars,
      ),
      ...(scope ? [ctx.panel] : []),
      row(
        button(
          'Save assignment',
          async () => {
            const slots = Object.fromEntries(
              controls
                .filter(([, x]) => x.value)
                .map(([slot, x]) => [slot, { id: x.value, version: find(x.value).version }]),
            );
            await api('assign', { id: agentId, version: a.version, slots, values: read(), ...ctx.read() });
            await refresh('Assignment saved.');
          },
          true,
        ),
        button('Assignment history', async () => {
          const versions = a.version ? await api('history', { kind: 'assignment', id: agentId }) : [];
          if (!versions.length) return log.replaceChildren(note('No assignments yet.'));
          log.replaceChildren(...versions.map((v) => pre(JSON.stringify(v, null, 2))));
        }),
      ),
      log,
    );
  }
  function lab() {
    if (!data.prompts.length) return body.append(note('Save a prompt before testing.'));
    const prompt = select(promptChoices(), find(promptId)?.id);
    promptId = prompt.value;
    prompt.onchange = () => {
      promptId = prompt.value;
      draw();
    };
    const vars = el('div'),
      read = variables(vars, [find(promptId)]),
      ctx = context(),
      expected = input(),
      criterion=select([['contains','Contains'],['equals','Exact match'],['excludes','Excludes'],['json','Valid JSON']]),
      results = box('lib-results');
    const models = Object.entries(data.models)
      .filter(([id]) => id.startsWith('model:'))
      .map(([id, m]) => {
        const x = input();
        x.type = 'checkbox';
        return { id, name: m.name, x };
      });
    function result(t) {
      const u = t.usage ?? {};
      return card(
        t.model + ' · v' + t.version,
        note(t.time + ' · ' + t.selection + ' · comparison ' + t.comparison?.slice(0, 8)),
        note(
          t.ms +
            ' ms · input ' +
            (u.input ?? 'unknown') +
            ' · output ' +
            (u.output ?? 'unknown') +
            ' · estimated USD ' +
            (u.cost ?? 'unknown'),
        ),
        note(
          t.error
            ? 'Failed'
            : t.criterion ? (t.passed==null?'No evaluation':(t.passed?'Pass':'Fail')+' · '+t.criterion+' '+t.expected) : t.contains == null
              ? 'No evaluation'
              : 'Exact phrase ' + (t.contains ? 'found' : 'absent') + ' · ' + t.expected,
        ),
        pre(t.error ?? t.response),
        ...t.documents.map((d) => note(d.source + ' · ' + d.id + ' v' + d.version)),
      );
    }
    results.append(...data.trials.filter((t) => t.id === promptId).map(result));
    body.append(
      card(
        'Compare models',
        field('Prompt', prompt),
        vars,
        field('Objective check',criterion),field('Expected text · case sensitive', expected),
        note('All candidates receive identical input. {{model_name}} becomes “candidate model”.'),
        ...models.map((m) => field(m.name, m.x)),
        note(
          models.length
            ? 'Responses are AI-generated. Timing and phrase checks are objective. Tokens are provider-reported.'
            : 'Enable a model in Settings first.',
        ),
      ),
      ...(scope ? [ctx.panel] : []),
      button(
        'Run comparison',
        async () => {
          const chosen = models.filter((m) => m.x.checked);
          if (!chosen.length) throw Error('Select at least one model.');
          const payload = {
            scope,
            comparison: crypto.randomUUID(),
            id: prompt.value,
            version: find(prompt.value).version,
            values: read(),
            criterion:criterion.value,expected: expected.value,
            ...ctx.read(),
            confirm: true,
          };
          if (
            !confirm(
              'Send this prompt and ' +
                payload.documents.length +
                ' selected documents to ' +
                chosen.map((m) => m.name).join(', ') +
                '? Provider charges may apply.',
            )
          )
            return;
          for (const m of chosen) {
            if (scope !== payload.scope) return;
            const t = await api('test', { ...payload, model: m.id });
            data.trials.unshift(t);
            results.prepend(result(t));
          }
        },
        true,
      ),
      results,
    );
  }
  try {
    await refresh();
  } catch (error) {
    if (error.status !== 401) throw error;
    if (!(await post('settings/session', {})).ok) throw Error('Sign in through Settings to use the library.');
    await refresh();
  }
}
