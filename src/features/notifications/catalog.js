export const notificationGroups={
  task:'Tasks',build:'Builds',github:'GitHub',agent:'Agents',provider:'AI providers',deployment:'Deployments',security:'Security',system:'System'
};
export const eventCatalog={
  TASK_COMPLETED:['task','SUCCESS','Task completed','The task finished. Open its execution for details.'],
  TASK_FAILED:['task','ERROR','Task failed','The task did not finish successfully. Open its execution for details.'],
  BUILD_FAILED:['build','ERROR','Build failed','Open the build to review its execution log.'],
  BUILD_COMPLETED:['build','SUCCESS','Build completed','The application release is available.'],
  GITHUB_SYNC_CONFLICT:['github','WARNING','GitHub sync needs attention','Review the working tree and the remote history in Source Control.'],
  GITHUB_SYNC_COMPLETED:['github','SUCCESS','GitHub sync completed','The repository operation completed.'],
  AGENT_APPROVAL_REQUIRED:['agent','WARNING','Agent approval required','Review the waiting task before execution can continue.'],
  AGENT_EXECUTION_COMPLETED:['agent','SUCCESS','Agent execution completed','The run has reached its final state.'],
  AI_MODEL_UNAVAILABLE:['provider','WARNING','AI model unavailable','Review model availability and routing in Settings.'],
  AI_PROVIDER_CONNECTION_FAILED:['provider','ERROR','AI provider connection failed','Review the provider connection report in Settings.'],
  DEPLOYMENT_FAILED:['deployment','ERROR','Deployment failed','Open the workflow to review the deployment result.'],
  DEPLOYMENT_COMPLETED:['deployment','SUCCESS','Deployment completed','Open the workflow to review the deployment result.'],
  SECURITY_WARNING:['security','CRITICAL','Security findings detected','Review the findings in the project’s Command Center.'],
  SYSTEM_INFORMATION:['system','INFO','Studio interrupted a build','Studio restarted during an earlier build. Open the activity log for its status.']
};
