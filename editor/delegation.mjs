import { sanitize } from '../quality/diagnostics.mjs';
import { sharedText } from '../orchestration/tools.mjs';

export function delegationTools(add, orchestration, jobs) {
  const available = () =>
    orchestration()
      .overview()
      .agents.filter((agent) => agent.enabled)
      .map(({ id, name, tools, model, status }) => ({
        id,
        name,
        model,
        status,
        tools: tools.filter((t) => ['project', 'file', 'model'].includes(t)),
      }));
  const summary = (run) => ({
    id: run.id,
    status: run.status,
    tasks: run.tasks.map((task) => ({
      id: task.id,
      agent: task.agent.name,
      tool: task.tool,
      status: task.status,
      error: sanitize(task.error),
      output: sanitize(task.result?.text, 4000),
    })),
  });
  add('agents.list', {}, 'agents', 'ask', () => ({ agents: available() }));
  add(
    'agents.start_task',
    { agent: 'text', operation: 'text', description: 'text', path: 'path?' },
    'id',
    'agent',
    (project, args) => {
      const agent = available().find((item) => item.id === args.agent);
      if (!agent?.tools.includes(args.operation)) throw Error('This agent cannot run that task.');
      const input = { project };
      if (args.operation === 'file') {
        if (!args.path) throw Error('Choose a saved file.');
        input.path = args.path;
      }
      const task = {
        key: 'delegated',
        agent: agent.id,
        description: sharedText(args.description),
        tool: args.operation,
        expected: 'Report evidence and limitations. Do not modify the project.',
        input,
        retries: 0,
      };
      const run = orchestration().start({
        title: 'Copilot · ' + agent.name.slice(0, 70),
        confirmModel: args.operation === 'model',
        tasks: [task],
      });
      jobs.link(project, run.id);
      return summary(run);
    },
    30000,
    'delegate',
  );
  for (const action of ['status', 'cancel_task'])
    add(
      'agents.' + action,
      { id: 'text' },
      'status',
      action === 'status' ? 'ask' : 'agent',
      (project, args) => {
        jobs.requireLink(project, args.id);
        return summary(
          action === 'status' ? orchestration().detail(args.id) : orchestration().cancel(args.id),
        );
      },
      30000,
      action === 'status' ? 'read' : 'control',
    );
}
