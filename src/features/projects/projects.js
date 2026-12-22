import { withLocalSession } from '../../app/AppProviders.js';

export const projectDetails=(id,signal)=>withLocalSession('studio/project/'+id,{signal});
export const updateProject=(id,body)=>withLocalSession('studio/project/'+id,{method:'POST',body});
export const openProjectRoute=id=>'edit/project/'+id;
