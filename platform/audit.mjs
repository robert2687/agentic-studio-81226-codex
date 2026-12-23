// The allowlist contains route literals only. IDs, search parameters, error
// text, request content and credentials never enter the event.
const segments=new Set(
  'api notifications workspace profiles activate default onboarding preferences mark-all-read read studio project command workflows library settings github clones editor quality technical sqlite import request advise database environment authentication tables inspect query diagnostics runtime release stop orchestration runs tasks clone cancel approval session general automation run backup diagnostics agents usage runtime routing profile models providers test duplicate credential oauth start accounts refresh repositories repository projects pulls workflow-runs publish reviews remote actions diff files file merge-plan suggest build visual compare-file compare-snapshot compare-version format validate undo redo snapshot restore-snapshot tool approvals threads chat clear-chat reject-proposal propose apply-proposal save-as vite-build preview'.split(' ')
);
const mutation=new Set(['POST','PUT','PATCH','DELETE']);
const scopes=new Set(['notifications','workspace','studio','command','workflows','library','settings','github','editor','orchestration','quality','technical']);

export function mutationEvent({requestId,method,pathname,status,at=new Date().toISOString()}){
  const parts=pathname.split('/').filter(Boolean);
  const scope=parts[1];
  if(parts[0]!=='api'||!scopes.has(scope)||!mutation.has(method))return null;
  const route='/'+parts.slice(0,8).map(part=>segments.has(part)?part:':id').join('/');
  return {version:1,type:'http.mutation.completed',requestId,at,scope,method,route,status};
}

// These JSON endpoints use POST for reads as well as mutations. Only record known
// operation names, never arbitrary client text. Keep failed and unauthorized reads.
const operations=new Map([
  ['/api/command',['overview','scan','health','github','npm']],
  ['/api/workflows',['overview','detail','save','start','deploy','cancel','decide','extension','template']],
  ['/api/library',['overview','search','history','compare','preview','save','restore','delete','assign','test']]
]);
const reads=new Set(['overview','detail','history','compare','search','preview']);

export function auditMutations(request,response,{requestId,pathname,append},getAction=()=>''){
  if(!mutation.has(request.method))return;
  response.once('finish',()=>{
    const event=mutationEvent({requestId,method:request.method,pathname,status:response.statusCode});
    if(!event)return;
    const action=getAction();
    if(operations.get(pathname)?.includes(action)){
      if(reads.has(action)&&event.status<400)return;
      event.route+=' '+action;
    }
    try{append(event);}
    catch{console.error('Studio could not record an audit event.');}
  });
}

// Preserve the existing four-column audit table and Settings response.
export function sqliteAuditSink(store){
  return event=>store.audit(event.scope,event.method+' '+event.route,event.status,event.at);
}
