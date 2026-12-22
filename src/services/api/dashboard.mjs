import { HttpProblem } from '../../../platform/http.mjs';
import { editableName } from '../../../editor/validation.mjs';
import { editFileRoute } from '../../features/editor/fileRoute.js';
import { projectId } from '../../app/AppRouter.js';

const day=86_400_000;
const tally=(rows,key)=>{
  const present=rows.map(row=>row[key]).filter(Number.isFinite);
  return present.length?present.reduce((sum,value)=>sum+value,0):null;
};
function summarize(rows){
  return {requests:rows.length,input:tally(rows,'input'),output:tally(rows,'output'),cost:tally(rows,'cost')};
}
function group(rows,key){
  return [...Map.groupBy(rows,key)].map(([name,items])=>({name,...summarize(items)}))
    .sort((a,b)=>b.requests-a.requests).slice(0,12);
}
function jobStatus(value){
  if(['passed','completed'].includes(value?.toLowerCase()))return 'PASSED';
  if(value?.toLowerCase()==='failed')return 'FAILED';
  return value?'WARNING':'NOT_RUN';
}
const row=(label,status,at)=>({label,status,at:at??null});

export function studioDashboard({sourceControl,settings,orchestration,workflows,command,runs}){
  const catalog=()=>sourceControl.projectCatalog();
  const recent=()=>catalog().filter(item=>!item.archivedAt&&!item.deletedAt);
  const publicProject=({id,name,run,remote,branch,synchronizedAt,studioModifiedAt,archivedAt,deletedAt})=>({
    id,name,run,repository:remote?.fullName??null,branch:branch??null,synchronizedAt,updatedAt:studioModifiedAt??null,archivedAt,deletedAt
  });
  async function overview(days){
    const projects=recent(),all=catalog();
    const releases=runs();
    const agents=orchestration.overview().agents;
    const activity=orchestration.activity(null,null);
    const flows=workflows.activity(null,null);
    const lookup=new Map(all.map(project=>[project.id,project.name]));
    const linked=new Map(all.filter(project=>project.run).map(project=>[project.run,project.name]));
    const actors=new Map(agents.map(agent=>[agent.id,agent.name]));
    const models=settings.choices();
    const records=settings.ledger(new Date(Date.now()-days*day).toISOString());
    return {
      projects:projects.slice(0,120).map(publicProject),
      archived:all.filter(item=>item.archivedAt&&!item.deletedAt).slice(0,120).map(publicProject),
      deleted:all.filter(item=>item.deletedAt).slice(0,120).map(publicProject),
      projectCount:projects.length,
      builds:releases.slice(0,12),
      agents:agents.slice(0,50).map(({id,name,model,routeRole,status,enabled})=>{
        const latest=activity.find(item=>item.id===id&&item.status===status)??activity.find(item=>item.id===id);
        return {id,name,model:models[model]?.name??model??routeRole,status,enabled,task:latest?.tool??null,run:latest?.run??null,at:latest?.finished??latest?.started??latest?.created??null};
      }),
      usage:{...summarize(records),models:group(records,row=>row.model??'Unknown model'),
        agents:group(records,row=>actors.get(row.actor)??row.agent??'Unassigned'),
        projects:group(records,row=>lookup.get(row.project)??linked.get(row.release)??'Unassigned')},
      activity:[
        ...releases.slice(0,12).map(run=>({name:run.title,status:run.status,at:run.finished??run.createdAt,kind:'Build',route:'run/'+run.id})),
        ...activity.slice(0,12).map(item=>({name:item.name,status:item.status,at:item.finished??item.started??item.created,kind:'Agent',route:item.run?'orchestration/runs/'+item.run:'orchestration'})),
        ...flows.slice(0,12).map(item=>({name:item.name,status:item.status,at:item.ended??item.started,kind:'Workflow',route:'workflows/monitor'}))
      ].filter(item=>item.at).sort((a,b)=>new Date(b.at)-new Date(a.at)).slice(0,12)
    };
  }
  async function detail(id){
    if(!projectId.test(id))throw new HttpProblem(404,'project_missing','Choose a working project.');
    const project=recent().find(item=>item.id===id);
    if(!project)throw new HttpProblem(404,'project_missing','Choose a working project.');
    const [git,report,files]=await Promise.all([
      sourceControl.project(id).catch(()=>null),
      command.action({action:'overview',project:id}).catch(()=>null),
      sourceControl.listFiles(id).catch(()=>null)
    ]);
    const result=publicProject(project);
    const latest=git?.commits?.[0];
    const currentBuild=runs().find(run=>run.id===(project.run??project.editorSourceRun));
    const checks=report?.checks??{};
    const tests=report?.tests?.[0];
    const finding=checks.scan?.findings;
    const dependencies=checks.npm;
    const matches=report?.project?.sync;
    const stack=[];
    for(const [name,match] of [['JavaScript',/\.[cm]?jsx?$/],['TypeScript',/\.[cm]?tsx?$/],['Python',/\.py$/],['HTML/CSS',/\.(?:html|css)$/],['SQL',/\.sql$/],['Go',/\.go$/],['Rust',/\.rs$/]]){
      if(files?.some(file=>match.test(file)))stack.push(name);
    }
    return {...result,branch:git?.branch??result.branch,updatedAt:[result.updatedAt,latest?.date].filter(Boolean).sort().at(-1)??null,
      stack,status:report?.project?.status??'Unavailable',
      health:[
        row('Build',jobStatus(checks.health?.build??currentBuild?.status),checks.health?.at??currentBuild?.finished??currentBuild?.createdAt),
        row('Tests',jobStatus(tests?.status??checks.health?.tests),tests?.at??checks.health?.at),
        row('Security',Array.isArray(finding)?finding.length?'WARNING':'PASSED':'NOT_RUN',checks.scan?.at),
        row('Dependencies',dependencies?dependencies.total>0?'WARNING':'PASSED':'NOT_RUN',dependencies?.at),
        row('GitHub sync',matches==='Matches cached origin'?'PASSED':matches==='Differs from cached origin'?'WARNING':result.repository?'NOT_RUN':'UNAVAILABLE',result.synchronizedAt),
        row('Local runtime','PASSED',new Date().toISOString())
      ]};
  }
  async function search(query){
    const q=query.toLowerCase();
    const projects=recent(), matches=value=>value?.toLowerCase().includes(q);
    const results=[];
    function add(label,route,kind){results.push({label,route,kind});}
    for(const project of projects.filter(p=>matches(p.name)).slice(0,5))add(project.name,'edit/project/'+project.id,'Project');
    for(const project of projects.filter(p=>matches(p.remote?.fullName)).slice(0,5))add(project.remote.fullName,'settings/github/repositories','Repository');
    for(const agent of orchestration.overview().agents.filter(a=>matches(a.name)).slice(0,5))add(agent.name,'orchestration/agents/'+agent.id,'Agent');
    const eligible=[...projects.filter(p=>matches(p.name)),...projects.filter(p=>!matches(p.name))].slice(0,10);
    for(const project of eligible){
      if(results.length>=18)break;
      const paths=await sourceControl.listFiles(project.id).catch(()=>[]);
      for(const path of paths.filter(path=>editableName(path)&&matches(path)).slice(0,3)){
        add(project.name+' / '+path,editFileRoute(project.id,path),'File');
      }
    }
    return {results:results.slice(0,18)};
  }
  return {overview,detail,search};
}
