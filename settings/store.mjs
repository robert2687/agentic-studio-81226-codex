import { migrate } from '../platform/sqlite.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { endpoint, providerTypes, modelTypes, capabilities, agentRoles, generate, discover, verifyCredential, ProviderError, testEmbedding } from './providers.mjs';

export const defaults={max_tokens:2200,timeout:45000,retries:1,streaming:false,json:true,tools:false,fallback:true};
const numeric={temperature:[0,2],top_p:[0,1],max_tokens:[1,32768,1],timeout:[500,180000,1],retries:[0,3,1],frequency_penalty:[-2,2],presence_penalty:[-2,2],seed:[-2147483648,2147483647,1]};
const switches=['streaming','json','tools','fallback'];
function number(value,min,max,integer=false) {
  if(typeof value!=='number' || !Number.isFinite(value) || value<min || value>max || (integer&&!Number.isInteger(value))) throw Error('A numeric setting is outside its allowed range.');
  return value;
}
function string(value,limit,required=false) {
  if(value===undefined || value===null) value='';
  if(typeof value!=='string' || value.length>limit || (required&&!value.trim()) || /[\x00-\x1f\x7f]/.test(value)) throw Error('Enter valid text for the configuration field.');
  return value.trim();
}
function params(value={}) {
  if(!value || typeof value!=='object' || Array.isArray(value)) throw Error('Enter a JSON object for generation parameters.');
  return Object.fromEntries(Object.entries(value).map(([key,v])=>{
    if(Object.hasOwn(numeric,key)) return [key,number(v,...numeric[key])];
    if(switches.includes(key)&&typeof v==='boolean') return [key,v];
    throw Error('Unsupported or invalid generation parameter: '+string(key,64));
  }));
}
function pricing(value) {return value===null || value===undefined || value===''?null:number(value,0,100000);}
function keyFromEnvironment() {
  const raw=process.env.STUDIO_CREDENTIAL_KEY;
  if(!raw) return undefined;
  const key=Buffer.from(raw,'base64');
  if(key.length!==32 || key.toString('base64').replace(/=+$/,'')!==raw.replace(/=+$/,'')) return undefined;
  return key;
}
function seal(key,id,value) {
  if(!key) throw Error('Set STUDIO_CREDENTIAL_KEY to a base64-encoded 32-byte key and restart Studio before saving secrets.');
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(id));
  const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return [iv,cipher.getAuthTag(),data].map(value=>value.toString('base64')).join('.');
}
function unseal(key,id,value) {
  try {
    const [iv,tag,data]=value.split('.').map(part=>Buffer.from(part,'base64'));
    const cipher=createDecipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([cipher.update(data),cipher.final()]).toString('utf8'));
  } catch {throw Error('The saved credential cannot be read. Restore the configuration key or replace the credential.');}
}
function validHeaders(value) {
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).length>20) throw Error('Custom headers must be a JSON object with up to 20 entries.');
  const reserved=/^(?:host|content-length|content-type|connection|transfer-encoding|expect|upgrade|cookie|set-cookie|forwarded|x-forwarded-.*|proxy-.*|te|trailer)$/i;
  return Object.fromEntries(Object.entries(value).map(([name,value])=>{
    if(!/^[a-z0-9!#$%&'*+.^_`|~-]{1,64}$/i.test(name) || reserved.test(name)) throw Error('A custom header name is invalid or reserved.');
    return [name.toLowerCase(),string(value,4096,true)];
  }));
}
const safeStatus = error => error instanceof ProviderError ? {status:error.status,message:error.message} : {status:'unavailable',message:error.message==='The saved credential cannot be read. Restore the configuration key or replace the credential.'?error.message:'The request could not be completed. Check the settings and try again.'};
const stamp=()=>new Date().toISOString();
const compatible=(model,role)=>model.type!=='embeddings' &&
  (role!=='coding'||['code','reasoning','chat','multimodal'].includes(model.type));
const day=date=>date.toISOString().slice(0,10);

export function createSettings(filename,{notify=()=>{}}={}) {
  const db=new DatabaseSync(filename);
  try{migrate(db,'Settings',[`
    CREATE TABLE IF NOT EXISTS configuration (kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(kind,id));
    CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, encrypted TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS usage (time TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,agent TEXT NOT NULL,ok INTEGER NOT NULL,input INTEGER,output INTEGER,cost REAL,latency INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS usage_time ON usage(time);
  `,`
    CREATE TABLE IF NOT EXISTS settings_audit (time TEXT NOT NULL, scope TEXT NOT NULL, action TEXT NOT NULL, status INTEGER NOT NULL);
  `,`
    CREATE TABLE usage_context(usage_id INTEGER PRIMARY KEY, recorded TEXT NOT NULL, project TEXT, release TEXT, actor TEXT);
    CREATE INDEX usage_context_project ON usage_context(project,recorded);
  `]);}catch(error){db.close();throw error;}
  const appendAudit=db.prepare('INSERT INTO settings_audit VALUES (?,?,?,?)');
  const readAudit=db.prepare('SELECT time,scope,action,status FROM settings_audit ORDER BY rowid DESC LIMIT 100');
  function audit(scope,action,status,time=stamp()){appendAudit.run(time,scope,action,status);}
  const read=db.prepare('SELECT value FROM configuration WHERE kind=? AND id=?');
  const list=db.prepare('SELECT value FROM configuration WHERE kind=? ORDER BY rowid');
  const write=db.prepare('INSERT INTO configuration VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value');
  const drop=db.prepare('DELETE FROM configuration WHERE kind=? AND id=?');
  const get=(kind,id)=>JSON.parse(read.get(kind,id)?.value??'null');
  const all=kind=>list.all(kind).map(row=>JSON.parse(row.value));
  const put=(kind,id,value)=>{write.run(kind,id,JSON.stringify(value));return value;};
  const getSecret=db.prepare('SELECT encrypted FROM credentials WHERE id=?');
  const saveSecret=db.prepare('INSERT INTO credentials VALUES (?,?) ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted');
  const removeSecret=db.prepare('DELETE FROM credentials WHERE id=?');
  const encryption=keyFromEnvironment();
  const profile=()=>get('profile','global')??{parameters:{},defaultModel:'',budget:{daily:null,monthly:null,agents:{},enforce:false}};
  const secret=(provider,model)=>{
    const row=getSecret.get(provider.id);
    const base=row?unseal(encryption,provider.id,row.encrypted):{};
    const custom=model&&getSecret.get(model.id);
    return custom?{...base,...unseal(encryption,model.id,custom.encrypted)}:base;
  };
  const transaction=fn=>{
    const command=db.isTransaction?'SAVEPOINT studio_config':'BEGIN IMMEDIATE';
    db.exec(command);
    try{const result=fn();db.exec(command.startsWith('SAVEPOINT')?'RELEASE studio_config':'COMMIT');return result;}
    catch(error){
      db.exec(command.startsWith('SAVEPOINT')?'ROLLBACK TO studio_config; RELEASE studio_config':'ROLLBACK');
      throw error;
    }
  };
  function credential(id,body) {
    if(body.clearCredential===true) return {clear:true};
    const hasHeader=body.headers!==undefined;
    const key=string(body.apiKey,4096);
    if(!key && !hasHeader) return {};
    const row=getSecret.get(id);
    const previous=row?unseal(encryption,id,row.encrypted):{};
    const next={...previous,...(key?{key}:{}),...(hasHeader?{headers:validHeaders(body.headers)}:{})};
    return {encrypted:seal(encryption,id,next)};
  }
  function persistCredential(id,change) {
    if(change.clear) removeSecret.run(id);
    if(change.encrypted) saveSecret.run(id,change.encrypted);
  }
  function providerSave(id,body) {
    const old=id?get('provider',id):null;
    if(id&&!old) throw Error('Provider not found.');
    if(body.enabled!==undefined && typeof body.enabled!=='boolean') throw Error('Provider enabled status must be true or false.');
    const type=body.type??old?.type;
    if(!Object.hasOwn(providerTypes,type)) throw Error('Choose a supported provider type.');
    const base=endpoint(type,body.base??old?.base??providerTypes[type].base);
    const value={
      id:id??randomUUID(),name:string(body.name??old?.name,80,true),type,base,
      organization:string(body.organization??old?.organization,120),project:string(body.project??old?.project,120),
      timeout:number(body.timeout??old?.timeout??15000,500,180000,true),enabled:body.enabled??old?.enabled??true,
      parameters:params(body.parameters??old?.parameters)
    };
    const change=credential(value.id,body);
    const connectionChanged=!old || old.base!==base || old.type!==type || old.organization!==value.organization || old.project!==value.project || change.clear || change.encrypted;
    const disabledModels=all('model').filter(model=>model.provider===value.id);
    if(old && old.type!==type && disabledModels.length) throw Error('Remove the provider’s models before changing its type.');
    return transaction(()=>{
      persistCredential(value.id,change);
      put('provider',value.id,{...value,...(!connectionChanged&&old.test?{test:old.test}:{}),...(!connectionChanged&&old.discovered?{discovered:old.discovered}:{})});
      if(connectionChanged) for(const model of disabledModels) put('model',model.id,{...model,test:undefined});
      return value.id;
    });
  }
  function modelSave(id,body,validateOnly=false) {
    const old=id?get('model',id):null;
    if(id&&!old) throw Error('Model not found.');
    const provider=get('provider',body.provider??old?.provider??'');
    if(!provider) throw Error('Select an existing provider.');
    const type=body.type??old?.type;
    if(!modelTypes.includes(type)) throw Error('Choose a supported model type.');
    const flags=body.capabilities??old?.capabilities??[];
    if(!Array.isArray(flags)||flags.some(flag=>!capabilities.includes(flag))) throw Error('Select valid model capabilities.');
    const model={
      id:id??randomUUID(),provider:provider.id,name:string(body.name??old?.name,80,true),
      identifier:string(body.identifier??old?.identifier,160,true),type,
      endpoint:body.endpoint===undefined?(old?.endpoint??''):(body.endpoint?endpoint(provider.type,body.endpoint):''),
      context:number(body.context??old?.context??8192,128,10000000,true),
      max:number(body.max??old?.max??2048,1,32768,true),
      inputPrice:pricing(Object.hasOwn(body,'inputPrice')?body.inputPrice:old?.inputPrice),
      outputPrice:pricing(Object.hasOwn(body,'outputPrice')?body.outputPrice:old?.outputPrice),
      capabilities:[...new Set(flags)],parameters:params(body.parameters??old?.parameters)
    };
    if(model.endpoint && new URL(model.endpoint).origin!==new URL(provider.base).origin) throw Error('A model endpoint override must stay on the selected provider’s origin.');
    if (model.max>model.context) throw Error('Maximum output tokens cannot exceed the context window.');
    if(validateOnly) return {provider,model};
    const change=credential(model.id,body);
    const connectionChanged=!old || ['provider','identifier','endpoint','type'].some(key=>model[key]!==old[key]) || change.clear || change.encrypted;
    return transaction(()=>{
      persistCredential(model.id,change);
      put('model',model.id,{...model,...(!connectionChanged&&old.test?{test:old.test}:{})});
      return model.id;
    });
  }
  const route=role=>get('route',role)??{primary:'',fallback:'',parameters:{}};
  const activeModel=id=>{
    const model=get('model',id);
    const provider=model&&get('provider',model.provider);
    return model && provider?.enabled?{model,provider}:null;
  };
  function routeSave(role,body,{allowDisabled=false}={}) {
    if(!Object.hasOwn(agentRoles,role)) throw Error('Unknown agent role.');
    const primary=string(body.primary,80),fallback=string(body.fallback,80);
    if(primary && primary===fallback) throw Error('Choose a different fallback model.');
    for(const id of [primary,fallback].filter(Boolean)){
      const candidate=allowDisabled?get('model',id):activeModel(id)?.model;
      if(!candidate || !compatible(candidate,role)) throw Error('Choose an enabled model compatible with this agent.');
    }
    return put('route',role,{primary,fallback,parameters:params(body.parameters)});
  }
  function profileSave(body) {
    const old=profile();
    const defaultModel=body.defaultModel??old.defaultModel;
    const model=activeModel(defaultModel)?.model;
    if (defaultModel && !['local','agent'].includes(defaultModel) && (!model || model.type==='embeddings')) throw Error('Choose an enabled generation model.');
    const budget=body.budget??old.budget;
    const agents=Object.fromEntries(Object.keys(agentRoles).map(role=>[role,pricing(budget.agents?.[role])]));
    return put('profile','global',{defaultModel,parameters:params(body.parameters??old.parameters),budget:{
      daily:pricing(budget.daily),monthly:pricing(budget.monthly),agents,enforce:budget.enforce===true,
      threshold:number(budget.threshold??old.budget.threshold??80,1,100,true)
    }});
  }
  const workflows={generate:true,build:true,tests:true,review:true,errors:true,documentation:true,commit:true,pullRequest:true};
  const approvals={publish:true,pullRequest:true,deployment:true,credentials:true,fileDeletion:true};
  const general=()=>get('control','general')??{buildType:'full-stack',mode:'professional'};
  const automation=()=>get('control','automation')??{workflows,approvals};
  function generalSave(value){
    const {buildType,mode}=value;
    if(!['full-stack','prototype'].includes(buildType)||!['fast','professional','premium','plan'].includes(mode)) throw Error('Choose a supported build type and mode.');
    return put('control','general',{buildType,mode});
  }
  function automationSave(value){
    const flags=(source,defaults)=>Object.fromEntries(Object.keys(defaults).map(key=>{
      const value=source?.[key]??defaults[key];
      if(typeof value!=='boolean') throw Error('Automation controls must be true or false.');
      return [key,value];
    }));
    return put('control','automation',{workflows:flags(value.workflows,workflows),approvals:flags(value.approvals,approvals)});
  }
  function enforceApproval(name,confirmed){
    if(automation().approvals[name]&&confirmed!==true) throw Error('Review and explicitly approve this operation.');
  }
  function enforceWorkflow(name){
    if(!automation().workflows[name]) throw Error('This workflow is disabled in Settings → Automation.');
  }
  function agentProfile(role){
    return get('agent',role)??{name:agentRoles[role]??role,description:'',enabled:true,instructions:'',maxRequests:8,failure:'inherit',tools:['brief','repository','plan','logs']};
  }
  function agentSave(role,body){
    if(!Object.hasOwn(agentRoles,role)) throw Error('Unknown agent role.');
    const old=agentProfile(role);
    const instructions=body.instructions??old.instructions;
    const tools=body.tools??old.tools;
    const failure=body.failure??old.failure;
    if(typeof instructions!=='string'||instructions.length>6000) throw Error('System instructions can contain up to 6,000 characters.');
    if(!Array.isArray(tools)||tools.some(tool=>!['brief','repository','plan','logs'].includes(tool))) throw Error('Choose supported agent context permissions.');
    if(!['inherit','stop','models','built-in'].includes(failure)) throw Error('Choose a failure policy.');
    const item={
      name:string(body.name??old.name,80,true),description:string(body.description??old.description,350),
      enabled:body.enabled??old.enabled,instructions,maxRequests:number(body.maxRequests??old.maxRequests,0,8,true),
      failure,tools:[...new Set(tools)]
    };
    if(typeof item.enabled!=='boolean') throw Error('Agent enabled status must be true or false.');
    return put('agent',role,item);
  }
  function backup(){
    const providerKeys=['id','name','type','base','organization','project','timeout','enabled','parameters'];
    const modelKeys=['id','provider','name','identifier','type','endpoint','context','max','inputPrice','outputPrice','capabilities','parameters'];
    const pick=(value,keys)=>Object.fromEntries(keys.map(key=>[key,value[key]]));
    return {version:1,providers:all('provider').map(item=>pick(item,providerKeys)),models:all('model').map(item=>pick(item,modelKeys)),
      profile:profile(),general:general(),automation:automation(),agents:Object.fromEntries(Object.keys(agentRoles).map(role=>[role,agentProfile(role)])),
      routes:Object.fromEntries(Object.keys(agentRoles).map(role=>[role,route(role)]))};
  }
  function restoreBackup(data){
    if(data?.version!==1||!Array.isArray(data.providers)||!Array.isArray(data.models)||data.providers.length>200||data.models.length>500) throw Error('Choose a supported Studio configuration backup.');
    return transaction(()=>{
      const providers=new Map(),models=new Map();
      for(const row of data.providers){
        if(!row?.id||providers.has(row.id)) throw Error('Invalid provider reference in backup.');
        const id=providerSave(null,{...row,apiKey:undefined,headers:undefined,clearCredential:false});
        providers.set(row.id,id);
      }
      for(const row of data.models){
        if(!row?.id||models.has(row.id)||!providers.has(row.provider)) throw Error('Invalid model reference in backup.');
        const id=modelSave(null,{...row,provider:providers.get(row.provider),apiKey:undefined,headers:undefined,clearCredential:false});
        models.set(row.id,id);
      }
      const resolve=id=>{
        if(!id) return '';
        if(!models.has(id)) throw Error('A model reference could not be restored.');
        return models.get(id);
      };
      for(const [role,config] of Object.entries(data.agents??{})) agentSave(role,config);
      for(const [role,config] of Object.entries(data.routes??{})) routeSave(role,{...config,primary:resolve(config.primary),fallback:resolve(config.fallback)},{allowDisabled:true});
      if(data.general) generalSave(data.general);
      if(data.automation) automationSave(data.automation);
      if(data.profile) {
        const defaultModel=data.profile.defaultModel;
        const id=!defaultModel||['agent','local'].includes(defaultModel)?defaultModel??'':resolve(defaultModel);
        profileSave({...data.profile,defaultModel:id&& !['agent','local'].includes(id)&&!activeModel(id)?'':id});
      }
      return {providers:providers.size,models:models.size};
    });
  }
  function diagnostics() {
    return {node:process.version,platform:process.platform,schema:db.prepare('PRAGMA user_version').get().user_version,
      database:db.prepare('PRAGMA quick_check(1)').get().quick_check,configuredProviders:all('provider').length,
      configuredModels:all('model').length,audit:readAudit.all()};
  }

  // Keep the append-only usage table compatible with running v2 instances.
  const insertUsage=db.prepare('INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?)');
  const insertContext=db.prepare('INSERT INTO usage_context VALUES (?,?,?,?,?)');
  const ledgerRows=db.prepare(`SELECT u.*,c.project,c.release,c.actor FROM usage u
    LEFT JOIN usage_context c ON c.usage_id=u.rowid AND c.recorded=u.time WHERE u.time>=? ORDER BY u.time DESC`);
  function addUsage(time,provider,model,agent,ok,input,output,cost,latency,project,release,actor){
    transaction(()=>{
      const result=insertUsage.run(time,provider,model,agent,ok,input,output,cost,latency);
      if(project||release||actor)insertContext.run(result.lastInsertRowid,time,project,release,actor);
    });
  }
  const usageRows=db.prepare('SELECT * FROM usage WHERE time>=? AND time<? ORDER BY time DESC');
  const reserving=new Map();
  function budgetCheck(model,agent,input,output,withImages) {
    const {budget}=profile();
    if(!budget.enforce) return ()=>{};
    const limits=[[budget.daily,'day'],[budget.monthly,'month'],[budget.agents[agent],'agent']];
    if (!limits.some(([limit])=>limit!==null && limit!==undefined)) return ()=>{};
    if(withImages || model.inputPrice===null || model.outputPrice===null) throw new ProviderError('budget','Enforced budgets require configured prices and text-only requests.');
    const now=new Date(),date=day(now),month=date.slice(0,7);
    const estimate=(model.inputPrice*input+model.outputPrice*output)/1e6;
    const rows=usageRows.all(month+'-01',day(new Date(+now+86400000)));
    for(const [limit,scope] of limits){
      if(limit===null||limit===undefined) continue;
      const include=row=>scope==='month'?row.time.startsWith(month):row.time.startsWith(date)&&(scope!=='agent'||row.agent===agent);
      const total=rows.filter(include).reduce((sum,row)=>sum+(row.cost??0),0)+[...reserving.values()].filter(include).reduce((sum,row)=>sum+row.cost,0);
      if((limit===0 && (model.inputPrice || model.outputPrice)) || total+estimate>limit) throw new ProviderError('budget','The '+scope+' budget would be exceeded by this request.');
    }
    const token=Symbol();
    reserving.set(token,{time:now.toISOString(),agent,cost:estimate});
    return ()=>reserving.delete(token);
  }
  async function measured(provider,model,agent,payload,config,operation,onUsage) {
    const inputEstimate=Buffer.byteLength(payload.system??'')+Buffer.byteLength(payload.prompt??'')+64;
    const release=model?budgetCheck(model,agent,inputEstimate,config.max_tokens,payload.images?.length):()=>{};
    const start=Date.now();
    let result,ok=0;
    try {
      result=await operation();
      if(result?.truncated)throw new ProviderError('invalid','Gemini reached the output token limit before finishing. Increase maximum output tokens in Settings → Model Registry or simplify the request.');
      ok=1;
      put('health',provider.id,{lastSuccess:stamp()});
      return result;
    }finally{
      release();
      const input=Number.isFinite(result?.input)?result.input:null;
      const output=Number.isFinite(result?.output)?result.output:null;
      const cost=model && model.inputPrice!==null && model.outputPrice!==null && (ok||result?.truncated)
        ? (model.inputPrice*(input??inputEstimate)+model.outputPrice*(output??Math.ceil((result?.text?.length??0)/3)))/1e6 : null;
      const modelName=model?.name??'—';
      addUsage(stamp(),provider.name,modelName,agent,ok,input,output,cost,Date.now()-start,
        payload.projectId||null,payload.releaseId||null,payload.actorId||null);
      onUsage?.({model:modelName,input,output,cost});
    }
  }
  async function testDraft(body) {
    const {provider,model}=modelSave(body.savedId??null,body,true);
    if(!provider.enabled) throw Error('Enable the provider before testing.');
    const started=Date.now();
    const config={timeout:provider.timeout,max_tokens:Math.min(model.max,128)};
    const payload={system:'Reply with the single word OK.',prompt:'Connection test.'};
    let status;
    try{
      const credentials=secret(provider,model);
      const key=string(body.apiKey,4096);
      if(key) credentials.key=key;
      await measured(provider,model,'test',payload,config,()=>model.type==='embeddings'
        ?testEmbedding(provider,model,credentials,config.timeout)
        :generate(provider,model,credentials,config,payload));
      status={status:'connected',message:'The model answered the test request.'};
    }catch(error){status=safeStatus(error);}
    return {...status,time:stamp(),latency:Date.now()-started};
  }
  async function testConnection(kind,id) {
    const target=get(kind,id);
    if(!target) throw Error('Configuration not found.');
    const model=kind==='model'?target:null;
    const provider=model?get('provider',model.provider):target;
    if(!provider?.enabled) throw Error('Enable the provider before testing.');
    const started=Date.now();
    let result,discovered;
    try {
      const credentials=secret(provider,model);
      const config={timeout:provider.timeout,max_tokens:model?Math.min(model.max,128):1};
      const payload={system:'Reply with the single word OK.',prompt:'Connection test.'};
      if(model){
        await measured(provider,model,'test',payload,config,()=>model.type==='embeddings'
          ?testEmbedding(provider,model,credentials,config.timeout)
          :generate(provider,model,credentials,config,payload));
      }else{
        if(provider.type==='openrouter') await measured(provider,null,'test',{},config,()=>verifyCredential(provider,credentials));
        discovered=await measured(provider,null,'test',{},config,()=>discover(provider,credentials));
      }
      result={status:'connected',message:model?'The model answered the test request.':'The provider returned its model catalog.'};
    }catch(error){result=safeStatus(error);}
    const report={...result,time:stamp(),latency:Date.now()-started};
    const latest=get(kind,id);
    if(latest && JSON.stringify(latest)===JSON.stringify(target)) put(kind,id,{...latest,test:report,...(report.status==='connected'?{lastSuccess:report.time}:{}),...(discovered?{discovered}:{})});
    if(report.status!=='connected')notify({type:model?'AI_MODEL_UNAVAILABLE':'AI_PROVIDER_CONNECTION_FAILED',key:id+':'+report.time,resource:model?'model':'provider',resourceId:id});
    return report;
  }
  function deleteConfig(kind,id) {
    if(!get(kind,id)) throw Error('Configuration not found.');
    if(kind==='provider'&&all('model').some(model=>model.provider===id)) throw Error('Remove this provider’s models before deleting it.');
    transaction(()=>{
      drop.run(kind,id);
      if(kind==='provider') drop.run('health',id);
      removeSecret.run(id);
      if(kind==='model'){
        const current=profile();
        if(current.defaultModel===id) put('profile','global',{...current,defaultModel:''});
        for(const role of Object.keys(agentRoles)){
          const assigned=route(role);
          if(assigned.primary===id||assigned.fallback===id) put('route',role,{...assigned,primary:assigned.primary===id?'':assigned.primary,fallback:assigned.fallback===id?'':assigned.fallback});
        }
      }
    });
  }
  function choices() {
    return Object.fromEntries([['agent',{name:'Agent-specific model routing',vision:true}],...all('model').filter(model=>activeModel(model.id)&&model.type!=='embeddings').map(model=>[
      'model:'+model.id,{name:model.name,vision:model.capabilities.includes('images'),customSource:compatible(model,'coding'),provider:providerTypes[activeModel(model.id).provider.type].label}
    ])]);
  }
  function automaticModel(images=false) {
    const preferred=profile().defaultModel;
    const rank=model=>[model.id===preferred,model.test?.status==='connected',model.type==='code',model.max];
    const eligible=all('model').filter(model=>{
      const provider=activeModel(model.id)?.provider;
      return provider&&compatible(model,'coding')&&(!images||model.capabilities.includes('images'))&&
        (!model.test||model.test.status==='connected')&&
        (providerTypes[provider.type].local||getSecret.get(model.id)||getSecret.get(provider.id));
    });
    eligible.sort((a,b)=>{
      const left=rank(a),right=rank(b);
      for(let i=0;i<left.length;i++)if(left[i]!==right[i])return Number(right[i])-Number(left[i]);
      return a.id.localeCompare(b.id);
    });
    return eligible.length?'model:'+eligible[0].id:null;
  }
  function candidates(selection,agent) {
    if(selection==='agent'&&(!agentProfile(agent).enabled||agentProfile(agent).maxRequests===0)) return [];
    const rules=selection==='agent'?route(agent):{primary:selection.slice(6),fallback:'',parameters:{}};
    const current=profile();
    const primary=rules.primary||(!['local','agent'].includes(current.defaultModel)?current.defaultModel:'');
    return [primary,rules.fallback].filter(Boolean).map(activeModel).filter(choice=>choice && compatible(choice.model,agent)).map(choice=>({
      ...choice,
      config:{...defaults,timeout:choice.provider.timeout,...current.parameters,...choice.provider.parameters,...choice.model.parameters,...rules.parameters}
    }));
  }
  function allowsFallback(selection,role) {
    const policy=selection==='agent'?agentProfile(role).failure:'inherit';
    if(policy!=='inherit')return policy==='built-in';
    const effective=candidates(selection,role)[0]?.config.fallback;
    return effective??profile().parameters.fallback??true;
  }
  function hasRoute(role) {const configured=route(role),agent=agentProfile(role);return agent.enabled && agent.maxRequests>0 && Boolean(configured.primary||configured.fallback);}
  function vision(selection) {return candidates(selection,'planning').some(choice=>choice.model.capabilities.includes('images'));}
  async function invoke(selection,agent,payload,validate=value=>value,{maxRequests=8,onUsage,preferFallback=false,forModel}={}) {
    const matched=candidates(selection,agent).filter(choice=>!payload.images?.length||choice.model.capabilities.includes('images'));
    const policy=selection==='agent'?agentProfile(agent):null;
    if(selection==='agent'&&preferFallback&&policy?.failure!=='stop'&&matched[0]?.config.fallback!==false)matched.reverse();
    let failure,requests=0;
    const basePayload=payload;
    for(const {model,provider,config} of matched) {
      payload=forModel?{...basePayload,...forModel(model.name)}:basePayload;
      if(policy?.instructions) payload={...payload,system:payload.system+'\nAgent instructions: '+policy.instructions};
      config.max_tokens=Math.min(config.max_tokens,model.max,payload.max??Infinity);
      if(policy?.failure==='stop')config.fallback=false;
      if(['models','built-in'].includes(policy?.failure))config.fallback=true;
      const textLength=Buffer.byteLength(payload.system)+Buffer.byteLength(payload.prompt);
      if(textLength>model.context*4){
        failure=new ProviderError('invalid','The request exceeds this model’s configured context window.');
        if(config.fallback===false) break;
        continue;
      }
      for(let attempt=0;attempt<=config.retries&&requests<Math.min(policy?.maxRequests??8,maxRequests);attempt++){
        requests++;
        payload.signal?.throwIfAborted();
        try{
          const credentials=secret(provider,model);
          const result=await measured(provider,model,agent,payload,config,()=>generate(provider,model,credentials,config,payload),onUsage);
          let value;
          try{value=validate(result.text);}
          catch{throw new ProviderError('invalid','The model returned an invalid application plan. Try a model that supports structured JSON.');}
          return {value,tokens:(result.input??0)+(result.output??0),model:model.name};
        }catch(error){
          if(payload.signal?.aborted) throw error;
          failure=error;
          if(!['timeout','limited','unavailable','invalid'].includes(error.status)) break;
          if(attempt<config.retries&&requests<Math.min(policy?.maxRequests??8,maxRequests)) await new Promise(resolve=>setTimeout(resolve,200*Math.pow(2,attempt)));
        }
      }
      if(config.fallback===false) break;
    }
    if(failure){
      if(['timeout','unavailable','missing','auth'].includes(safeStatus(failure).status)){
        const model=matched[0]?.model?.id;
        notify({type:'AI_MODEL_UNAVAILABLE',key:(model??agent)+':'+Math.floor(Date.now()/300_000),resource:'model',resourceId:model});
      }
      throw new Error(safeStatus(failure).message);
    }
    return null;
  }
  function usage(search) {
    const now=new Date(),today=day(now),range=search.get('range')??'7';
    const datePattern=/^\d{4}-\d{2}-\d{2}$/;
    const start=range==='custom'?search.get('from'):day(new Date(+now-(range==='30'?29:range==='today'?0:6)*86400000));
    const end=range==='custom'?search.get('to'):today;
    if(!datePattern.test(start??'')||!datePattern.test(end??'')||start>end) throw Error('Enter a valid usage date range.');
    const rows=usageRows.all(start,end+'T23:59:59.999Z');
    function totals(items){
      const sum=key=>items.reduce((total,row)=>total+(row[key]??0),0);
      return {requests:items.length,success:sum('ok'),failed:items.length-sum('ok'),input:sum('input'),output:sum('output'),cost:sum('cost'),latency:items.length?Math.round(sum('latency')/items.length):0,
        reported:items.filter(row=>row.input!==null||row.output!==null).length,priced:items.filter(row=>row.cost!==null).length};
    }
    const groups=Object.fromEntries(['provider','model','agent'].map(key=>{
      const grouped=Map.groupBy(rows,row=>row[key]);
      return [key,[...grouped].map(([name,items])=>({name,...totals(items)}))];
    }));
    const current=usageRows.all(today.slice(0,7)+'-01',today+'T23:59:59.999Z');
    const budget=profile().budget;
    const daily=current.filter(row=>row.time.startsWith(today));
    const alerts=[[budget.daily,totals(daily).cost,'Daily'],[budget.monthly,totals(current).cost,'Monthly'],
      ...Object.entries(budget.agents).map(([role,limit])=>[limit,totals(daily.filter(row=>row.agent===role)).cost,agentRoles[role]])]
      .filter(([limit,spent])=>limit!==null && limit!==undefined && spent>=limit*(budget.threshold??80)/100).map(([limit,spent,label])=>({label,limit,spent}));
    return {start,end,totals:totals(rows),groups,alerts};
  }
  const masked=kind=>all(kind).map(value=>({
    ...value,...(kind==='provider'?get('health',value.id):{}),credential:Boolean(getSecret.get(value.id))
  }));
  function view(){
    return {providers:masked('provider'),models:masked('model'),routing:Object.fromEntries(Object.keys(agentRoles).map(role=>[role,route(role)])),
      profile:profile(),security:{encryptionReady:Boolean(encryption),passwordRequired:Boolean(process.env.STUDIO_SETTINGS_PASSWORD)},
      types:providerTypes,modelTypes,capabilities,agentRoles,defaults,general:general(),automation:automation(),
      agents:Object.fromEntries(Object.keys(agentRoles).map(role=>[role,agentProfile(role)]))};
  }
  function duplicateModel(id){
    const model=get('model',id);
    if(!model) throw Error('Model not found.');
    return modelSave(null,{...model,name:model.name.slice(0,70)+' copy'});
  }
  function credentials(kind,id,body){
    if(!get(kind,id)) throw Error('Configuration not found.');
    if(kind==='model' && body.headers!==undefined) throw Error('Custom headers belong to a provider.');
    const change=credential(id,body);
    transaction(()=>{
      persistCredential(id,change);
      const target=get(kind,id);
      put(kind,id,{...target,test:undefined,...(kind==='provider'?{discovered:undefined}:{})});
      if(kind==='provider') for(const model of all('model').filter(model=>model.provider===id)) put('model',model.id,{...model,test:undefined});
    });
  }
  function authorize(password) {
    const expected=process.env.STUDIO_SETTINGS_PASSWORD;
    if(!expected) return true;
    const a=Buffer.from(typeof password==='string'?password:''),b=Buffer.from(expected);
    return a.length===b.length && timingSafeEqual(a,b);
  }
  function recordLegacy(provider,model,release,data,latency){
    const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
    addUsage(stamp(),provider,model,'planning',Number(Boolean(data)),
      count(data?.usage?.prompt_tokens??data?.prompt_eval_count),count(data?.usage?.completion_tokens??data?.eval_count),
      null,latency,null,release??null,null);
  }
  return {workspaceGet:id=>get('workspace',id),workspacePut:(id,value)=>put('workspace',id,value),recordLegacy,ledger:since=>ledgerRows.all(since),view,choices,automaticModel,vision,invoke,hasRoute,allowsFallback,usage,agentProfile,agentSave,general,generalSave,automation,automationSave,enforceApproval,enforceWorkflow,backup,restoreBackup,diagnostics,audit,providerSave,modelSave,routeSave,profileSave,testConnection,testDraft,deleteConfig,duplicateModel,credentials,authorize,profile,close:()=>db.close()};
}
