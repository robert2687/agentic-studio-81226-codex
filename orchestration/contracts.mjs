import { HttpProblem } from '../platform/http.mjs';

export const toolCatalog={
  mcp:{name:'MCP tool',description:'Use an assigned, project-scoped Docker tool.'},
  model:{name:'Model response',description:'Ask the assigned model to produce the requested output.'},
  project:{name:'Inspect working project',description:'Read the project name, branch, and working-tree status.'},
  file:{name:'Read a source file',description:'Read one explicitly selected source file through Application Editor.'},
  check:{name:'Check a release',description:'Run existing source build checks or the released app’s tests.'},
  generate:{name:'Generate an application',description:'Run the existing built-in application generator and create a release.'}
};

export const templates=[
  ['Planning Agent','planning','Turn a brief into a scoped implementation plan.'],
  ['Coding Agent','coding','Describe targeted code changes and their verification steps.'],
  ['Research Agent','research','Summarize evidence supplied for the task and identify uncertainties.'],
  ['UI Design Agent','design','Describe accessible design and layout decisions.'],
  ['Testing Agent','testing','Explain test coverage gaps and inspect verified test output.', 'check'],
  ['Review Agent','review','Review the provided changes and report actionable findings.', 'project'],
  ['Database Agent','planning','Design schemas, validation rules, and safe data migrations.'],
  ['Deployment Agent','deployment','Prepare a release checklist and identify unresolved dependencies.', 'check']
].map(([name,routeRole,instructions,tool])=>({name,routeRole,instructions,tools:tool?['model',tool]:['model']}));

export const terminal=new Set(['COMPLETED','FAILED','CANCELLED']);
export const preferences=['sendContext','receiveContext'];
export const conditions=['success','failure','always'];

export const rejected=(message)=>new HttpProblem(400,'invalid_orchestration',message);
export const conflict=(message)=>new HttpProblem(409,'orchestration_conflict',message);
export const missing=(message)=>new HttpProblem(404,'orchestration_not_found',message);

export function text(value,limit,label,{optional=false}={}){
  if(value===undefined&&optional)return '';
  if(typeof value!=='string'||value.length>limit||value.includes('\0')||!optional&&!value.trim())throw rejected('Enter a valid '+label+'.');
  return value.trim();
}

export function integer(value,min,max,label){
  if(!Number.isInteger(value)||value<min||value>max)throw rejected(label+' must be between '+min+' and '+max+'.');
  return value;
}
