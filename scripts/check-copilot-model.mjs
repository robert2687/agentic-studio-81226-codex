import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createSettings } from '../settings/store.mjs';
import { createSourceControl } from '../source-control/github.mjs';
import { copilotTools } from '../editor/copilot.mjs';
import { withDiff } from '../editor/routes.mjs';

const dir = await mkdtemp(join(tmpdir(), 'studio-live-'));
const settings = createSettings(join(dir, 'settings.sqlite'));
let repo = await createSourceControl({ dir, settings });
try {
  const provider = settings.providerSave(null, {
    name: 'Local Ollama',
    type: 'ollama',
    base: 'http://127.0.0.1:11434',
    timeout: 110000,
  });
  const catalog=await settings.testConnection('provider',provider);
  assert.equal(catalog.status,'connected');
  console.log('Ollama catalog',catalog.latency,'ms');
  const model = settings.modelSave(null, {
    name: 'Local Qwen',
    identifier: process.argv[2] ?? 'qwen2.5-coder:0.5b',
    provider,
    type: 'code',
    context: 4096,
    max: 512,
    capabilities: ['streaming', 'sampling', 'json'],
    parameters: { streaming: true, temperature: 0, retries: 0 },
  });
  const { id } = await repo.createStarter('Fixture', { 'app.js': 'export const displayName = "Cedar87";' });
  let registry = copilotTools(repo, { withDiff });
  const execute = (mode, instruction) =>
    registry.execute(id, {
      tool: mode === 'ask' ? 'assistant.ask' : 'editor.propose_patch',
      mode,
      execution: randomUUID(),
      args: { active: 'app.js', model: 'model:' + model, instruction, paths: ['app.js'] },
      confirm: true,
    });
  const answer = await execute(
    'ask',
    'What is the exact value of displayName in app.js? Reply only with the value.',
  );
  console.log('Ask', answer.messages.at(-1).content);
  assert.match(answer.messages.at(-1).content, /Cedar87/);
  const proposal = await execute(
    'edit',
    'In app.js replace the exact text Cedar87 with Maple39. Use one replacement in edits.',
  );
  assert.equal(proposal.changes[0]?.after, 'export const displayName = "Maple39";');
  assert.equal(await repo.readFile(id, 'app.js'), 'export const displayName = "Cedar87";');
  repo.close();
  repo = await createSourceControl({ dir, settings });
  registry = copilotTools(repo, { withDiff });
  assert.equal(repo.editor.assistant.jobs.lookup(id, proposal.execution).status, 'WAITING_APPROVAL');
  assert.equal(repo.editor.approvals.list(id, 'main')[0].status, 'PENDING');
  const result = await registry.execute(id, {
    tool: 'editor.apply_patch',
    mode: 'edit',
    execution: randomUUID(),
    args: { proposal: proposal.proposal },
    confirm: true,
  });
  assert.equal(await repo.readFile(id, 'app.js'), 'export const displayName = "Maple39";');
  assert.equal(repo.editor.approvals.list(id, 'main')[0].status, 'EXECUTED');
  console.log('Edit after reopening storage', result.report);
} finally {
  repo.close();
  settings.close();
  await rm(dir, { recursive: true, force: true });
}
