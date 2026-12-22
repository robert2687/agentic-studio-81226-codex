import { HttpProblem, requireSession, send } from '../../../platform/http.mjs';

const categories={projects:'Project',files:'File',agents:'Agent',models:'Model',repositories:'Repository'};

export function searchRoutes({authorized,search,bounded}){
  return async (request,response,url)=>{
    requireSession(request,authorized,'Unlock Settings to search the workspace.');
    const {pathname,searchParams}=url;
    const suffix=pathname==='/api/studio/search'?'':pathname.slice('/api/search'.length);
    const key=suffix.slice(1);
    if(suffix&&!Object.hasOwn(categories,key))throw new HttpProblem(404,'search_category_missing','Search category not found.');
    const category=suffix?categories[key]:searchParams.get('category');
    if(category&&!Object.values(categories).includes(category))throw new HttpProblem(400,'invalid_search_category','Choose a supported search category.');
    const query=searchParams.get('q')?.trim()??'';
    const result=query.length>=2&&query.length<=100?await bounded(()=>search(query,category)):{results:[]};
    return send(response,200,result);
  };
}
