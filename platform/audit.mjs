// The allowlist contains route literals only. IDs, search parameters, error
// text, request content and credentials never enter the event.
const segments=new Set(
  'api command workflows library settings github editor quality technical sqlite import request advise database environment authentication tables inspect query diagnostics runtime release stop orchestration runs tasks clone cancel approval session general automation run backup diagnostics agents usage runtime routing profile models providers test duplicate credential oauth start accounts refresh repositories repository projects pulls workflow-runs publish reviews remote actions diff files file merge-plan suggest build visual compare-file compare-snapshot compare-version format validate undo redo snapshot restore-snapshot propose apply-proposal save-as preview'.split(' ')
);
const mutation=new Set(['POST','PUT','PATCH','DELETE']);
const scopes=new Set(['command','workflows','library','settings','github','editor','orchestration','quality','technical']);

export function mutationEvent({requestId,method,pathname,status,at=new Date().toISOString()}){
  const parts=pathname.split('/').filter(Boolean);
  const scope=parts[1];
  if(parts[0]!=='api'||!scopes.has(scope)||!mutation.has(method))return null;
  const route='/'+parts.slice(0,8).map(part=>segments.has(part)?part:':id').join('/');
  return {version:1,type:'http.mutation.completed',requestId,at,scope,method,route,status};
}

export function auditMutations(request,response,{requestId,pathname,append}){
  if(!mutation.has(request.method))return;
  response.once('finish',()=>{
    const event=mutationEvent({requestId,method:request.method,pathname,status:response.statusCode});
    if(!event)return;
    try{append(event);}
    catch{console.error('Studio could not record an audit event.');}
  });
}

// Preserve the existing four-column audit table and Settings response.
export function sqliteAuditSink(store){
  return event=>store.audit(event.scope,event.method+' '+event.route,event.status,event.at);
}
