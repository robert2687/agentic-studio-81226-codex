/**
 * Existing release workflows behind a small port. Execution and validation
 * remain in the release engine, and the settings store owns permission checks.
 */
export function releaseWorkflows({findRun,checkRelease,enforceWorkflow}){
  return async function runReleaseWorkflow({workflow,run:id}){
    enforceWorkflow(workflow);
    const run=findRun(id);
    if(workflow!=='errors')return checkRelease(run,workflow);
    if(!run)throw Error('Open a run first.');
    const matches=run.events.filter(item=>/error|failed|cancelled|runtime|invalid|unavailable|interrupted/i.test(item.text));
    return {output:matches.length?matches.map(item=>item.text).join('\n'):'No matching errors in this run.'};
  };
}
