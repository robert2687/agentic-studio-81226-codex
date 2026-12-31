import { migrate } from '../platform/sqlite.mjs';
import { createEditor } from '../editor/store.mjs';
import { cloneInto, createCloneManager, ensureCloneRoot, installProject } from './clone.mjs';
import { publishPreview, scanOutgoing } from './publish.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, cp, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { branchName, difference, fileList, git, gitAction, githubRemote, importFiles, initializeProject, inspect, mergePreview, normalizeRepo, projectId, workspaceAsset, workspaceFile, writeWorkspaceFile } from './git.mjs';

const apiOrigin='https://api.github.com';
const oauthOrigin='https://github.com';
const now=()=>new Date().toISOString();
const loginPattern=/^[a-z0-9][a-z0-9-]{0,38}$/i;
class GitHubError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const errors={
  401:'GitHub authorization has expired or was revoked. Reconnect the account.',
  403:'GitHub denied this operation. Check repository permissions, installation access, SSO, or rate limits.',
  404:'The repository is missing or the connected account cannot access it.',
  409:'GitHub cannot complete this operation for the repository’s current state.',
  422:'GitHub could not accept this request. Check the repository name or organization settings.',
  429:'GitHub is rate limiting requests. Try again later.'
};

async function github(path,token,{method='GET',body,signal}={}){
  const url=new URL(apiOrigin+path);
  let response;
  try{
    response=await fetch(url,{method,signal:AbortSignal.any([AbortSignal.timeout(15000),...(signal?[signal]:[])]),redirect:'error',headers:{
      Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Agentic-Studio',
      ...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})
    },...(body?{body:JSON.stringify(body)}:{})});
  }catch{throw new GitHubError(502,'GitHub could not be reached. Check the internet connection.');}
  if(!response.ok) throw new GitHubError(response.status,errors[response.status]??'GitHub returned HTTP '+response.status+'.');
  if(response.status===204) return null;
  try{return await response.json();}catch{throw new GitHubError(502,'GitHub returned an unreadable response.');}
}
async function pages(path,token,key){
  const items=[];
  for(let page=1;page<=10;page++){
    const values=await github(path+(path.includes('?')?'&':'?')+'per_page=100&page='+page,token);
    const list=key?values[key]:values;
    if(!Array.isArray(list)) throw new GitHubError(502,'GitHub returned an unreadable repository list.');
    items.push(...list);
    if(list.length<100) return items;
  }
  return items;
}

function repository(data){
  const fullName=normalizeRepo(data.full_name);
  return {
    id:String(data.id),name:data.name,fullName,owner:data.owner.login,
    organization:data.owner.type==='Organization',description:data.description??'',
    visibility:data.visibility??(data.private?'private':'public'),defaultBranch:data.default_branch??'main',
    url:oauthOrigin+'/'+fullName,permissions:data.permissions??null
  };
}
function identity(user){
  if(!Number.isSafeInteger(user.id)||!loginPattern.test(user.login)) throw Error('GitHub returned an unsupported account.');
  return {id:String(user.id),login:user.login,name:user.name??'',avatar:'https://avatars.githubusercontent.com/u/'+user.id+'?v=4'};
}
function credentialKey(){
  const raw=process.env.STUDIO_CREDENTIAL_KEY;
  if(!raw) return null;
  const key=Buffer.from(raw,'base64');
  return key.length===32&&key.toString('base64').replace(/=+$/,'')===raw.replace(/=+$/,'')?key:null;
}
function encrypted(key,id,value){
  if(!key) throw Error('Configure STUDIO_CREDENTIAL_KEY on the Studio server to store GitHub credentials.');
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from('github-account:'+id));
  const result=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return [iv,cipher.getAuthTag(),result].map(part=>part.toString('base64')).join('.');
}
function decrypted(key,id,value){
  try{
    const [iv,tag,data]=value.split('.').map(part=>Buffer.from(part,'base64'));
    const cipher=createDecipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from('github-account:'+id));
    cipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([cipher.update(data),cipher.final()]).toString('utf8'));
  }catch{throw new GitHubError(401,'Restore the Studio encryption key or reconnect this account.');}
}
const oauthEnv=()=>({client:process.env.STUDIO_GITHUB_CLIENT_ID,secret:process.env.STUDIO_GITHUB_CLIENT_SECRET,callback:process.env.STUDIO_GITHUB_CALLBACK_URL});
async function exchange(parameters){
  const {client,secret}=oauthEnv();
  let response;
  try{
    response=await fetch(oauthOrigin+'/login/oauth/access_token',{
      method:'POST',signal:AbortSignal.timeout(15000),redirect:'error',
      headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:client,client_secret:secret,...parameters})
    });
  }catch{throw new GitHubError(502,'GitHub authorization is temporarily unavailable.');}
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.access_token||data.error) throw new GitHubError(401,'GitHub could not authorize this account. Reconnect to continue.');
  return {token:data.access_token,refresh:data.refresh_token??null,expires:data.expires_in?Date.now()+1000*data.expires_in:null};
}

export async function createSourceControl({dir,buildFiles,settings,runInfo=()=>null,notify=()=>{}}){
  const root=join(dir,'git-projects');
  await mkdir(root,{recursive:true,mode:0o700});
  await ensureCloneRoot(root);
  const filename=join(dir,'github.sqlite');
  const db=new DatabaseSync(filename);
  await chmod(filename,0o600);
  const columns=db.prepare('PRAGMA table_info(assistant_messages)').all().map(row=>row.name);
  try{migrate(db,'GitHub and editor',[`
    CREATE TABLE IF NOT EXISTS github_accounts (id TEXT PRIMARY KEY, profile TEXT NOT NULL, credential TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS git_projects (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS git_projects_run ON git_projects (json_extract(data,'$.run')) WHERE json_extract(data,'$.run') IS NOT NULL;
  `,`
    CREATE TABLE IF NOT EXISTS editor_history (project TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(project, seq));
    CREATE TABLE IF NOT EXISTS editor_cursor (project TEXT PRIMARY KEY, seq INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS editor_snapshots (project TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, created TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(project,id));
  `,`
    CREATE TABLE IF NOT EXISTS assistant_messages(project TEXT NOT NULL,role TEXT NOT NULL,content TEXT NOT NULL,created TEXT NOT NULL);
    ${columns.includes('conversation')?'':"ALTER TABLE assistant_messages ADD COLUMN conversation TEXT NOT NULL DEFAULT 'main';"}
    ${columns.includes('execution')?'':'ALTER TABLE assistant_messages ADD COLUMN execution TEXT;'}
    CREATE INDEX IF NOT EXISTS assistant_history ON assistant_messages(project,conversation,created);
    CREATE TABLE IF NOT EXISTS assistant_threads(project TEXT, id TEXT, title TEXT NOT NULL, created INTEGER, updated INTEGER, PRIMARY KEY(project,id));
    CREATE TABLE IF NOT EXISTS assistant_jobs(id TEXT PRIMARY KEY,project TEXT,conversation TEXT,owner TEXT,tool TEXT,mode TEXT,model TEXT,status TEXT,created INTEGER,updated INTEGER,error TEXT,proposal TEXT,summary TEXT);
    CREATE INDEX IF NOT EXISTS assistant_project_jobs ON assistant_jobs(project,conversation,created);
    CREATE TABLE IF NOT EXISTS assistant_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT,job TEXT,event TEXT,data TEXT);
    CREATE INDEX IF NOT EXISTS assistant_job_events ON assistant_events(project,job,seq);
    CREATE INDEX IF NOT EXISTS assistant_owner ON assistant_jobs(owner,project,created);
    CREATE INDEX IF NOT EXISTS assistant_approval ON assistant_jobs(project,proposal);
  `,`
    CREATE TABLE IF NOT EXISTS assistant_approvals(id TEXT PRIMARY KEY,project TEXT NOT NULL,conversation TEXT NOT NULL,owner TEXT NOT NULL,
      operation TEXT NOT NULL,arguments TEXT NOT NULL,resources TEXT NOT NULL,risk TEXT NOT NULL,expires INTEGER NOT NULL,
      status TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,payload TEXT);
    CREATE INDEX IF NOT EXISTS assistant_decisions ON assistant_approvals(project,conversation,status,created);
    CREATE TABLE IF NOT EXISTS assistant_decision_log(seq INTEGER PRIMARY KEY,project TEXT,approval TEXT,status TEXT,created INTEGER);
    CREATE INDEX IF NOT EXISTS assistant_decision_history ON assistant_decision_log(project,approval,seq);
    CREATE TRIGGER IF NOT EXISTS assistant_record_request AFTER INSERT ON assistant_approvals BEGIN
      INSERT INTO assistant_decision_log(project,approval,status,created) VALUES(NEW.project,NEW.id,NEW.status,NEW.created);
    END;
    CREATE TRIGGER IF NOT EXISTS assistant_record_decision AFTER UPDATE OF status ON assistant_approvals WHEN NEW.status<>OLD.status BEGIN
      INSERT INTO assistant_decision_log(project,approval,status,created) VALUES(NEW.project,NEW.id,NEW.status,NEW.updated);
    END;
    CREATE TABLE IF NOT EXISTS assistant_delegations(project TEXT,conversation TEXT,run TEXT PRIMARY KEY,execution TEXT NOT NULL);

  `]);}catch(error){db.close();throw error;}
  const key=credentialKey(),authorizations=new Map(),refreshing=new Map(),locks=new Set();
  const repositoryIndex=new Map();
  const accountRow=db.prepare('SELECT * FROM github_accounts WHERE id=?');
  const allAccounts=db.prepare('SELECT profile FROM github_accounts ORDER BY id');
  const storeAccount=db.prepare('INSERT INTO github_accounts VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET profile=excluded.profile,credential=excluded.credential');
  const dropAccount=db.prepare('DELETE FROM github_accounts WHERE id=?');
  const projectRow=db.prepare('SELECT data FROM git_projects WHERE id=?');
  const allProjects=db.prepare('SELECT data FROM git_projects ORDER BY rowid DESC');
  const projectForRun=db.prepare("SELECT data FROM git_projects WHERE json_extract(data,'$.run')=?");
  const saveProject=db.prepare('INSERT INTO git_projects VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
  const projects=()=>allProjects.all().map(row=>JSON.parse(row.data));
  const accounts=()=>allAccounts.all().map(row=>JSON.parse(row.profile));
  const save=project=>{saveProject.run(project.id,JSON.stringify(project));return project;};
  const lookup=id=>{
    if(!projectId.test(id)) throw Error('Invalid project.');
    const row=projectRow.get(id);
    if(!row) throw new GitHubError(404,'Source control project not found.');
    return JSON.parse(row.data);
  };
  const get=id=>{
    const project=lookup(id);
    if(project.deletedAt)throw new GitHubError(410,'Restore this project from Trash before opening it.');
    return project;
  };
  const path=id=>join(root,id);
  const usingAccount=id=>{
    const row=accountRow.get(id);
    if(!row) throw new GitHubError(401,'Connect or select a GitHub account.');
    return row;
  };
  function updateProfile(id,changes){
    const row=accountRow.get(id);
    if(row) storeAccount.run(id,JSON.stringify({...JSON.parse(row.profile),...changes}),row.credential);
  }
  async function getToken(id){
    if(!id) return undefined;
    const row=usingAccount(id);
    const credential=decrypted(key,id,row.credential);
    if(!credential.expires||credential.expires-Date.now()>60000) return credential.token;
    if(!credential.refresh) throw new GitHubError(401,'The GitHub token has expired. Reconnect this account.');
    if(refreshing.has(id)) return refreshing.get(id);
    const promise=(async()=>{
      try{
        const changed=await exchange({grant_type:'refresh_token',refresh_token:credential.refresh});
        const latest=usingAccount(id);
        if(latest.credential!==row.credential) throw new GitHubError(409,'The GitHub account changed during refresh. Try again.');
        storeAccount.run(id,JSON.stringify({...JSON.parse(latest.profile),status:'connected'}),encrypted(key,id,changed));
        return changed.token;
      }catch(error){if(accountRow.get(id)?.credential===row.credential) updateProfile(id,{status:'reauthorize'});throw error;}
      finally{refreshing.delete(id);}
    })();
    refreshing.set(id,promise);
    return promise;
  }
  async function api(account,path,options){
    try{return await github(path,await getToken(account),options);}
    catch(error){if(account&&error.status===401) updateProfile(account,{status:'reauthorize'});throw error;}
  }
  async function authorizeAccount(credential,type,expected){
    if(!key) throw Error('Configure STUDIO_CREDENTIAL_KEY before connecting an account.');
    const profile=identity(await github('/user',credential.token));
    if(expected&&expected!==profile.id) throw Error('Reconnect using the original GitHub account.');
    repositoryIndex.delete(profile.id);
    const previous=accountRow.get(profile.id);
    const info={...(previous?JSON.parse(previous.profile):{}),...profile,type,status:'connected',authenticatedAt:now()};
    storeAccount.run(profile.id,JSON.stringify(info),encrypted(key,profile.id,credential));
    return info;
  }
  function oauthReady(){const {client,secret,callback}=oauthEnv();return Boolean(client&&secret&&callback&&key);}
  const status=()=>({accounts:accounts(),projects:projects().filter(project=>!project.archivedAt&&!project.deletedAt),encryptionReady:Boolean(key),oauthReady:oauthReady()});
  function startOAuth(host,reconnect,https=false){
    if(!oauthReady()) throw Error('Set the GitHub App client ID, secret, callback URL, and Studio encryption key.');
    const {client,callback}=oauthEnv();
    const url=new URL(callback);
    if(url.origin!==(https?'https://':'http://')+host||url.pathname!=='/api/github/oauth/callback'||url.search||url.hash||url.username||url.password) throw Error('Open Studio using the origin configured in STUDIO_GITHUB_CALLBACK_URL.');
    const account=reconnect?JSON.parse(usingAccount(reconnect).profile):null;
    const state=randomBytes(32).toString('hex'),verifier=randomBytes(32).toString('base64url');
    for(const [id,entry] of authorizations) if(entry.expires<Date.now()) authorizations.delete(id);
    if(authorizations.size>=100) throw Error('Wait for a previous authorization to expire, then try again.');
    authorizations.set(state,{expires:Date.now()+600000,callback,verifier,reconnect});
    const authorize=new URL(oauthOrigin+'/login/oauth/authorize');
    authorize.search=new URLSearchParams({
      client_id:client,redirect_uri:callback,state,
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',scope:'offline_access',
      ...(account?{login:account.login}:{prompt:'select_account'})
    }).toString();
    return {url:authorize.href,cookie:'studio-gh-state='+state+'; HttpOnly; SameSite=Lax; Path=/api/github/oauth/callback; Max-Age=600'+(https?'; Secure':'')};
  }
  async function finishOAuth(query,cookie,host){
    const state=query.get('state'), code=query.get('code');
    const session=authorizations.get(state);
    const binding=/(?:^|; )studio-gh-state=([a-f0-9]{64})(?:;|$)/.exec(cookie??'')?.[1];
    if(!session||session.expires<Date.now()||state!==binding||new URL(session.callback).host!==host) throw Error('GitHub authorization expired or the session did not match.');
    authorizations.delete(state);
    if(!code||query.has('error')) throw Error('GitHub authorization was cancelled or declined.');
    const token=await exchange({grant_type:'authorization_code',code,code_verifier:session.verifier,redirect_uri:session.callback});
    return authorizeAccount(token,'app',session.reconnect);
  }
  async function connectToken(token,reconnect){
    if(typeof token!=='string'||!/^[a-z0-9_]{20,300}$/i.test(token)) throw Error('Enter a valid GitHub personal access token.');
    return authorizeAccount({token,refresh:null,expires:null},'token',reconnect);
  }
  async function repoList(id){
    const account=JSON.parse(usingAccount(id).profile),token=await getToken(id);
    const credential=usingAccount(id).credential;
    let list,organizations=[];
    if(account.type==='app'){
      const installs=await pages('/user/installations',token,'installations');
      organizations=installs.filter(install=>install.account?.type==='Organization').map(install=>install.account.login);
      list=[];
      // Keep requests sequential so organization installations do not burst the API limit.
      for(const item of installs) list.push(...await pages('/user/installations/'+Number(item.id)+'/repositories',token,'repositories'));
    }else{
      list=await pages('/user/repos?affiliation=owner,collaborator,organization_member&sort=updated',token);
      try{organizations=(await pages('/user/orgs',token)).map(org=>org.login);}catch(error){if(![403,404].includes(error.status))throw error;}
    }
    const result=[...new Map(list.map(value=>[value.id,repository(value)])).values()];
    organizations=[...new Set([...organizations,...result.filter(repo=>repo.organization).map(repo=>repo.owner)])];
    const synchronizedAt=now();
    if(accountRow.get(id)?.credential!==credential)throw new GitHubError(409,'The GitHub account changed during synchronization. Try again.');
    updateProfile(id,{organizations,synchronizedAt,status:'connected'});
    repositoryIndex.set(id,result.map(item=>item.fullName).slice(0,2000));
    return {repositories:result,synchronizedAt,organizations};
  }
  async function describe(account,name,withCommit=false){
    const meta=repository(await api(account,'/repos/'+normalizeRepo(name)));
    if(withCommit){
      try{
        const commit=await api(account,'/repos/'+meta.fullName+'/commits/'+encodeURIComponent(meta.defaultBranch));
        meta.latestCommit={sha:commit.sha,subject:commit.commit?.message?.split('\n')[0]??''};
      }catch(error){if(![404,409].includes(error.status)) throw error;}
    }
    return meta;
  }
  async function createRepo(body){
    if(typeof body.name!=='string'||!/^[a-z0-9._-]{1,100}$/i.test(body.name)||['.','..'].includes(body.name)) throw Error('Enter a valid repository name.');
    if(!['private','public'].includes(body.visibility)) throw Error('Choose private or public visibility.');
    if(body.visibility==='public'&&body.confirmPublic!==true) throw Error('Confirm creating a public repository.');
    const description=typeof body.description==='string'?body.description.trim().slice(0,350):'';
    const org=body.organization;
    if(org&&!loginPattern.test(org)) throw Error('Enter a valid organization.');
    await getToken(body.account);
    if(!body.account) throw Error('Connect and select a GitHub account first.');
    const result=await api(body.account,org?'/orgs/'+org+'/repos':'/user/repos',{method:'POST',body:{name:body.name,description,private:body.visibility==='private',auto_init:false}});
    return repository(result);
  }
  async function exclusive(id,fn){
    if(locks.has(id)) throw Error('Another Git operation is running for this project.');
    locks.add(id);
    try{return await fn();}
    finally{locks.delete(id);}
  }
  const clones=createCloneManager({root,save:project=>{
    const saved=save(project);
    notify({type:'GITHUB_SYNC_COMPLETED',key:project.id+':clone',resource:'github',resourceId:project.id,project:project.id});
    return saved;
  },authenticate:async({account,repository:repo},signal)=>{
    const token=await getToken(account);
    signal.throwIfAborted();
    try{return {remote:repository(await github('/repos/'+repo,token,{signal})),token};}
    catch(error){if(account&&error.status===401)updateProfile(account,{status:'reauthorize'});throw error;}
  }});
  async function createProject(body,starterFiles){
    const run=body.run||null;
    if(run&&!projectId.test(run)) throw Error('Invalid Studio run.');
    return exclusive(run??randomUUID(),async()=>{
      if(run&&projectForRun.get(run)) throw Error('This build already has a source control project.');
      const files=run?buildFiles(run):starterFiles;
      if(run&&!files) throw Error('Open a released build before creating a source control project.');
      const name=typeof body.name==='string'?body.name.trim().slice(0,100):'';
      const remote=body.repository?await describe(body.account,body.repository):null;
      if(!remote&&!files) throw Error('Choose a released build or a GitHub repository.');
      const account=remote?(body.account||null):null;
      const token=await getToken(account);
      await ensureCloneRoot(root);
      const id=randomUUID(),temporary=await mkdtemp(join(root,'import-'));
      try{
        if(remote) await cloneInto(temporary,{repository:remote.fullName,token});
        else await initializeProject(temporary,files);
        if(remote&&files&&body.includeBuild!==false) await importFiles(temporary,files);
        return await installProject(temporary,path(id),()=>save({id,name:name||remote?.name||'Generated build',run,account,remote,origin:remote?'cloned':'local',synchronizedAt:remote?now():null}));
      }finally{await rm(temporary,{recursive:true,force:true});}
    });
  }
  async function projectRemote(id,body){
    return exclusive(id,async()=>{
      const project=get(id),cwd=path(id);
      const old=project.remote;
      if(!body.repository){
        if(old) await git(cwd,['remote','remove','origin']);
        return save({...project,remote:null,account:null,synchronizedAt:null});
      }
      const account=body.account||null,remote=await describe(account,body.repository);
      const url=githubRemote(remote.fullName);
      if(old) await git(cwd,['remote','set-url','origin',url]);
      else await git(cwd,['remote','add','origin',url]);
      return save({...project,remote,account,origin:project.origin==='cloned'?'cloned':'linked',synchronizedAt:null});
    });
  }
  async function githubProject(id){
    const project=get(id);
    if(!project.remote) throw Error('Connect a GitHub repository first.');
    return {account:project.account,path:'/repos/'+project.remote.fullName,project};
  }
  const pullNumber=value=>{
    if(!/^[1-9]\d{0,8}$/.test(String(value))) throw Error('Enter a valid pull request number.');
    return Number(value);
  };
  function pullSummary(item){
    return {number:item.number,title:item.title,state:item.state,draft:item.draft,head:item.head?.ref,base:item.base?.ref,
      body:item.body??'',author:item.user?.login,updatedAt:item.updated_at,url:item.html_url};
  }
  async function listPulls(id,state='open'){
    const project=await githubProject(id);
    if(!['open','closed','all'].includes(state)) throw Error('Choose a pull request status.');
    return (await api(project.account,project.path+'/pulls?per_page=50&state='+state)).map(pullSummary);
  }
  async function pullDetails(id,number){
    const project=await githubProject(id);
    const prefix=project.path+'/pulls/'+pullNumber(number);
    const [pull,files,reviews]=await Promise.all([
      api(project.account,prefix),api(project.account,prefix+'/files?per_page=100'),api(project.account,prefix+'/reviews?per_page=100')
    ]);
    return {pull:pullSummary(pull),files:files.map(file=>({path:file.filename,status:file.status,additions:file.additions,deletions:file.deletions,patch:file.patch??''})),
      reviews:reviews.map(review=>({user:review.user?.login??'Unknown',state:review.state,body:review.body??'',time:review.submitted_at}))};
  }
  async function listActions(id,signal){
    const project=await githubProject(id);
    const data=await api(project.account,project.path+'/actions/runs?per_page=30',{signal});
    return data.workflow_runs.map(item=>({name:item.name??item.display_title,status:item.status,conclusion:item.conclusion,branch:item.head_branch,
      event:item.event,started:item.created_at,url:item.html_url}));
  }
  function message(value,limit,required=false){
    if(typeof value!=='string' || value.length>limit || (required&&!value.trim())) throw Error('Enter valid text for this GitHub operation.');
    return value.trim();
  }
  async function createPull(id,body){
    const project=await githubProject(id);
    settings.enforceWorkflow?.('pullRequest');
    settings.enforceApproval?.('pullRequest',body.confirm);
    if(!project.account) throw Error('Connect an authorized GitHub account.');
    const head=await branchName(path(id),body.head),base=await branchName(path(id),body.base);
    if(head===base) throw Error('Select different base and head branches.');
    return pullSummary(await api(project.account,project.path+'/pulls',{method:'POST',body:{
      head,base,title:message(body.title,250,true),body:message(body.body??'',15000),draft:body.draft===true
    }}));
  }
  async function reviewPull(id,number,body){
    const project=await githubProject(id);
    if(!project.account||body.confirm!==true) throw Error('Connect a GitHub account and confirm the review.');
    if(!['COMMENT','APPROVE','REQUEST_CHANGES'].includes(body.event)) throw Error('Select a review type.');
    const review=await api(project.account,project.path+'/pulls/'+pullNumber(number)+'/reviews',{method:'POST',body:{
      event:body.event,body:message(body.body??'',15000,body.event!=='APPROVE')
    }});
    return {state:review.state,url:review.html_url};
  }
  async function publish(id,body){
    return exclusive(id,async()=>{
      const project=get(id),cwd=path(id);
      if(body.confirm!==true) throw Error('Review the staged changes and explicitly confirm publication.');
      if(!project.remote||!project.account) throw Error('Connect a GitHub account with write access to this project.');
      const planned=await publishPreview(cwd);
      if(planned.stamp!==body.stamp) throw Error('The index or branch changed. Refresh the publishing preview.');
      if(planned.findings.length) throw Error('Potential secrets detected. Remove them from the staged files before publishing.');
      const actual=await describe(project.account,project.remote.fullName);
      if(actual.visibility==='public'&&body.confirmPublic!==true) throw Error('Confirm publishing to this public repository.');
      if(actual.permissions?.push===false) throw Error('The connected account cannot push to this repository.');
      const remote=githubRemote(actual.fullName),token=await getToken(project.account);
      if((await git(cwd,['remote','get-url','origin'])).output.trim()!==remote) throw Error('Reconnect the GitHub remote before publishing.');
      const destination=await branchName(cwd,body.destination);
      await gitAction(cwd,'fetch',{},{remote,token});
      if(planned.head&& (await scanOutgoing(cwd,destination)).length) throw Error('Potential secrets were found in outgoing commits. Clean the local history before publishing.');
      const identity=JSON.parse(usingAccount(project.account).profile);
      const author={name:identity.login,email:identity.id+'+'+identity.login+'@users.noreply.github.com'};
      if(planned.files.length) await gitAction(cwd,'commit',{message:message(body.message,4000,true)},{author});
      if(!planned.files.length&&!planned.head) throw Error('Stage at least one file before publishing.');
      await gitAction(cwd,'push',{destination},{remote,token});
      save({...project,remote:actual,synchronizedAt:now()});
      const result=await inspect(cwd);
      notify({type:'GITHUB_SYNC_COMPLETED',key:id+':publish:'+result.head,resource:'github',resourceId:id,project:id});
      return {head:result.head,branch:destination,url:actual.url+'/commit/'+result.head};
    });
  }
  async function action(id,name,body){
    return exclusive(id,async()=>{
      const project=get(id), cwd=path(id);
      const network=['fetch','pull','push'].includes(name);
      const remote=project.remote?githubRemote(project.remote.fullName):null;
      const token=network?await getToken(project.account):undefined;
      if(name==='push'){
        if(body.confirm!==true) throw Error('Explicitly approve pushing these commits to GitHub.');
        if(!project.remote || !token) throw Error('Connect a GitHub account with write access to push.');
        const actual=await describe(project.account,project.remote.fullName);
        if(actual.visibility!==project.remote.visibility) save({...project,remote:actual});
        if(actual.visibility==='public'&&body.confirmPublic!==true) throw Error('This repository is public. Refresh and explicitly confirm the push.');
        if(actual.permissions?.push===false) throw Error('The connected GitHub account does not have permission to push.');
      }
      if(network&&remote){
        const configured=(await git(cwd,['remote','get-url','origin'])).output.trim();
        if(configured!==remote) throw Error('The saved GitHub remote does not match the repository. Reconnect it first.');
      }
      const identity=project.account&&accountRow.get(project.account);
      const profile=identity?JSON.parse(identity.profile):null;
      const author=profile?{name:profile.login,email:profile.id+'+'+profile.login+'@users.noreply.github.com'}:undefined;
      try{await gitAction(cwd,name,body,{remote,token,author});}
      catch(error){
        if(name==='pull'&&/fast[- ]forward|commit or move|would be overwritten|conflict/i.test(error.message)){
          notify({type:'GITHUB_SYNC_CONFLICT',key:id+':'+Math.floor(Date.now()/60_000),resource:'github',resourceId:id,project:id});
        }
        throw error;
      }
      if(network){
        const at=now();
        save({...get(id),synchronizedAt:at});
        notify({type:'GITHUB_SYNC_COMPLETED',key:id+':'+name+':'+at,resource:'github',resourceId:id,project:id});
      }
      return {project:get(id),...await inspect(cwd)};
    });
  }
  async function syncBuild(id){
    return exclusive(id,async()=>{
      const project=get(id),files=buildFiles(project.run);
      if(!files) throw Error('This project has no released build to import.');
      await importFiles(path(id),files);
      return {project,...await inspect(path(id))};
    });
  }
  async function suggest(id,selection){
    settings.enforceWorkflow?.('commit');
    const state=await inspect(path(get(id).id));
    const files=state.files.filter(file=>file.staged);
    if(!files.length) throw Error('Stage at least one change first.');
    if(selection?.startsWith('model:')||selection==='agent'){
      const result=await settings.invoke(selection,'coding',{
        system:'Write a concise Git commit title under 72 characters. Use only the listed staged file paths and status codes. Do not invent intent. Return one line.',
        prompt:JSON.stringify(files.slice(0,70).map(({path,code})=>({path,code}))),max:100
      });
      if(result?.value) return {message:result.value.trim().split('\n')[0].slice(0,100),model:result.model};
    }
    return {message:files.length===1?'Update '+files[0].path:'Update '+files.length+' project files',model:null};
  }
  async function duplicate(id,name){
    return exclusive(id,async()=>{
      const original=get(id);
      const identifier=randomUUID(),temporary=await mkdtemp(join(root,'copy-'));
      try{
        await cp(path(id),temporary,{recursive:true,dereference:false,verbatimSymlinks:true,
          filter:source=>!['.git','node_modules'].includes(basename(source))});
        await git(temporary,['init','-b','main']);
        await rename(temporary,path(identifier));
        return save({id:identifier,name,run:null,account:null,remote:null,synchronizedAt:null,editorCopyOf:original.id,editorSourceRun:original.run??original.editorSourceRun??null});
      }finally{await rm(temporary,{recursive:true,force:true});}
    });
  }
  async function manageProject(id,body,{busy=()=>false,purgeMcp=()=>{}}={}){
    const action=body.action;
    if(!['rename','duplicate','archive','restore','trash','permanent'].includes(action))throw Error('Choose a project action.');
    const name=typeof body.name==='string'?body.name.trim():'';
    if(['rename','duplicate'].includes(action)&&(!name||name.length>100||/[\x00-\x1f\x7f]/.test(name)))throw Error('Use a project name between 1 and 100 characters.');
    if(action==='duplicate'){
      const original=get(id);
      if(original.archivedAt||original.deletedAt)throw Error('Restore this project before duplicating it.');
      return duplicate(id,name);
    }
    return exclusive(id,async()=>{
      const project=lookup(id),studioModifiedAt=now();
      if(['archive','trash','permanent'].includes(action)&&busy(project))throw new GitHubError(409,'Wait for active project jobs to finish before changing its lifecycle.');
      if(action==='permanent'){
        if(!project.deletedAt||body.confirm!==true||body.name!==project.name)throw new GitHubError(409,'Move the project to Trash and confirm its exact name before permanently deleting it.');
        await ensureCloneRoot(root);
        const folder=path(id);
        const metadata=await lstat(folder).catch(error=>{if(error.code!=='ENOENT')throw error;});
        if(metadata&&!metadata.isDirectory())throw new GitHubError(409,'The project storage is not a managed directory.');
        save({...project,deletionStatus:'purging'});
        purgeMcp(id);
        try{await rm(folder,{recursive:true,force:true});}
        catch{throw new GitHubError(500,'Could not remove local project files. Check folder permissions and retry permanent deletion.');}
        db.exec('BEGIN IMMEDIATE');
        try{
          for(const table of ['editor_history','editor_cursor','editor_snapshots','assistant_messages','assistant_threads','assistant_jobs','assistant_events','assistant_approvals','assistant_decision_log','assistant_delegations'])db.prepare('DELETE FROM '+table+' WHERE project=?').run(id);
          db.prepare('DELETE FROM git_projects WHERE id=?').run(id);
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error;}
        return {id,deleted:true};
      }
      if(project.deletionStatus==='purging')throw new GitHubError(409,'Retry permanent deletion to finish removing this project.');
      if(action==='restore'){
        await ensureCloneRoot(root);
        const folder=await lstat(path(id)).catch(()=>null);
        if(!folder?.isDirectory())throw new GitHubError(409,'Restore the local project directory before recovering this project.');
        return save({...project,studioModifiedAt,archivedAt:null,deletedAt:null,deletionStatus:null,deletedBy:null});
      }
      if(project.deletedAt)throw Error('This project is in Recently Deleted.');
      if(action==='rename')return save({...project,name,studioModifiedAt});
      if(action==='archive')return save({...project,studioModifiedAt,archivedAt:studioModifiedAt});
      if(body.confirm!==true)throw Error('Confirm moving this project to Recently Deleted.');
      return save({...project,studioModifiedAt,deletedAt:studioModifiedAt,deletionStatus:'trashed',deletedBy:'local-workspace'});
    });
  }
  async function openRunProject(id,name){
    const row=projectForRun.get(id);
    if(row)return get(JSON.parse(row.data).id);
    try{return await createProject({run:id,name});}
    catch(error){
      const linked=projectForRun.get(id);
      if(linked)return get(JSON.parse(linked.data).id);
      throw error;
    }
  }
  const editor=createEditor({db,getProject:get,projectPath:path,exclusive,settings,duplicate,runInfo});
  return {
    async dependabot(id){
      const project=await githubProject(id);
      if(!project.account)throw Error('Connect a GitHub account first.');
      const results=await api(project.account,project.path+'/dependabot/alerts?state=open&per_page=100');
      return results.map(a=>({number:a.number,severity:a.security_advisory?.severity,package:a.dependency?.package?.name}));
    },
    editor,openRunProject,clones,projectCatalog:projects,manageProject,createStarter:(name,files)=>createProject({name},files),
    status,startOAuth,finishOAuth,connectToken,searchRepositories:()=>accounts().filter(item=>item.status==='connected').flatMap(item=>repositoryIndex.get(item.id)??[]),
    disconnect:id=>{if(!dropAccount.run(id).changes)throw Error('GitHub account not found.');repositoryIndex.delete(id);},
    repoList,describe,createRepo,createProject,projectRemote,action,suggest,syncBuild,listPulls,pullDetails,listActions,createPull,reviewPull,publish,
    publishPreview:id=>publishPreview(path(get(id).id)),
    project:async id=>({project:get(id),...await inspect(path(id))}),
    listFiles:id=>fileList(path(get(id).id)),
    readFile:(id,name)=>workspaceFile(path(get(id).id),name),
    captureTestSource:(id,include)=>exclusive(id,async()=>{
      const cwd=path(get(id).id);
      const files=new Map(),skipped=[];
      let bytes=0;
      for(const name of (await fileList(cwd)).filter(include)){
        const asset=await workspaceAsset(cwd,name).catch(()=>{skipped.push(name);return null;});
        if(!asset)continue;
        bytes+=asset.length;
        if(bytes>24_000_000)throw Error('The isolated source snapshot exceeds 24 MB.');
        files.set(name,asset);
      }
      return {files,skipped};
    }),
    diff:(id,body)=>difference(path(get(id).id),body),
    mergePreview:(id,target)=>mergePreview(path(get(id).id),target),
    writeFile:(id,body)=>exclusive(id,async()=>{
      get(id);
      if(body.create!==true&&typeof body.expected!=='string') throw Error('Open the current working file before saving.');
      await writeWorkspaceFile(path(id),body.path,body.contents,{create:body.create===true,expected:body.expected});
      return {saved:true};
    }),
    refreshAccount:async id=>{
      const profile=identity(await api(id,'/user'));
      updateProfile(id,{...profile,status:'connected',authenticatedAt:now()});
      return accounts().find(account=>account.id===id);
    },
    close:()=>db.close()
  };
}
