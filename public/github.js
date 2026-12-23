import { enhanceEditor } from './appearance.js';
import { parsePatch, pairedRows } from './git-diff.js';

const el=(tag,text,className)=>{
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  if(className)item.className=className;
  return item;
};
function button(text,action,style='subtle') {
  const item=el('button',text,style);
  item.type='button';
  item.onclick=event=>action(event.currentTarget);
  return item;
}
const row=(...children)=>{const container=el('div',undefined,'git-actions');container.append(...children);return container;};
const field=(name,control)=>{const item=el('label',undefined,'config-field');item.append(el('span',name),control);return item;};
const input=(value='',type='text')=>{const control=el('input');control.type=type;control.value=value;return control;};
function select(items,value){
  const control=el('select');
  for(const [id,title] of items){const option=el('option',title);option.value=id;control.append(option);}
  if(value!==undefined) control.value=value;
  return control;
}
function card(title,...children){const item=el('section',undefined,'config-card');item.append(el('h3',title),...children);return item;}
function link(title,url){
  const item=el('a',title,'text-link');
  item.href=url;item.target='_blank';item.rel='noreferrer noopener';return item;
}
function badges(text,kind){
  const badge=el('span',text,'config-badge');badge.dataset.status=kind;return badge;
}
const timestamp=value=>value?new Date(value).toLocaleString():'—';
const short=value=>value?.slice(0,8)||'—';
const message=(text)=>el('p',text,'config-description');
const repoPerms=repo=>repo?.permissions?Object.entries(repo.permissions).filter(([,allowed])=>allowed).map(([name])=>name).join(', ')||'None reported':'Not reported';
function announce(target,value='',error=false){
  target.textContent=value;
  target.classList.toggle('error',error);
}

async function request(path='',method='GET',body){
  const response=await fetch('/api/github'+path,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  if(!response.ok) throw Object.assign(Error(data.error??'GitHub request failed.'),{status:response.status});
  return data;
}
async function session(password=''){
  const result=await fetch('/api/settings/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
  if(!result.ok) throw Object.assign(Error((await result.json()).error),{status:result.status});
}
async function status(){
  try{return await request();}
  catch(error){
    if(error.status!==401)throw error;
    await session();
    return request();
  }
}
function dialog(title,content,onSubmit,{submit='Save',extra=[]}={}){
  const popup=el('dialog',undefined,'git-dialog');
  popup.setAttribute('aria-label',title);
  const form=el('form');
  const error=el('p',undefined,'config-live error');error.role='alert';
  const save=el('button',submit,'primary');save.type='submit';
  form.append(content,error,row(...extra,button('Cancel',()=>popup.close()),save));
  popup.append(el('h2',title),form);
  document.body.append(popup);
  popup.onclose=()=>popup.remove();
  form.onsubmit=async event=>{
    event.preventDefault();
    save.disabled=true;
    try{await onSubmit();popup.close();}
    catch(failure){announce(error,failure.message,true);}
    finally{save.disabled=false;}
  };
  popup.showModal();
  return popup;
}
const cloneLabels={VALIDATING:'Validating',AUTHENTICATING:'Authenticating',CLONING:'Cloning',CHECKING_OUT:'Checking out',
  INDEXING:'Indexing',READY:'Ready',FAILED:'Failed',CANCELLED:'Cancelled'};
const cloneTerminal=new Set(['READY','FAILED','CANCELLED']);
export function openCloneDialog({repository='',account='',openProject=id=>{location.hash='edit/project/'+id;}}={}){
  const popup=el('dialog',undefined,'git-dialog clone-dialog');
  popup.setAttribute('aria-label','Clone GitHub Repository');
  const form=el('form'),url=input(repository),name=input(),branch=input();
  url.required=true;url.placeholder='https://github.com/owner/repository.git';url.spellcheck=false;
  const accounts=select([['','Public access']],''),destination=select([['workspace','Studio workspace · git-projects']],'workspace');
  const mode=select([['full','Full Clone'],['shallow','Shallow Clone'],['branch','Specific Branch']],'full');
  mode.onchange=()=>{branch.required=mode.value==='branch';};
  name.maxLength=100;branch.maxLength=160;
  const fields=el('div',undefined,'config-fields');
  fields.append(field('Repository URL',url),field('GitHub Account',accounts),field('Destination Directory',destination),
    field('Project Name',name),field('Branch',branch),field('Clone Mode',mode));
  const live=el('p',undefined,'config-live');live.role='status';
  const details=el('dl',undefined,'config-description');
  const logs=el('pre',undefined,'clone-progress');logs.setAttribute('aria-label','Git process output');logs.hidden=true;
  const start=el('button','Clone Repository','primary');start.type='submit';start.disabled=true;
  let job,stream,timer,polling,pending=false;
  const busy=()=>pending||job&&!cloneTerminal.has(job.status);
  const cancel=button('Cancel',async()=>{
    if(!job||cloneTerminal.has(job.status)){popup.close();return;}
    cancel.disabled=true;
    try{await request('/clones/'+job.id,'DELETE');announce(live,'Cancelling clone…');}
    catch(error){announce(live,error.message,true);cancel.disabled=false;}
  });
  const open=button('Open Project',()=>{popup.close();openProject(job.projectId);},'primary');open.hidden=true;
  form.append(fields,live,details,logs,row(cancel,start,open));popup.append(el('h2','Clone GitHub Repository'),form);
  document.body.append(popup);
  popup.oncancel=event=>{if(busy())event.preventDefault();};
  function stop(){
    stream?.close();clearInterval(timer);clearTimeout(polling);
  }
  popup.onclose=()=>{stop();popup.remove();};
  function renderDetails(){
    const elapsed=Math.max(0,Math.floor(((cloneTerminal.has(job.status)?Date.parse(job.updatedAt):Date.now())-Date.parse(job.startedAt))/1000));
    details.replaceChildren(...[['Repository',job.repository],['Branch',job.branch||'Repository default'],['Destination',job.destination],
      ['Elapsed time',elapsed+' s']].flatMap(([label,value])=>[el('dt',label),el('dd',value)]));
  }
  function show(next){
    const changed=job?.status!==next.status;
    job=next;renderDetails();
    if(changed||!live.textContent)announce(live,cloneLabels[job.status]+(job.error?' · '+job.error:''),job.status==='FAILED');
    if(job.messages.length){
      logs.hidden=false;logs.textContent=job.messages.join('\n');logs.scrollTop=logs.scrollHeight;
    }
    if(!cloneTerminal.has(job.status))return;
    stop();open.hidden=job.status!=='READY';start.hidden=job.status==='READY';
    start.disabled=false;fields.removeAttribute('inert');cancel.disabled=false;cancel.textContent='Close';
  }
  function poll(){
    polling=setTimeout(async()=>{
      if(!popup.open||cloneTerminal.has(job.status))return;
      try{show(await request('/clones/'+job.id));if(!cloneTerminal.has(job.status))poll();}
      catch(error){announce(live,error.message,true);if(error.status===404||error.status===401){
        stop();job={...job,status:'FAILED'};start.disabled=false;cancel.disabled=false;fields.removeAttribute('inert');
      }else poll();}
    },1000);
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy())return;
    pending=true;start.disabled=true;cancel.disabled=true;fields.setAttribute('inert','');
    try{
      job=null;logs.hidden=true;details.replaceChildren();announce(live,'Starting clone…');
      const started=await request('/clones','POST',{url:url.value,account:accounts.value,destination:destination.value,
        name:name.value,branch:branch.value,mode:mode.value});
      show(started);cancel.disabled=false;cancel.textContent='Cancel Clone';
      stream=new EventSource('/api/github/clones/'+started.id+'/events');
      stream.onmessage=event=>show(JSON.parse(event.data));
      stream.onerror=()=>{stream.close();if(!cloneTerminal.has(job.status))poll();};
      timer=setInterval(renderDetails,1000);
    }catch(error){announce(live,error.message,true);start.disabled=false;cancel.disabled=false;fields.removeAttribute('inert');}
    finally{pending=false;}
  };
  popup.showModal();
  status().then(state=>{
    accounts.append(...state.accounts.map(item=>{const option=el('option',item.login);option.value=item.id;return option;}));
    if(state.accounts.some(item=>item.id===account))accounts.value=account;
    start.disabled=false;
  }).catch(error=>{
    announce(live,error.status===401?'Unlock Settings to clone a repository.':error.message,true);
    if(error.status===401)form.append(button('Open Settings',()=>{popup.close();location.hash='settings/github';}));
  });
}

function detail(items){
  const list=el('dl',undefined,'config-details');
  for(const [name,value] of items) {
    const field=el('dd');field.append(value instanceof Node?value:document.createTextNode(String(value??'—')));
    list.append(el('dt',name),field);
  }
  return list;
}
const query=params=>'?'+new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([,value])=>value!==undefined&&value!==null))).toString();

export function githubSettings(root,{openProject,editProject,getRun,notice,initialSection='account',initialProject='',editImport=false}={}){
  let state,account='',repositories=[],lastSync='',filter='',search='',loadedAccount,section=initialSection,selectedProject=initialProject;
  let generation=0;
  const live=el('p',undefined,'config-live');live.role='status';
  const content=el('div');
  root.replaceChildren(live,content);
  if(notice) announce(live,notice==='connected'?'GitHub account connected.':'GitHub authorization was not completed.',notice!=='connected');
  function report(error){announce(live,error.message,true);}
  async function load(){
    content.replaceChildren(message('Loading GitHub integration…'));
    try{
      state=await status();
      if(!state.accounts.some(item=>item.id===account)) account=state.accounts[0]?.id??'';
      render();
    }catch(error){content.replaceChildren(card('GitHub unavailable',message(error.message),button('Retry',load)));}
  }
  async function sync(id=account){
    if(!id) return;
    const token=++generation;
    announce(live,'Synchronizing repositories…');
    try{
      const data=await request('/accounts/'+id+'/repositories');
      if(token!==generation||account!==id) return;
      repositories=data.repositories;lastSync=data.synchronizedAt;loadedAccount=id;
      state=await request();
      if(token!==generation||account!==id) return;
      render();announce(live,'Repositories synchronized.');
    }catch(error){
      if(token!==generation) return;
      state=await request().catch(()=>state);
      render();report(error);
    }
  }
  async function oauth(id){
    const flow=await request('/oauth/start','POST',{reconnect:id});
    location.assign(flow.url);
  }
  function tokenDialog(reconnect){
    const token=input('','password');token.required=true;token.autocomplete='off';
    dialog(reconnect?'Reconnect GitHub account':'Connect with a personal access token',
      field('GitHub personal access token',token),async()=>{
        try{const item=await request('/accounts','POST',{token:token.value,reconnect});account=item.id;}
        finally{token.value='';}
        await load();
        sync();
      },{submit:'Connect account'});
  }
  function removeAccount(id){
    dialog('Disconnect GitHub account',message('Studio will remove its saved credential. Local repositories remain available. Connected projects will need another authorized account for remote writes.'),
      async()=>{await request('/accounts/'+id,'DELETE');generation++;repositories=[];loadedAccount=undefined;await load();},
      {submit:'Disconnect account'});
  }
  function selectAccount(current=account){
    return select([['','No account · public read only'],...state.accounts.map(item=>[item.id,item.login])],current);
  }
  const openClone=repo=>openCloneDialog({repository:repo?.url,account,openProject:editProject});
  function repositoryDialog(existing){
    const name=input(existing?.fullName??'');name.required=true;
    const identity=selectAccount();
    const run=getRun?.();
    const target=select([['import','Import into a new local project'],...state.projects.map(item=>[item.id,'Connect to '+item.name]),
      ...(run?.hasFiles&&!state.projects.some(item=>item.run===run.id)?[['current','Connect to '+run.title]]:[])]);
    const include=input('','checkbox');
    const form=el('div',undefined,'config-fields');
    const includeField=field('Copy generated files into an empty repository',include);includeField.hidden=true;
    target.onchange=()=>{includeField.hidden=target.value!=='current';};
    form.append(field('GitHub repository',name),field('GitHub account',identity),field('Project destination',target),includeField);
    dialog('Import or connect repository',form,async()=>{
      const common={repository:name.value,account:identity.value};
      let selected;
      if(['import','current'].includes(target.value)) selected=await request('/projects','POST',{...common,...(target.value==='current'?{run:run.id,name:run.title,includeBuild:include.checked}:{})});
      else selected=await request('/projects/'+target.value+'/remote','PUT',common);
      await load();
      if(editImport&&target.value==='import')editProject?.(selected.id);
      else openProject?.(selected.id);
    },{submit:'Connect repository'});
  }
  function createRepository(){
    if(!account){announce(live,'Connect a GitHub account before creating a repository.',true);return;}
    const name=input();name.required=true;
    const description=input(),organization=input();
    const visibility=select([['private','Private'],['public','Public']]);
    const confirm=input('','checkbox');
    const confirmField=field('I confirm this repository will be public',confirm);confirmField.hidden=true;
    visibility.onchange=()=>{confirmField.hidden=visibility.value!=='public';confirm.required=visibility.value==='public';};
    const form=el('div',undefined,'config-fields');
    form.append(field('Repository name',name),field('Description',description),field('Organization (optional)',organization),field('Visibility',visibility),confirmField);
    dialog('Create GitHub repository',form,async()=>{
      const created=await request('/repositories','POST',{account,name:name.value,description:description.value,organization:organization.value,visibility:visibility.value,confirmPublic:confirm.checked});
      repositories=[created,...repositories.filter(item=>item.id!==created.id)];loadedAccount=account;
      render();announce(live,'Created '+created.fullName+'.');
    },{submit:'Create repository'});
  }
  function showDetails(repo){
    const popup=el('dialog',undefined,'git-dialog');
    popup.setAttribute('aria-label','GitHub repository details');
    const body=el('div');body.append(message('Loading repository details…'));
    popup.append(el('h2',repo.fullName),body,row(button('Close',()=>popup.close())));
    popup.onclose=()=>popup.remove();document.body.append(popup);popup.showModal();
    request('/repository'+query({name:repo.fullName,account})).then(latest=>{
      body.replaceChildren(message(repo.description||'No description.'),detail([
        ['Owner',latest.owner],['Visibility',latest.visibility],['Default branch',latest.defaultBranch],['Permissions',repoPerms(latest)],
        ['Latest commit',latest.latestCommit?short(latest.latestCommit.sha)+' '+latest.latestCommit.subject:'No recent commit'],
        ['Last synchronization',timestamp(lastSync)]
      ]),row(link('Open on GitHub',latest.url),button('Import or connect',()=>{popup.close();repositoryDialog(latest);})));
    }).catch(error=>body.replaceChildren(message(error.message)));
  }
  function projectSection(){
    const connected=state.projects.filter(project=>project.remote);
    const picker=select([['','Choose a connected project'],...connected.map(project=>[project.id,project.name+' · '+project.remote.fullName])],selectedProject);
    const panel=el('div');
    const labelText={pulls:'Pull requests',actions:'GitHub Actions',branches:'Branches',source:'Source control',sync:'Synchronization',security:'Security'}[section];
    const sectionID=section;
    let version=0;
    const draw=async()=>{
      const requestID=++version;
      selectedProject=picker.value;
      if(sectionID==='security'){
        panel.replaceChildren(message('GitHub tokens are encrypted on the server. Disconnect an account to remove its saved credential. Public pushes and pull request submission require review and approval.'));
        return;
      }
      if(!selectedProject){panel.replaceChildren(message('Connect a repository to a Studio project first.'));return;}
      const path='/projects/'+selectedProject;
      panel.replaceChildren(message('Loading GitHub information…'));
      try{
        const project=connected.find(item=>item.id===selectedProject);
        let items=[];
        if(sectionID==='pulls'){
          const pulls=await request(path+'/pulls');
          items=pulls.map(item=>card('#'+item.number+' '+item.title,message(item.author+' · '+item.head+' → '+item.base+(item.draft?' · Draft':'')),
            row(button('Review pull request',()=>reviewDialog(path,item).catch(report)),link('Open on GitHub',item.url))));
          const start=button('Create pull request',()=>pullDialog(path,project,draw).catch(report),'primary');
          items.unshift(row(start));
          if(!pulls.length)items.push(message('No open pull requests.'));
        }else if(sectionID==='actions'){
          const runs=await request(path+'/workflow-runs');
          items=runs.length?runs.map(run=>card(run.name,message([run.status,run.conclusion,run.branch,timestamp(run.started)].filter(Boolean).join(' · ')),
            row(link('Open workflow run',run.url)))):[message('No GitHub Actions runs reported.')];
        }else{
          const info=await request(path);
          items=[detail([['Repository',link('Open on GitHub',project.remote.url)],['Current branch',info.branch],['Remote synchronization',timestamp(info.project.synchronizedAt)]]),
            row(button('Open Source Control',()=>openProject?.(info.project.id),'primary'))];
          if(sectionID==='branches') items.push(...info.branches.map(branch=>message(branch.name+' · '+short(branch.sha))));
          if(sectionID==='sync') items.push(row(button('Fetch branches',async control=>{
            control.disabled=true;
            try{await request(path+'/actions','POST',{action:'fetch'});await draw();}
            catch(error){report(error);}finally{control.disabled=false;}
          })));
        }
        if(requestID===version)panel.replaceChildren(...items);
      }catch(error){if(requestID===version) panel.replaceChildren(message(error.message));}
    };
    picker.onchange=draw;draw();
    return card(labelText,field('Connected project',picker),panel);
  }

  async function pullDialog(path,project,done){
    const info=await request(path);
    const branches=info.branches.filter(branch=>branch.remote).map(branch=>branch.name.replace(/^origin\//,''));
    const names=[...new Set([info.branch,project.remote.defaultBranch,...branches])].filter(Boolean);
    const head=select(names.map(name=>[name,name]),info.branch);
    const base=select(names.map(name=>[name,name]),project.remote.defaultBranch);
    const title=input();title.required=true;
    const description=el('textarea');description.rows=4;
    const draft=input('','checkbox');
    const pane=el('div');
    pane.append(message('Push the head branch before opening a pull request.'),
      field('Head branch',head),field('Base branch',base),field('Pull request title',title),field('Description',description),field('Create as draft',draft));
    dialog('Create GitHub pull request',pane,async()=>{
      const result=await request(path+'/pulls','POST',{head:head.value,base:base.value,title:title.value,body:description.value,draft:draft.checked,confirm:true});
      announce(live,'Pull request #'+result.number+' created.');
      live.append(' ',link('Open on GitHub',result.url));
      await done();
    },{submit:'Confirm and create'});
  }
  async function reviewDialog(path,item){
    const detail=await request(path+'/pulls/'+item.number);
    const pane=el('div');
    const review=select([['COMMENT','Comment'],['APPROVE','Approve'],['REQUEST_CHANGES','Request changes']]);
    const body=el('textarea');body.rows=3;
    pane.append(message(detail.pull.body||'No description.'),...detail.files.map(file=>{
      const section=el('details');section.append(el('summary',file.path+' · +'+file.additions+' −'+file.deletions),
        renderDiff(file.patch.includes('diff --git')?file.patch:'diff --git '+file.path+'\n'+file.patch,'inline'));return section;
    }),...detail.reviews.map(item=>message(item.user+' · '+item.state+' · '+item.body)),
    field('Review action',review),field('Review message',body));
    const popup=dialog('Review #'+item.number,pane,async()=>{
      const result=await request(path+'/pulls/'+item.number+'/reviews','POST',{event:review.value,body:body.value,confirm:true});
      announce(live,'GitHub review submitted: '+result.state+'.');
    },{submit:'Submit review'});
    popup.classList.add('git-diff-dialog');
  }

  function render(){
    const tabs=row(...Object.entries({account:'Accounts',repositories:'Repositories',source:'Source Control',branches:'Branches',pulls:'Pull Requests',actions:'GitHub Actions',sync:'Synchronization',security:'Security'}).map(([id,title])=>{
      const control=button(title,()=>{section=id;render();});
      control.setAttribute('aria-pressed',String(section===id));return control;
    }));
    tabs.classList.add('github-tabs');
    tabs.append(button('Clone GitHub Repository',()=>openClone(),'primary'));
    if(!['account','repositories'].includes(section)){content.replaceChildren(tabs,projectSection());return;}
    const tokens=button('Connect with token',()=>tokenDialog());
    tokens.disabled=!state.encryptionReady;
    const connect=button('Connect GitHub App',()=>oauth().catch(report),'primary');connect.disabled=!state.oauthReady;
    const accounts=state.accounts.map(item=>{
      const avatar=el('img',undefined,'git-avatar');avatar.src=item.avatar;avatar.alt='';avatar.loading='lazy';
      const source=item.type==='app'?'GitHub App':'Personal access token';
      return card(item.login,row(avatar,el('strong',item.name||item.login),badges(item.status==='connected'?'Connected':'Reconnect required',item.status==='connected'?'connected':'auth')),
        detail([['Authentication',source],['Organizations',item.organizations?.join(', ')||'None synchronized'],
          ['Last authenticated',timestamp(item.authenticatedAt)],['Last synchronization',timestamp(item.synchronizedAt)]]),
        row(button('Reconnect',()=>item.type==='app'?oauth(item.id).catch(report):tokenDialog(item.id)),
          button('Check authentication',async()=>{try{await request('/accounts/'+item.id+'/refresh','POST');await load();announce(live,'GitHub authentication verified.');}catch(error){await load();report(error);}}),
          button('Disconnect',()=>removeAccount(item.id),'subtle danger-text'))
      );
    });
    const picker=selectAccount();
    picker.onchange=()=>{account=picker.value;repositories=[];loadedAccount=undefined;generation++;render();if(account) sync();};
    const searchBox=input(search,'search'),kind=select([['','All repositories'],['public','Public'],['private','Private'],['organization','Organization']],filter);
    const repositoryList=el('div',undefined,'git-repository-list');
    const refresh=button('Sync repositories',()=>sync());
    refresh.disabled=!account;
    const create=button('Create repository',createRepository);create.disabled=!account;
    function draw(){
      const keyword=search.trim().toLowerCase();
      const values=repositories.filter(item=>(!keyword||(item.fullName+' '+item.description).toLowerCase().includes(keyword)) &&
        (!filter||filter==='organization'&&item.organization||filter===item.visibility));
      repositoryList.replaceChildren(...values.map(item=>card(item.fullName,message(item.description||'No description.'),
        detail([['Visibility',item.visibility],['Default branch',item.defaultBranch],['Permissions',repoPerms(item)]]),
        row(button('Repository details',()=>showDetails(item)),button('Clone repository',()=>openClone(item)),button('Import or connect',()=>repositoryDialog(item)),link('Open on GitHub',item.url)))));
      if(!values.length) repositoryList.append(message(loadedAccount===account?'No repositories match these filters.':'Sync a connected account or enter a public GitHub repository directly.'));
    }
    searchBox.oninput=()=>{search=searchBox.value;draw();};kind.onchange=()=>{filter=kind.value;draw();};draw();
    const accountsCard=card('GitHub accounts',
      message(state.oauthReady?'Connect through your configured GitHub App or use a scoped token.':state.encryptionReady?'Configure the GitHub App client ID, secret, and callback URL on the server to enable OAuth.':'Configure STUDIO_CREDENTIAL_KEY to save GitHub credentials securely. Public repositories can still be imported.'),
      row(connect,tokens),...accounts);
    const repositoriesCard=card('Repository manager',field('Account',picker),row(refresh,create,button('Import or connect repository',()=>repositoryDialog())),
      row(field('Search repositories',searchBox),field('Repository filter',kind)),repositoryList);
    content.replaceChildren(tabs,...(section==='account'?[accountsCard,repositoriesCard]:[repositoriesCard]));
  }
  load();
  return {reload:load};
}

function syntax(line){
  const code=el('code');
  const pieces=line.split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:const|let|function|return|class|async|await|import|from|export|if|else|true|false|null)\b)/g);
  for(const [i,piece] of pieces.entries()) code.append(i%2?el('span',piece,'git-token'):document.createTextNode(piece));
  return code;
}
export function renderDiff(text,mode){
  const container=el('div',undefined,'git-diff git-diff-'+mode);
  if(!text.trim()){container.append(message('No differences for this selection.'));return container;}
  const hunks=parsePatch(text);
  if(!hunks.length){container.append(el('pre',text));return container;}
  function line(value,modified=false,side){
    const cell=el('div',undefined,'git-line');
    cell.dataset.kind=modified?'modified':value?.kind??'empty';
    if(value?.kind==='hunk'){cell.textContent=value.text;return cell;}
    cell.append(el('span',value?(mode==='inline'?[value.old??'',value.new??''].join('  '):(side==='left'?value.old:value.new)??''):'' ,'git-line-number'));
    if(value){
      if(mode==='inline')cell.append(el('span',value.kind==='added'?'+':value.kind==='removed'?'−':' ','git-diff-mark'));
      cell.append(syntax(value.text));
    }
    return cell;
  }
  for(const hunk of hunks){
    container.append(el('h4',hunk.title));
    if(hunk.metadata.length)container.append(el('pre',hunk.metadata.join('\n'),'git-diff-meta'));
    if(mode==='inline')for(const value of hunk.rows)container.append(line(value));
    else for(const pair of pairedRows(hunk.rows)){
      if(pair.shared?.kind==='hunk')container.append(line(pair.shared));
      else{
        const split=el('div',undefined,'git-diff-pair');
        split.append(line(pair.shared??pair.left,pair.modified,'left'),line(pair.shared??pair.right,pair.modified,'right'));
        container.append(split);
      }
    }
  }
  return container;
}

export function mountSourceControl(root,{storage,clone,getRun,settings,getModel,editProject}){
  let current=storage.read('agentic-git-project')??'',state,git,sequence=0;
  let diffLayout=storage.read('agentic-diff-layout')==='split'?'split':'inline';
  const live=el('p',undefined,'config-live');live.role='status';
  const body=el('div',undefined,'git-workspace-body');
  root.replaceChildren(live,body);
  const apiPath=()=>'/projects/'+current;
  function report(error){announce(live,error.message,true);}
  async function load(id){
    if(id) current=id;
    const generation=++sequence;
    try{
      state=await status();
      if(generation!==sequence) return;
      const run=getRun();
      if(!state.projects.some(item=>item.id===current)) current=state.projects.find(item=>item.run&&item.run===run?.id)?.id??state.projects[0]?.id??'';
      git=current?await request(apiPath()):null;
      if(generation!==sequence) return;
      storage.write('agentic-git-project',current);
      render();
    }catch(error){
      if(generation!==sequence) return;
      body.replaceChildren(message(error.message),row(button('Open GitHub settings',settings),button('Retry',()=>load())));
    }
  }
  async function runAction(action,values={},control){
    if(control)control.disabled=true;
    const project=current;
    announce(live,action==='refresh'?'Refreshing Git status…':'Running Git '+action.replaceAll('-',' ')+'…');
    try{
      const data=action==='refresh'?await request(apiPath()):await request(apiPath()+'/actions','POST',{action,...values});
      if(project!==current) return;
      git=data;
      render();
      announce(live,data.files.some(file=>file.conflict)?'Merge conflicts need your attention. Edit conflicted files, then stage them and commit.':'Git '+action.replaceAll('-',' ')+' finished.');
    }catch(error){
      report(error);
      if(project===current) {
        try{git=await request(apiPath());render();}
        catch{}
      }
      throw error;
    }finally{if(control)control.disabled=false;}
  }
  const actionButton=(label,action,values,style)=>button(label,control=>runAction(action,values,control).catch(()=>{}),style);
  function openDiff({path,scope,base,target}){
    const endpoint=apiPath();
    const popup=el('dialog',undefined,'git-dialog git-diff-dialog');
    const heading=el('h2',path??'Compare revisions');
    const pane=el('div');
    const mode=select([['inline','Inline'],['split','Side by side']],diffLayout);
    pane.append(message('Loading Git diff…'));
    popup.setAttribute('aria-label','Git diff');
    popup.append(heading,row(field('Diff layout',mode),button('Close',()=>popup.close())),pane);
    popup.onclose=()=>popup.remove();
    document.body.append(popup);
    popup.showModal();
    let patch;
    mode.onchange=()=>{
      diffLayout=mode.value;storage.write('agentic-diff-layout',diffLayout);
      if(patch!==undefined)pane.replaceChildren(renderDiff(patch,diffLayout));
    };
    request(endpoint+'/diff'+query({path,scope,base,target})).then(result=>{
      patch=result.text;pane.replaceChildren(renderDiff(patch,diffLayout));
    }).catch(error=>pane.replaceChildren(message(error.message)));
  }
  function editor(file,created=false){
    const endpoint=apiPath();
    const pane=el('div',undefined,'git-file-form');
    const name=input(file??'');
    name.required=true;name.readOnly=!created;
    const box=el('textarea',undefined,'workspace-editor-text');
    box.setAttribute('aria-label','Working file contents');box.spellcheck=false;box.disabled=!created;
    let original='';
    pane.append(field('Path',name),enhanceEditor(box));
    const popup=dialog(created?'Create working file':'Edit working file',pane,async()=>{
      if(box.disabled) throw Error('Wait for the file to load.');
      await request(endpoint+'/file','PUT',{path:name.value,contents:box.value,expected:original,create:created});
      await load(current);announce(live,'File saved in the Git working tree.');
    },{submit:'Save working file'});
    popup.classList.add('git-editor-dialog');
    if(!created)request(endpoint+'/file'+query({path:file})).then(result=>{
      original=result.contents;box.value=original;box.disabled=false;
    }).catch(error=>pane.append(el('p',error.message,'error')));
  }
  async function browseFiles(){
    const result=await request(apiPath()+'/files');
    const search=input('','search');const list=el('div',undefined,'git-file-list');
    const popup=el('dialog',undefined,'git-dialog');popup.setAttribute('aria-label','Working tree files');
    function draw(){
      const keyword=search.value.toLowerCase();
      const names=result.files.filter(name=>name.toLowerCase().includes(keyword));
      list.replaceChildren(...names.map(name=>button(name,()=>{popup.close();editor(name);})));
      if(!names.length) list.append(message('No files match this search.'));
    }
    search.oninput=draw;draw();
    popup.append(el('h2','Working tree files'),field('Search files',search),list,row(button('New file',()=>{popup.close();editor(undefined,true);}),button('Close',()=>popup.close())));
    popup.onclose=()=>popup.remove();document.body.append(popup);popup.showModal();
  }
  function commitDialog(){
    const name=el('textarea');name.required=true;name.maxLength=4000;name.rows=3;
    const note=el('p',undefined,'config-live');note.role='status';
    const model=getModel?.();
    const usesModel=model==='agent'||model?.startsWith('model:');
    const suggest=button(usesModel?'Suggest with selected AI model':'Suggest from staged files',async control=>{
      control.disabled=true;
      try{
        const result=await request(apiPath()+'/suggest','POST',{model:usesModel?model:null});
        name.value=result.message;
        announce(note,result.model?'Suggested by '+result.model+'.':'Suggested from staged file names.');
      }catch(error){announce(note,error.message,true);}
      finally{control.disabled=false;}
    });
    const pane=el('div');
    pane.append(field('Commit message',name),...(usesModel?[message('Requesting a suggestion sends staged file names and change codes to the selected model.')]:[]),note);
    dialog(git.merging?'Commit merge':'Commit staged changes',pane,()=>runAction('commit',{message:name.value}),{submit:'Commit',extra:[suggest]});
  }
  function compareDialog(commit){
    const choices=[...git.branches.map(branch=>[branch.name,branch.name]),...git.commits.map(item=>[item.sha,short(item.sha)+' '+item.subject])];
    if(commit&&git.commits.find(item=>item.sha===commit)?.parent&&!choices.some(([id])=>id===git.commits.find(item=>item.sha===commit).parent)){
      choices.unshift([git.commits.find(item=>item.sha===commit).parent,'Parent commit']);
    }
    if(!choices.length){announce(live,'Create a commit before comparing revisions.',true);return;}
    const parent=git.commits.find(item=>item.sha===commit)?.parent;
    const base=select(choices,parent??git.branches.find(branch=>branch.remote)?.name??choices[0][0]);
    const target=select(choices,commit??git.branch);
    const pane=row(field('Base revision',base),field('Target revision',target));
    const popup=dialog('Compare commits or branches',pane,async()=>{
      popup.close();openDiff({scope:'compare',base:base.value,target:target.value});
    },{submit:'Show diff'});
  }
  function branchDialog(mode){
    const create=mode==='create';
    const refs=git.branches.filter(branch=>branch.name!==git.branch);
    if(!create&&!refs.length){announce(live,'Create or fetch another branch first.',true);return;}
    const selected=create?input():select(refs.map(branch=>[branch.name,branch.name]));
    selected.required=true;
    dialog(create?'Create branch':'Switch branch',field('Branch name',selected),()=>runAction(create?'create-branch':'switch',{name:selected.value}),
      {submit:create?'Create branch':'Switch branch'});
  }
  function mergeDialog(){
    const refs=git.branches.filter(branch=>branch.name!==git.branch);
    if(!refs.length){announce(live,'Create or fetch another branch first.',true);return;}
    const target=select(refs.map(branch=>[branch.name,branch.name]));
    const pane=el('div');pane.append(field('Merge from',target));
    const popup=dialog('Merge branch',pane,async()=>{
      const plan=await request(apiPath()+'/merge-plan'+query({target:target.value}));
      popup.close();
      const summary=el('div');
      if(plan.dirty.length){
        summary.append(message('Commit or move these local changes before merging:'),el('pre',plan.dirty.join('\n')));
        dialog('Merge blocked',summary,async()=>{},{submit:'Close'});return;
      }
      if(plan.alreadyMerged){announce(live,'This branch is already included.');return;}
      summary.append(message('Apply changes from '+target.value+' to '+git.branch+'. Review the result and commit it separately. Conflicts stay in the working tree for you to resolve.'),
        el('pre',plan.files.join('\n')||'No file changes in the source branch.'));
      dialog('Confirm merge',summary,()=>runAction('merge',{...plan,target:target.value,confirm:true}),{submit:'Apply merge'});
    },{submit:'Review merge'});
  }
  function push(){
    const remote=git.project.remote;
    if(!remote){announce(live,'Connect a GitHub repository before pushing.',true);return;}
    dialog(remote.visibility==='public'?'Push to public repository':'Push commits',message(
      'Publish the commits on '+git.branch+' to '+remote.fullName+'.'),
      ()=>runAction('push',{confirm:true,confirmPublic:remote.visibility==='public'}),{submit:'Push commits'});
  }
  async function publishProject(){
    const endpoint=apiPath(), project=git.project;
    if(!project.remote){linkRemote();return;}
    const review=await request(endpoint+'/publish');
    const destination=input(review.branch);destination.required=true;
    const commit=input();commit.required=review.files.length>0;
    const confirmed=input('','checkbox');confirmed.required=true;
    const pane=el('div');
    pane.append(message('Destination repository: '+project.remote.fullName+' · '+project.remote.visibility),
      message('Connected account: '+(state.accounts.find(account=>account.id===project.account)?.login??'None')),
      field('Destination branch',destination),field('Commit message for staged changes',commit));
    const selected=git.files.filter(file=>!file.conflict&&(file.staged||file.unstaged||file.untracked)).map(file=>{
      const control=input('','checkbox');control.checked=file.staged;control.defaultChecked=file.staged;
      return {file,control};
    });
    let popup;
    const update=button('Update staged selection',async()=>{
      update.disabled=true;
      try{
        const unstage=selected.filter(({file,control})=>file.staged&&!control.checked).map(({file})=>file.path);
        const stage=selected.filter(({file,control})=>!file.staged&&control.checked).map(({file})=>file.path);
        if(unstage.length)await request(endpoint+'/actions','POST',{action:'unstage',paths:unstage});
        if(stage.length)await request(endpoint+'/actions','POST',{action:'stage',paths:stage});
        popup.close();await load(current);await publishProject();
      }catch(error){report(error);popup.close();await load(current);}
    });
    const selection=el('fieldset',undefined,'config-flags');selection.append(el('legend','Files included in the commit'),
      ...selected.map(({file,control})=>field(file.path,control)),update);
    if(selected.length)pane.append(selection);
    if(review.findings.length){
      pane.append(el('h3','Potential secrets detected'),...review.findings.map(item=>message(item.file+' — '+item.reason)));
      popup=dialog('Publish blocked',pane,async()=>{},{submit:'Close'});
      return;
    }
    pane.append(message(review.files.length?'Review these staged files. Only staged changes enter the new commit.':'There are no staged files. Studio will publish the existing committed changes.'),
      renderDiff(review.patch,'inline'),
      field(project.remote.visibility==='public'?'I authorize publishing these commits to a public repository':'I authorize pushing these commits to GitHub',confirmed));
    popup=dialog('Publish Project to GitHub',pane,async()=>{
      if(selected.some(({file,control})=>file.staged!==control.checked))throw Error('Update the staged selection and review its changes before publishing.');
      const outcome=await request(endpoint+'/publish','POST',{stamp:review.stamp,destination:destination.value,message:commit.value,confirm:confirmed.checked,confirmPublic:project.remote.visibility==='public'&&confirmed.checked});
      await load(current);announce(live,'Published '+short(outcome.head)+' to '+outcome.branch+'.');
      live.append(' ',link('Open commit on GitHub',outcome.url));
    },{submit:'Commit and push'});
    popup.classList.add('git-diff-dialog');
  }
  function linkRemote(){
    const remote=input(git.project.remote?.fullName??'');remote.required=true;
    const account=select([['','No account · public read only'],...state.accounts.map(item=>[item.id,item.login])],git.project.account??'');
    dialog('Connect GitHub repository',row(field('Owner/repository',remote),field('GitHub account',account)),async()=>{
      await request(apiPath()+'/remote','PUT',{repository:remote.value,account:account.value});
      await load(current);
    },{submit:'Connect repository'});
  }
  function disconnectRemote(){
    dialog('Disconnect GitHub repository',message('This removes the remote connection. The local branch, files, and commits stay in Studio.'),async()=>{
      await request(apiPath()+'/remote','PUT',{repository:''});await load(current);
    },{submit:'Disconnect repository'});
  }
  async function trackBuild(){
    const build=getRun();
    if(!build?.hasFiles){announce(live,'Open a released Studio build first.',true);return;}
    const existing=state.projects.find(project=>project.run===build.id);
    if(existing){await load(existing.id);return;}
    try{
      const project=await request('/projects','POST',{run:build.id,name:build.title});
      await load(project.id);
      announce(live,'The generated files are ready to stage.');
    }catch(error){report(error);}
  }
  function changes(title,files,scope){
    const items=el('ul',undefined,'git-changes');
    items.append(...files.map(file=>{
      const li=el('li');
      const path=el('span',file.path,'git-file-path');
      path.title=file.previous?'Renamed from '+file.previous:file.path;
      const paths=[file.path,...(file.previous?[file.previous]:[])];
      const code=el('span',file.code.trim(),'git-change-code');
      code.dataset.kind=file.conflict?'conflict':file.untracked?'untracked':file.code.includes('D')?'removed':file.code.includes('A')?'added':'modified';
      li.append(code,path,row(button('Diff',()=>openDiff({path:file.path,scope})),
        ...(file.code.includes('D')?[]:[button('Edit',()=>editor(file.path))]),
        actionButton(scope==='staged'?'Unstage':'Stage',scope==='staged'?'unstage':'stage',{paths})));
      return li;
    }));
    return card(title+' ('+files.length+')',files.length?items:message('No files here.'));
  }
  function render(){
    const picker=select([['','Select a project'],...state.projects.map(item=>[item.id,item.name])],current);
    picker.onchange=()=>{current=picker.value;load();};
    const overview=card('Project source control',row(field('Working project',picker),button('Clone repository',clone),button('Track current build',trackBuild),...(git&&editProject?[button('Edit Application',()=>editProject(current),'primary')]:[]),button('GitHub settings',settings)));
    if(!git){body.replaceChildren(overview,message('Track a released build or import a GitHub repository from Settings.'));return;}
    const repo=git.project.remote;
    const repoInfo=detail([
      ['Repository',repo?link(repo.fullName,repo.url):'Local only'],
      ['Connection',repo?(git.project.account?state.accounts.find(account=>account.id===git.project.account)?.login??'Reconnect account':'Public read only'):'Disconnected'],
      ['Visibility',repo?.visibility],['Default branch',repo?.defaultBranch],['Current branch',git.branch],
      ['Latest local commit',git.commits[0]?short(git.commits[0].sha)+' '+git.commits[0].subject:'No commits'],
      ['Repository permissions',repoPerms(repo)],['Last remote synchronization',timestamp(git.project.synchronizedAt)]
    ]);
    const remoteActions=row(actionButton('Refresh','refresh'),button('Browse files',()=>browseFiles().catch(report)),button('Connect repository',linkRemote));
    if(repo) remoteActions.append(button('Pull requests',()=>{location.hash='settings/github/pulls/'+current;}),button('Disconnect repository',disconnectRemote),actionButton('Fetch','fetch'),actionButton('Pull','pull'),button('Push',push));
    remoteActions.append(button('Publish Project to GitHub',()=>publishProject().catch(report),'primary'));
    const controls=row(button('Create Branch',()=>branchDialog('create')),button('Switch Branch',()=>branchDialog('switch')),
      button('Merge',mergeDialog),button('Compare',()=>compareDialog()),button('Commit',commitDialog,'primary'));
    if(git.merging)controls.append(button('Abort merge',()=>dialog('Abort merge?',message('This discards changes made while resolving the current merge.'),()=>runAction('abort-merge',{confirm:true}),{submit:'Abort merge'})));
    if(git.project.run&&!git.files.length&&!git.head) controls.append(button('Copy generated files',async()=>{
      try{await request(apiPath()+'/build','POST');await load(current);}
      catch(error){report(error);}
    }));
    const history=el('ul',undefined,'git-history');
    history.append(...git.commits.map(commit=>{
      const li=el('li');
      li.append(el('code',short(commit.sha)),el('strong',commit.subject),el('small',commit.author+' · '+timestamp(commit.date)),
        ...(commit.parent?[button('Compare with parent',()=>compareDialog(commit.sha))]:[]));
      return li;
    }));
    body.replaceChildren(overview,card(repo?'Repository':'Local repository',repoInfo,remoteActions,controls),
      ...(git.files.some(file=>file.conflict)?[card('Unresolved conflicts',message('Resolve each conflict in the working file, stage it, then commit the merge.'))]:[]),
      changes('Staged files',git.files.filter(file=>file.staged),'staged'),
      changes('Unstaged files',git.files.filter(file=>file.unstaged),'unstaged'),
      changes('Untracked files',git.files.filter(file=>file.untracked),'untracked'),
      card('Commit history',git.commits.length?history:message('No commits yet.')));
  }
  return {load,open:id=>load(id)};
}
