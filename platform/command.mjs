import { DatabaseSync } from 'node:sqlite';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import { SpanStatusCode } from '@opentelemetry/api';
import { migrate } from './sqlite.mjs';
import { HttpProblem } from './http.mjs';
import { sanitize } from '../quality/diagnostics.mjs';
import { scanPatch } from '../source-control/publish.mjs';
import { projectId } from '../source-control/git.mjs';

const now = () => new Date().toISOString();
const safe = (value) => sanitize(value, 160);
const scopes = new Set([
  'settings',
  'runs',
  'github',
  'technical',
  'editor',
  'quality',
  'library',
  'workflows',
  'command',
  'orchestration',
  'config',
  'prompts',
]);
const duration = (start, end) =>
  start ? Math.max(0, (end ? +new Date(end) : Date.now()) - Number(new Date(start))) : null;
export function summarize(rows) {
  const sum = (k) => {
    const values = rows.filter((r) => Number.isFinite(r[k]));
    return values.length ? values.reduce((v, r) => v + r[k], 0) : null;
  };
  return {
    requests: rows.length,
    input: sum('input'),
    output: sum('output'),
    cost: sum('cost'),
    priced: rows.filter((r) => r.cost != null).length,
    reported: rows.filter((r) => r.input != null && r.output != null).length,
  };
}
export function scanSnapshot({ files, skipped }) {
  const findings = [];
  let dependencies = 0,
    lock = false,
    manifest = false,
    checked = 0;
  const add = (file, rule) => findings.push({ file: safe(file), rule });
  for (const [file, bytes] of files) {
    if (bytes.includes(0)) continue;
    const source = bytes.toString('utf8');
    checked++;
    const patch = '+++ b/' + file + '\n@@\n+' + source.replaceAll('\n', '\n+');
    for (const finding of scanPatch(patch)) add(file, finding.reason);
    if (/\b(?:eval|Function)\s*\(/.test(source)) add(file, 'Review dynamic code execution');
    if (/\.innerHTML\s*=|dangerouslySetInnerHTML/.test(source)) add(file, 'Review HTML injection sink');
    if (/rejectUnauthorized\s*:\s*false/.test(source)) add(file, 'TLS verification disabled');
    if (file === 'package.json') {
      manifest = true;
      try {
        const p = JSON.parse(source);
        for (const spec of Object.values({ ...p.dependencies, ...p.devDependencies })) {
          dependencies++;
          if (!/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(spec))
            add(file, 'Dependency is not pinned to an exact version');
        }
      } catch {
        add(file, 'Unreadable manifest');
      }
    }
    if (file === 'package-lock.json') {
      lock = true;
      try {
        const pkgs = JSON.parse(source).packages;
        if (!pkgs) throw Error();
        for (const [name, pkg] of Object.entries(pkgs)) {
          if (!name || pkg.link) continue;
          if (!pkg.integrity) add(file, 'Missing integrity · ' + safe(name));
          if (pkg.resolved && !pkg.resolved.startsWith('https://'))
            add(file, 'Non-HTTPS resolution · ' + safe(name));
        }
      } catch {
        add(file, 'Unsupported lockfile or invalid JSON');
      }
    }
  }
  if (manifest && dependencies && !lock) add('package.json', 'Missing npm lockfile');
  return {
    checked,
    skipped: skipped.length,
    dependencies: manifest ? dependencies : null,
    lock,
    total: findings.length,
    findings: findings.slice(0, 100),
    at: now(),
  };
}

export async function auditPackages(raw) {
  const packages = JSON.parse(raw).packages;
  if (!packages || typeof packages !== 'object') throw Error('Use an npm v2 or v3 lockfile.');
  const payload = Object.create(null);
  for (const [path, pkg] of Object.entries(packages)) {
    if (
      !path.includes('node_modules/') ||
      pkg.link ||
      pkg.private ||
      !pkg.resolved?.startsWith('https://registry.npmjs.org/')
    )
      continue;
    const name = pkg.name ?? path.split('node_modules/').at(-1);
    if (
      typeof name !== 'string' ||
      !/^(@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(name) ||
      typeof pkg.version !== 'string' ||
      !/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(pkg.version)
    )
      continue;
    (payload[name] ??= []).push(pkg.version);
  }
  const count = Object.keys(payload).length;
  if (!count) throw Error('No eligible npm registry packages in this lockfile.');
  const response = await fetch('https://registry.npmjs.org/-/npm/v1/security/advisories/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error('npm audit unavailable. No result recorded.');
  const results = await response.json();
  if (!results || typeof results !== 'object' || Array.isArray(results) || results.error)
    throw Error('Invalid npm response.');
  const alerts = Object.entries(results).flatMap(([name, items]) =>
    items.map((a) => ({ package: safe(name), severity: safe(a.severity), number: a.id })),
  );
  return { at: now(), count, total: alerts.length, alerts: alerts.slice(0, 100) };
}
export function createCommand(
  file,
  { settings, sourceControl, quality, orchestration, workflows, library, findRelease, runAutomation, notify=()=>{} },
) {
  const db = new DatabaseSync(file);
  migrate(db, 'Command center', [
    `
 CREATE TABLE spans(at TEXT,trace TEXT,route TEXT,project TEXT,status INTEGER,ms REAL);
 CREATE INDEX spans_project ON spans(project,at);
 CREATE TABLE checks(project TEXT,kind TEXT,data TEXT,PRIMARY KEY(project,kind));
 `,
  ]);
  const insert = db.prepare('INSERT INTO spans VALUES(?,?,?,?,?,?)');
  const processor = {
    onStart() {},
    async shutdown() {},
    async forceFlush() {},
    onEnd(span) {
      const a = span.attributes;
      try {
        const row = insert.run(
          now(),
          span.spanContext().traceId,
          span.name,
          a.project ?? null,
          a.status,
          Math.round((span.duration[0] * 1000 + span.duration[1] / 1e6) * 10) / 10,
        );
        const sequence = Number(row.lastInsertRowid);
        if (sequence % 100 === 0) db.prepare('DELETE FROM spans WHERE rowid<=?').run(sequence - 5000);
      } catch {
        console.error('Local trace persistence failed.');
      }
    },
  };
  const provider = new BasicTracerProvider({ spanProcessors: [processor] });
  const tracer = provider.getTracer('studio.http');
  function observe(req, res) {
    const match = /^\/api\/([^/?]+)(?:\/projects\/([^/?]+))?/.exec(req.url);
    if (!match) return;
    const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? req.method : 'OTHER';
    const span = tracer.startSpan(method + ' /api/' + (scopes.has(match[1]) ? match[1] : 'other'));
    if (projectId.test(match[2])) span.setAttribute('project', match[2]);
    res.once('close', () => {
      const status = res.writableFinished ? res.statusCode : 499;
      span.setAttribute('status', status);
      span.setStatus({ code: status >= 400 ? SpanStatusCode.ERROR : SpanStatusCode.OK });
      span.end();
    });
  }
  const save = (id, kind, data) =>
    db.prepare('INSERT OR REPLACE INTO checks VALUES(?,?,?)').run(id, kind, JSON.stringify(data));
  const busy = new Set();
  async function action(b) {
    const projects = sourceControl.status().projects;
    const p = projects.find((x) => x.id === b.project);
    if (b.project !== undefined && b.project !== '' && !p)
      throw new HttpProblem(404, 'project_missing', 'Choose a working project.');
    const id = p?.id ?? null,
      release = p?.run ?? p?.editorSourceRun ?? null;
    if (b.action !== 'overview') {
      if (!id || !['scan', 'github', 'health', 'npm'].includes(b.action))
        throw Error('Choose a project and supported check.');
      if (busy.has(id)) throw Error('A project check is already running.');
      busy.add(id);
      try {
        if (b.action === 'scan') {
          const snapshot = await sourceControl.captureTestSource(
            id,
            (name) =>
              !/(^|\/)(node_modules|dist|vendor|build)\//.test(name) &&
              /\.(?:[cm]?[jt]sx?|py|rb|php|json|html|vue|env|ya?ml|pem|key|sh|toml|ini|config|properties|sql|go|rs|java)$|(^|\/)\.env\./i.test(
                name,
              ),
          );
          const report={...scanSnapshot(snapshot),head:(await sourceControl.project(id)).head};
          save(id,'scan',report);
          if(report.total>0)notify({type:'SECURITY_WARNING',key:id+':'+(report.head||report.at),resource:'security',resourceId:id,project:id});
        }
        if (b.action === 'npm') {
          if (b.confirm !== true) throw Error('Confirm sharing package names and versions with npm.');
          const raw = await sourceControl.readFile(id, 'package-lock.json').catch(() => null);
          if (!raw) throw Error('No readable package-lock.json in this working project.');
          let report;
          try {
            report = await auditPackages(raw);
          } catch {
            throw Error('Audit unavailable. Check npm access and lockfile v2/v3 registry entries.');
          }
          save(id, 'npm', report);
        }
        if (b.action === 'github') {
          if (!p.remote || b.confirm !== true)
            throw Error('Confirm the GitHub request for a linked repository.');
          let alerts;
          try {
            alerts = await sourceControl.dependabot(id);
          } catch {
            throw Error('Dependabot unavailable. Check repository permissions and feature availability.');
          }
          save(id, 'github', {
            at: now(),
            repo: p.remote.fullName,
            alerts: alerts.map((a) => ({
              number: a.number,
              severity: safe(a.severity),
              package: safe(a.package),
            })),
          });
        }
        if (b.action === 'health') {
          if (!release) throw Error('This project has no linked Studio release.');
          const result = { at: now(), release };
          for (const workflow of ['build', 'tests']) {
            try {
              await runAutomation({ run: release, workflow });
              result[workflow] = 'Passed';
            } catch (e) {
              result[workflow] = e.message.includes('disabled') ? 'Disabled' : 'Failed';
            }
          }
          save(id, 'health', result);
        }
        return { ok: true };
      } finally {
        busy.delete(id);
      }
    }
    const checks = Object.fromEntries(
      db
        .prepare('SELECT kind,data FROM checks WHERE project=?')
        .all(id)
        .map((r) => [r.kind, JSON.parse(String(r.data))]),
    );
    if (checks.github?.repo !== p?.remote?.fullName) delete checks.github;
    if (checks.health?.release !== release) delete checks.health;
    const git = id ? await sourceControl.project(id).catch(() => null) : null;
    const upstream = git?.branches.find((x) => x.remote && x.name === 'origin/' + git.branch);
    const qa = await quality.view(id);
    const tasks = orchestration.activity(id, release);
    const flows = workflows.activity(id, release);
    for (const f of flows) for (const task of f.agents) tasks.push(task);
    const agents = orchestration
      .overview()
      .agents.map(({ id, name, permissions, tools, enabled, routeRole, status }) => ({
        id,
        name: safe(name),
        permissions,
        tools,
        enabled,
        routeRole,
        status,
      }));
    const days = [1, 7, 30, 90].includes(b.days) ? b.days : 7;
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const records = settings
      .ledger(since)
      .filter((r) => !id || r.project === id || (release && r.release === release));
    const projectLabel = (x) => (x ? x.name + ' · ' + x.id.slice(0, 8) : null);
    const rows = records.map((r) => ({
      ...r,
      model: safe(r.model),
      provider: safe(r.provider),
      actor: agents.find((a) => a.id === r.actor)?.name ?? r.actor ?? r.agent,
      project:
        projectLabel(projects.find((x) => x.id === r.project || (r.release && x.run === r.release))) ??
        (r.release ? 'Release ' + r.release.slice(0, 8) : 'Unassigned'),
    }));
    const filtered = rows.filter(
      (r) => (!b.model || r.model === b.model) && (!b.actor || r.actor === b.actor),
    );
    const groups = Object.fromEntries(
      ['model', 'actor', 'project'].map((k) => [
        k,
        Array.from(
          Map.groupBy(filtered, (r) => safe(r[k])),
          ([name, items]) => ({ name, ...summarize(items) }),
        ),
      ]),
    );
    const usage = {
      ...summarize(filtered),
      groups,
      models: [...new Set(rows.map((r) => r.model))],
      actors: [...new Set(rows.map((r) => r.actor))],
      alerts: settings.usage(new URLSearchParams()).alerts,
    };
    const diagnostics = settings.diagnostics(),
      config = settings.view();
    const spans = db
      .prepare('SELECT * FROM spans WHERE (? IS NULL OR project=?) ORDER BY rowid DESC LIMIT 300')
      .all(id, id);
    const events = [];
    for (const q of qa.runs)
      log(q.finished ?? q.started ?? q.created, 'Test', q.mode, q.status, duration(q.started, q.finished));
    function log(at, source, detail, status, ms, trace) {
      if (at)
        events.push({ at: new Date(at).toISOString(), source, detail: safe(detail), status, ms, trace });
    }
    for (const s of spans) log(s.at, 'API', s.route, s.status, s.ms, s.trace);
    for (const e of qa.diagnostics.filter((e) => !id || !e.project || e.project === id))
      log(e.created, e.source, e.message, e.level, null, e.request);
    for (const t of tasks)
      log(
        t.finished ?? t.started ?? t.created,
        'Agent',
        t.name + ' · ' + t.tool,
        t.status,
        duration(t.started, t.finished),
      );
    for (const f of flows) {
      log(f.ended ?? f.started, 'Workflow', f.name, f.status, duration(f.started, f.ended));
      for (const d of f.deployments)
        log(
          d.ended ?? d.started ?? f.started,
          'Deployment',
          d.stage ?? 'Pending',
          d.status,
          duration(d.started, d.ended),
        );
    }
    for (const r of filtered.slice(0, 200))
      log(r.time, 'Model', r.model + ' · ' + r.actor, r.ok ? 'OK' : 'Failed', r.latency);
    const rel = release ? findRelease(release) : null;
    return {
      at: now(),
      projects: projects.map(({ id, name }) => ({ id, name })),
      project: id
        ? {
            id,
            name: p.name,
            branch: git?.branch,
            head: git?.head,
            changes: git?.files.length,
            status: !git ? 'Unavailable' : git.merging ? 'Merging' : git.files.length ? 'Modified' : 'Clean',
            repo: p.remote?.fullName,
            synced: p.synchronizedAt,
            sync: !p.remote
              ? 'Disconnected'
              : !upstream
                ? 'Unknown'
                : upstream.sha === git.head
                  ? 'Matches cached origin'
                  : 'Differs from cached origin',
            release,
            build: rel?.status,
            knowledge: library.counts(id),
          }
        : null,
      checks,
      usage,
      agents,
      events: events.sort((a, b) => b.at.localeCompare(a.at)),
      activeAgents: new Set(tasks.filter((t) => t.status === 'RUNNING').map((t) => t.id)).size,
      running: flows.filter((f) => ['running', 'waiting'].includes(f.status)).length,
      deployment: flows.flatMap((f) => f.deployments).sort((a, b) => (b.started ?? 0) - (a.started ?? 0))[0],
      tests: qa.runs.map((r) => ({
        id: r.id,
        status: r.status,
        at: r.created,
        mode: r.mode,
        passed: r.summary?.passed,
        failed: r.summary?.failed,
      })),
      errors: events
        .filter(
          (e) =>
            e.status === 'error' ||
            e.status === 'Failed' ||
            e.status === 'failed' ||
            e.status === 'FAILED' ||
            e.status >= 400,
        )
        .slice(0, 20),
      backend: {
        uptime: Math.floor(process.uptime()),
        database: diagnostics.database,
        node: diagnostics.node,
      },
      security: {
        ...config.security,
        credentials: config.providers.concat(config.models).filter((x) => x.credential).length,
        policies: config.automation.approvals,
        budget: config.profile.budget,
        audit: diagnostics.audit.map((a) => ({ ...a, action: safe(a.action) })),
      },
    };
  }
  return {
    observe,
    action,
    close() {
      provider.shutdown();
      db.close();
    },
  };
}
