import { withLocalSession } from '../../app/AppProviders.js';

export const projectDetails=(id,signal)=>withLocalSession('studio/project/'+id,{signal});
export const updateProject=(id,body)=>withLocalSession('studio/project/'+id,{method:'POST',body});
export const openProjectRoute=id=>'edit/project/'+id;

// Trash is already a separate collection supplied by the lifecycle API.
export function filterProjects(projects,mode,collection,isFavorite){
  return projects.filter(project=>{
    if(mode==='trash')return true;
    if(mode==='archived')return !!project.archivedAt;
    if(project.archivedAt)return false;
    if(collection==='favorites')return isFavorite(project.id);
    if(collection==='all')return true;
    return Boolean(project.remote||project.origin==='linked')===(collection==='github');
  });
}
