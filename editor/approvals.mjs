import { createHash, randomUUID } from 'node:crypto';
import { sanitize } from '../quality/diagnostics.mjs';
import { sharedText } from '../orchestration/tools.mjs';

export const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function approvalStore(db) {
  const get = db.prepare('SELECT * FROM assistant_approvals WHERE project=? AND id=?');
  const change = db.prepare(
    "UPDATE assistant_approvals SET status=?,updated=?,payload=CASE WHEN ?='APPROVED' THEN payload ELSE NULL END WHERE project=? AND id=? AND status=?",
  );
  function transition(project, id, status, expected = 'PENDING') {
    if (!change.run(status, Date.now(), status, project, id, expected).changes)
      throw Error('Approval expired or already used.');
  }
  function expire() {
    db.prepare(
      "UPDATE assistant_approvals SET status='EXPIRED',updated=?,payload=NULL WHERE status='PENDING' AND expires<=?",
    ).run(Date.now(), Date.now());
  }
  db.exec("UPDATE assistant_approvals SET status='FAILED',payload=NULL WHERE status='APPROVED'");
  expire();
  function create(project, conversation, operation, args, resources, risk, payload = null) {
    expire();
    if (
      db
        .prepare("SELECT count(*) AS n FROM assistant_approvals WHERE project=? AND status='PENDING'")
        .get(project).n >= 32
    )
      throw Error('Review pending approvals first.');
    const id = randomUUID(),
      now = Date.now(),
      expires = now + 1800000;
    const encoded = JSON.stringify(args);
    if (encoded.length > 20000) throw Error('Approval details exceed the allowed size.');
    sharedText(encoded);
    for (const field of [args.args?.description, args.args?.message]) {
      if (field && sanitize(field, 6000).includes('[redacted'))
        throw Error('Remove sensitive values before requesting approval.');
    }
    db.prepare(
      "DELETE FROM assistant_approvals WHERE project=? AND updated<? AND status NOT IN ('APPROVED','PENDING')",
    ).run(project, now - 90 * 86400000);
    db.prepare('DELETE FROM assistant_decision_log WHERE project=? AND created<?').run(
      project,
      now - 90 * 86400000,
    );
    db.prepare("INSERT INTO assistant_approvals VALUES (?,?,?,'local',?,?,?,?,?,'PENDING',?,?,?)").run(
      id,
      project,
      conversation,
      operation,
      encoded,
      JSON.stringify(resources),
      risk,
      expires,
      now,
      now,
      payload ? JSON.stringify(payload) : null,
    );
    return id;
  }
  function pending(project, id, conversation, operation, args) {
    expire();
    const row = get.get(project, id);
    if (
      row?.status !== 'PENDING' ||
      row.conversation !== conversation ||
      row.operation !== operation ||
      (args && JSON.stringify(args) !== row.arguments)
    )
      throw Error('Approval expired, changed or unavailable.');
    return row;
  }
  function proposal(project, id, conversation) {
    const row = pending(project, id, conversation, 'editor.apply_approved_patch');
    const data = JSON.parse(row.payload);
    if (fingerprint(data) !== JSON.parse(row.arguments).digest)
      throw Error('Proposal integrity check failed.');
    return data;
  }
  return {
    create,
    pending,
    proposal,
    transition,
    claim(project, id) {
      expire();
      transition(project, id, 'APPROVED');
    },
    finish: (project, id, ok) => transition(project, id, ok ? 'EXECUTED' : 'FAILED', 'APPROVED'),
    list(project, conversation) {
      const log = db.prepare(
        'SELECT status,created FROM assistant_decision_log WHERE project=? AND approval=? ORDER BY seq',
      );
      expire();
      return db
        .prepare(
          'SELECT id,project,conversation,owner,operation,arguments,resources,risk,expires,status,created,updated FROM assistant_approvals WHERE project=? AND conversation=? ORDER BY created DESC LIMIT 100',
        )
        .all(project, conversation)
        .map((r) => ({
          ...r,
          decisions: log.all(project, r.id),
          arguments: JSON.parse(r.arguments),
          resources: JSON.parse(r.resources),
        }));
    },
  };
}

export function sourceDigest(files) {
  const hash = createHash('sha256');
  for (const [path, data] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    hash.update(JSON.stringify([path, Buffer.byteLength(data)])).update(data);
  }
  return hash.digest('hex');
}
