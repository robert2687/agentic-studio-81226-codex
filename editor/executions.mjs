import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { sanitize } from '../quality/diagnostics.mjs';

export function executions(db) {
  db.exec(`
    UPDATE assistant_jobs SET status='FAILED',error='Studio restarted. Inspect the working copy before retrying.'
      WHERE status IN ('QUEUED','RUNNING','PLANNING','VALIDATING') OR
        (status='WAITING_APPROVAL' AND NOT EXISTS (SELECT 1 FROM assistant_approvals a WHERE a.id=assistant_jobs.proposal AND a.status='PENDING'));
  `);
  const scope = new AsyncLocalStorage(),
    active = new Map(),
    partial = new Map();
  function expire(project) {
    db.prepare(
      "UPDATE assistant_jobs SET status='CANCELLED',error='Approval expired' WHERE project=? AND status='WAITING_APPROVAL' AND updated<?",
    ).run(project, Date.now() - 1800000);
  }
  const current = () => scope.getStore() ?? {};
  function thread(project, id = 'main') {
    if (
      id !== 'main' &&
      !db.prepare('SELECT 1 FROM assistant_threads WHERE project=? AND id=?').get(project, id)
    )
      throw Error('Conversation unavailable.');
    return id;
  }
  function threads(project, { operation = 'list', id = 'main', title, query = '' } = {}) {
    const now = Date.now();
    expire(project);
    db.prepare("INSERT OR IGNORE INTO assistant_threads VALUES (?,'main','Main',?,?)").run(project, now, now);
    thread(project, id);
    if (['rename', 'new'].includes(operation)) {
      const name = sanitize(title, 80);
      if (!name) throw Error('Enter a conversation title.');
      if (operation === 'new') {
        if (db.prepare('SELECT count(*) AS n FROM assistant_threads WHERE project=?').get(project).n >= 50)
          throw Error('Conversation limit reached.');
        id = randomUUID();
        db.prepare('INSERT INTO assistant_threads VALUES (?,?,?,?,?)').run(project, id, name, now, now);
      } else
        db.prepare('UPDATE assistant_threads SET title=?,updated=? WHERE project=? AND id=?').run(
          name,
          now,
          project,
          id,
        );
    } else if (operation === 'delete') {
      if (id === 'main') throw Error('Use Clear chat for the main conversation.');
      if (
        db
          .prepare(
            "SELECT 1 FROM assistant_jobs WHERE project=? AND conversation=? AND status NOT IN ('COMPLETED','FAILED','CANCELLED')",
          )
          .get(project, id)
      )
        throw Error('Finish this conversation’s pending tasks first.');
      db.prepare(
        "UPDATE assistant_approvals SET status='REJECTED',payload=NULL,updated=? WHERE project=? AND conversation=? AND status='PENDING'",
      ).run(now, project, id);
      db.prepare('DELETE FROM assistant_messages WHERE project=? AND conversation=?').run(project, id);
      db.prepare('DELETE FROM assistant_threads WHERE project=? AND id=?').run(project, id);
      id = 'main';
    } else if (operation !== 'list') throw Error('Unknown conversation operation.');
    const key = '%' + sanitize(query, 80) + '%';
    return {
      id,
      items: db
        .prepare(
          'SELECT * FROM assistant_threads WHERE project=? AND (title LIKE ? OR id IN (SELECT conversation FROM assistant_messages WHERE project=? AND content LIKE ?)) ORDER BY updated DESC',
        )
        .all(project, key, project, key),
    };
  }
  const lookup = (project, id) =>
    db.prepare('SELECT * FROM assistant_jobs WHERE project=? AND id=?').get(project, id);
  function event(project, id, name, data) {
    if (name === 'message.delta') {
      partial.set(id, data.text);
      return;
    }
    db.prepare('INSERT INTO assistant_events(project,job,event,data) VALUES (?,?,?,?)').run(
      project,
      id,
      name,
      JSON.stringify(data),
    );
  }
  function state(project, id, status, error = '', proposal = null, summary = '') {
    db.prepare(
      'UPDATE assistant_jobs SET status=?,updated=?,error=?,proposal=?,summary=? WHERE project=? AND id=?',
    ).run(status, Date.now(), sanitize(error, 600), proposal, sanitize(summary, 500), project, id);
    event(project, id, 'execution.status', { status });
    if (['FAILED', 'COMPLETED', 'CANCELLED'].includes(status))
      event(project, id, 'execution.' + status.toLowerCase(), { status, error: sanitize(error, 600) });
  }
  function decide(project, proposal, status, report) {
    const row = db
      .prepare(
        "SELECT * FROM assistant_jobs WHERE project=? AND proposal=? AND status IN ('WAITING_APPROVAL','VALIDATING')",
      )
      .get(project, proposal);
    if (!row) return;
    event(project, row.id, 'approval.decision', { status });
    state(project, row.id, status, '', status === 'VALIDATING' ? proposal : null, report);
    return row.conversation;
  }
  async function run(project, body, tool, timeout, operation) {
    const conversation = thread(project, body.conversation);
    const id = body.execution ?? randomUUID(),
      now = Date.now();
    if (typeof id !== 'string' || !/^([a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(id))
      throw Error('Invalid execution ID.');
    if (
      active.size >= 8 ||
      db
        .prepare('SELECT count(*) AS n FROM assistant_jobs WHERE project=? AND created>?')
        .get(project, now - 60000).n >= 60
    )
      throw Object.assign(Error('Too many requests. Retry in a minute.'), { status: 429 });
    if (
      !db
        .prepare("INSERT OR IGNORE INTO assistant_jobs VALUES (?,?,?,'local',?,?,?,'QUEUED',?,?,'',NULL,'')")
        .run(id, project, conversation, tool, body.mode, sanitize(body.model, 140), now, now).changes
    )
      throw Object.assign(Error('Execution ID already used.'), { status: 409 });
    db.prepare(
      "DELETE FROM assistant_jobs WHERE project=? AND updated<? AND status IN ('COMPLETED','FAILED','CANCELLED') AND NOT EXISTS (SELECT 1 FROM assistant_events WHERE job=assistant_jobs.id)",
    ).run(project, now - 90 * 86400000);
    db.prepare(
      "DELETE FROM assistant_events WHERE project=? AND job IN (SELECT id FROM assistant_jobs WHERE project=? AND updated<? AND status IN ('COMPLETED','FAILED','CANCELLED'))",
    ).run(project, project, now - 86400000);
    event(project, id, 'execution.status', { status: 'QUEUED' });
    event(project, id, 'tool.started', { tool, execution: id });
    const control = new AbortController();
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(timeout)]);
    active.set(id, control);
    state(project, id, body.mode === 'agent' && tool === 'editor.propose_patch' ? 'PLANNING' : 'RUNNING');
    try {
      const result = await scope.run(
        {
          id,
          conversation,
          signal,
          emit: (name, data) => event(project, id, name, data),
          step: (s) => state(project, id, s),
        },
        operation,
      );
      if (tool === 'tests.run' && lookup(project, id).status === 'RUNNING') {
        state(project, id, 'RUNNING', '', null, result.id);
        return { ...result, execution: id };
      }
      if (tool === 'tests.run') return { ...result, execution: id };
      event(project, id, 'tool.completed', { tool });
      if (result.proposal)
        event(project, id, 'approval.required', {
          proposal: result.proposal,
          paths: result.changes.map((c) => c.path),
        });
      state(
        project,
        id,
        result.proposal ? 'WAITING_APPROVAL' : 'COMPLETED',
        '',
        result.proposal ?? null,
        result.report ??
          (tool === 'agents.start_task' ? result.id : result.status) ??
          result.model ??
          result.id ??
          (tool === 'build.start' ? 'Built index.html' : ''),
      );
      return { ...result, execution: id };
    } catch (error) {
      event(project, id, 'tool.failed', { tool });
      state(project, id, control.signal.aborted ? 'CANCELLED' : 'FAILED', error.message);
      throw error;
    } finally {
      const row = lookup(project, id);
      if (row)
        console.info(
          JSON.stringify({
            event: 'copilot.tool',
            execution: id,
            tool,
            status: row.status,
            elapsedMs: Date.now() - now,
          }),
        );
      active.delete(id);
      partial.delete(id);
    }
  }
  function cancel(project, id) {
    const row = lookup(project, id);
    if (
      !row ||
      !active.has(id) ||
      !['assistant.ask', 'editor.propose_patch', 'build.start'].includes(row.tool)
    )
      throw Error('No cancellable execution.');
    active.get(id).abort();
    return { requested: true };
  }
  function stream(project, id, request, response) {
    if (!lookup(project, id)) throw Error('Execution unavailable.');
    let seq = Number(request.headers['last-event-id'] || 0);
    if (!Number.isSafeInteger(seq) || seq < 0) throw Error('Invalid event ID.');
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    let previous = '';
    const timer = setInterval(tick, 150);
    response.on('close', () => clearInterval(timer));
    function tick() {
      const rows = db
        .prepare('SELECT * FROM assistant_events WHERE project=? AND job=? AND seq>? ORDER BY seq LIMIT 100')
        .all(project, id, seq);
      for (const row of rows) {
        seq = row.seq;
        response.write(
          'id: ' + seq + '\ndata: ' + JSON.stringify({ event: row.event, ...JSON.parse(row.data) }) + '\n\n',
        );
      }
      const text = partial.get(id);
      if (text && previous !== text) {
        previous = text;
        response.write('data: ' + JSON.stringify({ event: 'message.delta', text }) + '\n\n');
      }
      if (rows.length < 100 && !active.has(id)) {
        clearInterval(timer);
        response.end();
      }
    }
    tick();
  }
  return {
    current,
    link(project, run) {
      db.prepare('INSERT INTO assistant_delegations VALUES (?,?,?,?)').run(
        project,
        current().conversation,
        run,
        current().id,
      );
    },
    requireLink(project, run) {
      if (
        !db
          .prepare('SELECT 1 FROM assistant_delegations WHERE project=? AND conversation=? AND run=?')
          .get(project, current().conversation, run)
      )
        throw Error('Agent task unavailable.');
    },
    threads,
    thread,
    run,
    cancel,
    decide,
    stream,
    lookup,
    list: (project, id) => {
      expire(project);
      return db
        .prepare(
          'SELECT * FROM assistant_jobs WHERE project=? AND conversation=? ORDER BY created DESC LIMIT 50',
        )
        .all(project, thread(project, id));
    },
    testResult(run) {
      const job = lookup(run.project, run.assistantJob);
      if (!job || job.tool !== 'tests.run' || job.status !== 'RUNNING') return;
      const status =
        run.status === 'PASSED' ? 'COMPLETED' : run.status === 'STOPPED' ? 'CANCELLED' : 'FAILED';
      event(run.project, job.id, status === 'COMPLETED' ? 'tool.completed' : 'tool.failed', {
        tool: job.tool,
        run: run.id,
        status: run.status,
      });
      state(
        run.project,
        job.id,
        status,
        run.error ?? '',
        null,
        run.id + ' · ' + run.status + ' ' + JSON.stringify(run.summary),
      );
    },
    shutdown() {
      for (const control of active.values()) control.abort();
    },
  };
}
