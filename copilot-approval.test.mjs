import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createSourceControl } from './source-control/github.mjs';
import { createOrchestration } from './orchestration/store.mjs';
import { taskTools } from './orchestration/tools.mjs';
import { copilotTools } from './editor/copilot.mjs';
import { withDiff } from './editor/routes.mjs';

test('durable approvals bind exact Git, snapshot, test and delegation inputs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-approval-'));
  const repo = await createSourceControl({ dir, settings: {} });
  const orchestrator = createOrchestration(join(dir, 'tasks.sqlite'), {
    models: () => ({ agent: {} }),
    runners: taskTools({ sourceControl: repo }),
  });
  t.after(async () => {
    orchestrator.close();
    repo.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { id } = await repo.createStarter('Alpha', {
    'app.js': 'let score=1;',
    'score.test.js': 'console.log(1)',
  });
  const other = await repo.createStarter('Beta', { 'index.js': 'export default 1;' });
  const api = copilotTools(repo, { withDiff, orchestration: () => orchestrator });
  const command = (tool, args) => ({ mode: 'agent', execution: randomUUID(), tool, args, confirm: true });
  const request = async (tool, args) => {
    const body = command(tool, args);
    const review = await api.prepare(id, body);
    return { ...body, approval: review.approval };
  };
  for (const item of api.list())
    assert.ok(
      item.description && item.auditPolicy && item.input && item.output && item.permission && item.timeout,
    );
  await api.execute(id, await request('git.stage', { paths: ['app.js', 'score.test.js'] }));
  await api.execute(id, await request('git.commit', { message: 'Initial fixture' }));
  const branch = await request('git.create_branch', { name: 'feature' });
  await assert.rejects(api.execute(id, { ...branch, args: { name: 'swapped' } }), /changed/);
  await assert.rejects(api.execute(other.id, branch), /unavailable/);
  await api.execute(id, branch);
  await assert.rejects(api.execute(id, { ...branch, execution: randomUUID() }), /already|expired/);
  assert.deepEqual(
    repo.editor.approvals
      .list(id, 'main')
      .find((a) => a.id === branch.approval)
      .decisions.map((d) => d.status),
    ['PENDING', 'APPROVED', 'EXECUTED'],
  );
  const declined = await request('git.create_branch', { name: 'declined' });
  await api.prepare(id, { reject: declined.approval, tool: declined.tool });
  await assert.rejects(api.execute(id, declined), /expired/);
  const snapshot = await repo.editor.createSnapshot(id, { title: 'Original' });
  const tests = await request('tests.run', { tests: ['score.test.js'] });
  await repo.editor.save(id, { path: 'app.js', expected: 'let score=1;', contents: 'let score=2;' });
  await assert.rejects(api.execute(id, tests), /changed/);
  const restore = await request('editor.restore_snapshot', { id: snapshot.id });
  await api.execute(id, restore);
  assert.equal(await repo.readFile(id, 'app.js'), 'let score=1;');
  const agent = orchestrator.saveDefinition({ name: 'Inspect', tools: ['project'] });
  const launch = await request('agents.start_task', {
    agent: agent.id,
    operation: 'project',
    description: 'Read the branch',
  });
  const run = await api.execute(id, launch);
  for (let i = 0; i < 100 && orchestrator.detail(run.id).status !== 'COMPLETED'; i++)
    await new Promise((r) => setTimeout(r, 15));
  const result = await api.execute(id, command('agents.status', { id: run.id }));
  assert.equal(result.status, 'COMPLETED');
  assert.match(result.tasks[0].output, /Alpha/);
  await assert.rejects(api.execute(other.id, command('agents.status', { id: run.id })), /unavailable/);
});
