import { editableName } from '../../../editor/validation.mjs';
import { editFileRoute } from '../../features/editor/fileRoute.js';

export function createSearchService({sourceControl,settings,orchestration}){
  async function search(query,category){
    const words=query.toLowerCase().split(/\s+/).filter(Boolean);
    const allowed=kind=>!category||category===kind;
    const matches=value=>typeof value==='string'&&words.every(word=>value.toLowerCase().includes(word));
    const projects=sourceControl.projectCatalog().filter(item=>!item.archivedAt&&!item.deletedAt),results=[];
    function add(label,route,kind){results.push({label,route,kind});}
    if(allowed('Project'))for(const project of projects.filter(p=>matches(p.name)).slice(0,8))add(project.name,'edit/project/'+project.id,'Project');
    if(allowed('Repository')){
      const repositories=new Set([...projects.map(project=>project.remote?.fullName).filter(Boolean),...(sourceControl.searchRepositories?.()??[])]);
      for(const name of [...repositories].filter(matches).slice(0,8))add(name,'settings/github/repositories','Repository');
    }
    if(allowed('Agent'))for(const agent of orchestration.overview().agents.filter(a=>matches(a.name)).slice(0,8))
      add(agent.name,'orchestration/agents/'+agent.id,'Agent');
    if(allowed('Model'))for(const [id,model] of Object.entries(settings.choices()).filter(([id,item])=>id.startsWith('model:')&&matches(item.name)).slice(0,8))
      add(model.name,'settings/models','Model');
    if(allowed('File')){
      const eligible=[...projects.filter(p=>matches(p.name)),...projects.filter(p=>!matches(p.name))].slice(0,16);
      const files=[];
      for(let offset=0;offset<eligible.length&&files.length<14;offset+=4){
        const batch=await Promise.all(eligible.slice(offset,offset+4).map(async project=>{
          const paths=await sourceControl.listFiles(project.id).catch(()=>[]);
          return paths.filter(path=>editableName(path)&&matches(project.name+' / '+path)).slice(0,4)
            .map(path=>({label:project.name+' / '+path,route:editFileRoute(project.id,path),kind:'File'}));
        }));
        files.push(...batch.flat());
      }
      results.push(...files.slice(0,14));
    }
    const score=item=>words.reduce((total,word)=>total+(item.label.toLowerCase().startsWith(word)?3:1),0);
    return {results:results.sort((a,b)=>score(b)-score(a)).slice(0,22)};
  }
  return search;
}
