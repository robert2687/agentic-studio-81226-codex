const modes={architecture:'Architecture',database:'Database',api:'API Client',ai:'AI Review'};
const readable={architecture:'Explain architecture',dependencies:'Analyze dependencies',refactoring:'Suggest refactoring',
  sql:'Generate SQL',contract:'Review API contract',tests:'Generate API tests'};
const methods=['GET','POST','PUT','PATCH','DELETE'];
function node(tag,text,className){
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  if(className)element.className=className;
  return element;
}
function button(text,action,style='subtle'){
  const control=node('button',text,style);control.type='button';control.onclick=()=>action(control);return control;
}
function input(value='',type='text'){const control=node('input');control.type=type;control.value=value??'';return control;}
function area(value='',rows=5){const control=node('textarea');control.value=value;control.rows=rows;control.spellcheck=false;return control;}
function check(checked){const control=input('','checkbox');control.checked=Boolean(checked);return control;}
function select(items,value){
  const control=node('select');
  for(const [key,text] of items){const option=node('option',text);option.value=key;control.append(option);}
  if(value!==undefined)control.value=value;
  return control;
}
function field(name,control){const label=node('label',undefined,'config-field');label.append(node('span',name),control);return label;}
function row(...children){const item=node('div',undefined,'settings-actions');item.append(...children);return item;}
function fields(...children){const item=node('div',undefined,'config-fields');item.append(...children);return item;}
function note(text){return node('p',text,'config-description');}
function pre(value){return node('pre',typeof value==='string'?value:JSON.stringify(value,null,2),'technical-code');}
function link(text,href){const item=node('a',text,'text-link');item.href=href;return item;}
const q=value=>'?'+new URLSearchParams(value);
const clock=value=>new Date(value).toLocaleString();

async function request(path='',method='GET',body){
  const response=await fetch('/api/technical'+path,{method,signal:AbortSignal.timeout(55000),
    ...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const result=await response.json();
  if(!response.ok)throw Object.assign(Error(result.error??'Technical Studio request failed.'),{status:response.status});
  return result;
}
function outputTable(rows){
  if(!rows.length)return note('No rows returned.');
  const columns=[...new Set(rows.flatMap(row=>Object.keys(row)))].slice(0,40);
  const wrapper=node('div',undefined,'config-table-wrap');
  const table=node('table',undefined,'config-table');
  const headings=node('tr'),head=node('thead'),body=node('tbody');
  for(const name of columns){const th=node('th',name);th.scope='col';headings.append(th);}
  head.append(headings);
  for(const row of rows){
    const tr=node('tr');
    for(const key of columns){
      const value=row[key];
      tr.append(node('td',value===null?'NULL':typeof value==='object'?JSON.stringify(value):String(value??'')));
    }
    body.append(tr);
  }
  table.append(head,body);wrapper.append(table);
  return wrapper;
}
function svg(tag,attributes){
  const element=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [name,value] of Object.entries(attributes))element.setAttribute(name,String(value));
  return element;
}
function drawGraph(graph,center,onSelect){
  const item=graph.nodes.find(item=>item.id===center);
  if(!item)return note('Select a file, component, service, or dependency to explore its connections.');
  const related=graph.edges.filter(edge=>edge.from===center||edge.to===center).slice(0,16);
  if(!related.length)return note('No verified connections for '+item.name+'.');
  const outgoing=related.filter(edge=>edge.from===center),incoming=related.filter(edge=>edge.to===center);
  const height=Math.max(outgoing.length,incoming.length,1)*46+30;
  const canvas=svg('svg',{viewBox:'0 0 760 '+height,role:'img','aria-label':'Verified links for '+item.name});
  const centerY=height/2;
  const draw=(name,x,y,target)=>{
    const group=svg('g',{transform:'translate('+x+' '+y+')',tabindex:'0',role:'button','aria-label':name});
    group.append(svg('rect',{x:0,y:-15,width:214,height:30,rx:5}));
    const title=svg('title',{});title.textContent=name;group.append(title);
    const text=svg('text',{x:8,y:4});text.textContent=name.length>31?'…'+name.slice(-30):name;group.append(text);
    group.addEventListener('click',()=>onSelect(target));
    group.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();onSelect(target);}});
    canvas.append(group);
  };
  for(const [list,direction] of [[incoming,'left'],[outgoing,'right']]){
    list.forEach((edge,index)=>{
      const y=30+46*index,x=direction==='left'?8:538,id=direction==='left'?edge.from:edge.to;
      const linked=graph.nodes.find(value=>value.id===id);
      if(!linked)return;
      const start=direction==='left'?222:487,end=direction==='left'?273:538;
      const curve=svg('path',{d:'M '+start+' '+(direction==='left'?y:centerY)+' H '+((start+end)/2)+' V '+(direction==='left'?centerY:y)+' H '+end});
      const title=svg('title',{});title.textContent=edge.kind+' · '+edge.evidence;curve.append(title);canvas.append(curve);
      draw(linked.name,x,y,id);
    });
  }
  draw(item.name,273,centerY,center);
  const wrapper=node('div',undefined,'technical-graph');wrapper.append(canvas);return wrapper;
}

export function mountTechnical({storage,openSettings}){
  const byId=id=>document.getElementById('technical-'+id);
  const toolbar=byId('toolbar'),left=byId('navigation'),center=byId('editor'),right=byId('inspector'),live=byId('status');
  const modal=node('dialog',undefined,'config-dialog technical-dialog');
  byId('body').append(modal);
  let page='architecture',project='',connection='',auth='',environment='',selected='',graph,source,result,tables=[],state,visible=false;
  let filter='',graphMode='structure',requestSeq=0,busy=false,advice='',schemaContext='',graphFiles=new Set(),revision=0;
  let sqlTabs=[{id:1,text:'SELECT 1 AS value'}],sqlActive=1,apiTabs=[{id:1,method:'GET',url:'',headers:'{}',query:'{}',body:'',json:true}],apiActive=1,nextTab=2;
  try{
    const saved=JSON.parse(storage.read('agentic-technical')??'{}');
    if(saved){
      project=saved.project??'';connection=saved.connection??'';auth=saved.auth??'';environment=saved.environment??'';
      if(Object.hasOwn(modes,saved.page))page=saved.page;
    }
  }catch{}
  const remember=()=>storage.write('agentic-technical',JSON.stringify({page,project,connection,auth,environment}));
  function notify(message='',failure=false){live.textContent=message;live.classList.toggle('error',failure);}
  function profiles(kind){return state.profiles.filter(item=>item.kind===kind);}
  function tableList(){return Array.isArray(tables)?tables:[];}
  function activeTab(kind){return kind==='sql'?sqlTabs.find(item=>item.id===sqlActive):apiTabs.find(item=>item.id===apiActive);}
  async function load(authorize=false){
    try{return await request();}
    catch(error){
      if(!authorize||error.status!==401)throw error;
      const res=await fetch('/api/settings/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      if(!res.ok)throw error;
      return request();
    }
  }
  async function perform(control,action){
    if(busy)return;
    const generation=revision;
    busy=true;
    if(control)control.disabled=true;
    notify();
    try{await action();}
    catch(error){if(visible&&generation===revision)notify(error.message,true);}
    finally{busy=false;if(control)control.disabled=false;}
  }
  function dialog(title,content,submit,handler){
    const heading=node('h2',title);heading.id='technical-dialog-title';modal.setAttribute('aria-labelledby',heading.id);
    const form=node('form',undefined,'config-form'),error=node('p',undefined,'error');
    error.role='alert';
    const action=node('button',submit,'primary');action.type='submit';
    form.append(content,error,row(button('Cancel',()=>modal.close()),action));
    form.onsubmit=async event=>{
      event.preventDefault();action.disabled=true;error.textContent='';
      try{await handler();modal.close();}
      catch(failure){error.textContent=failure.message;}
      finally{action.disabled=false;}
    };
    modal.replaceChildren(heading,form);if(!modal.open)modal.showModal();
  }
  function choosePage(key){
    page=key;remember();notify();render();
  }
  function render(){
    if(!state||!visible)return;
    toolbar.replaceChildren(...Object.entries(modes).map(([key,title])=>{
      const control=button(title,()=>choosePage(key));
      if(page===key)control.setAttribute('aria-current','page');
      return control;
    }));
    ({architecture,database,api,ai}[page])();
  }
  async function selectProject(id){
    const seq=++requestSeq;
    project=id;graph=null;source=null;selected='';graphFiles.clear();filter='';remember();render();
    if(!id)return;
    notify('Analyzing source…');
    try{
      const data=await request('/projects/'+id+'/architecture');
      if(!visible||seq!==requestSeq)return;
      graph=data;notify('Analyzed '+data.scanned+' source files.');render();
    }catch(error){if(visible&&seq===requestSeq)notify(error.message,true);}
  }
  async function selectNode(id){
    selected=id;source=null;render();
    const item=graph?.nodes.find(entry=>entry.id===id);
    if(!item?.path)return;
    const owner=project;
    try{
      const data=await request('/projects/'+owner+'/file'+q({path:item.path}));
      if(owner===project&&selected===id){source=data.contents;render();}
    }catch(error){if(owner===project&&selected===id){source=error.message;render();}}
  }
  function openReleaseDialog(){
    const id=select([['','Select a release'],...state.releases.map(item=>[item.id,item.title])],'');id.required=true;
    dialog('Open a released project',field('Completed release',id),'Open working copy',async()=>{
      const copy=await request('/release/'+encodeURIComponent(id.value.trim()),'POST',{});
      state=await load();await selectProject(copy.id);
    });
  }
  function endpointTable(){
    if(!graph?.endpoints.length)return note('No supported API definitions were detected.');
    const list=node('div',undefined,'technical-list');
    for(const endpoint of graph.endpoints){
      list.append(row(button(endpoint.method+' '+endpoint.url,()=>selectNode(endpoint.id)),button('Build Request',()=>{
        const draft=activeTab('api');draft.method=methods.includes(endpoint.method)?endpoint.method:'GET';
        if(/^https?:\/\//i.test(endpoint.server??'')&&!endpoint.server.includes('{')){
          try{draft.url=new URL(endpoint.url.replace(/^\//,''),endpoint.server.replace(/\/?$/,'/')).href;}
          catch{draft.url=endpoint.url;}
        }else draft.url=endpoint.url;
        choosePage('api');notify('Review the request URL and path parameters before sending.');
      })));
    }
    return list;
  }
  function architecture(){
    const picker=select([['','Select working project'],...state.projects.map(item=>[item.id,item.name])],project);
    picker.onchange=()=>selectProject(picker.value);
    const search=input(filter,'search');search.placeholder='Filter files or symbols';
    const mode=select([['structure','Project structure'],['components','Component dependency graph'],['services','Service relationships'],['endpoints','API discovery']],graphMode);
    mode.onchange=()=>{graphMode=mode.value;render();};
    const tree=node('div',undefined,'technical-list');
    function list(){
      const text=filter.toLowerCase();
      const types=graphMode==='structure'?['file']:graphMode==='components'?['component','route','file','dependency']:['service','endpoint','model'];
      const matches=graph?.nodes.filter(item=>types.includes(item.type)&&[item.name,item.path,item.type].filter(Boolean).join(' ').toLowerCase().includes(text)).slice(0,300)??[];
      tree.replaceChildren(...matches.map(item=>{
        const control=button(item.name,()=>selectNode(item.id));
        control.title=item.path??item.name;
        if(selected===item.id)control.setAttribute('aria-current','true');
        return control;
      }));
      if(!matches.length)tree.append(note('No matching elements.'));
    }
    search.oninput=()=>{filter=search.value;list();};list();
    left.replaceChildren(field('Working project',picker),row(button('Open release',openReleaseDialog)),field('Explorer view',mode),field('Search',search),tree);
    if(!graph){
      center.replaceChildren(note('Choose a project to inspect its structure, dependencies, and API definitions.'));
      right.replaceChildren(note('Select an element to inspect its implementation.'));
      return;
    }
    const current=graph.nodes.find(item=>item.id===selected);
    const stats=node('div',undefined,'config-stats');
    for(const [type,title] of [['file','Files'],['component','Components'],['service','Services'],['model','Models'],['dependency','Dependencies'],['endpoint','Endpoints']]){
      const cell=node('div');cell.append(node('strong',String(graph.nodes.filter(node=>node.type===type).length)),node('span',title));stats.append(cell);
    }
    center.replaceChildren(node('h3',graphMode==='endpoints'?'Discovered endpoints':'Architecture overview'),stats,
      ...(graphMode==='endpoints'?[endpointTable()]:[drawGraph(graph,selected,selectNode)]),
      ...(graph.warnings.length?[row(note(graph.warnings.join(' ')))]:[]));
    if(!current){right.replaceChildren(note('Select a file or symbol. Connections are backed by source evidence.'));return;}
    const related=graph.edges.filter(edge=>edge.from===selected||edge.to===selected).slice(0,25);
    right.replaceChildren(node('h3',current.name),note([current.evidence,current.path,current.line&&'line '+current.line].filter(Boolean).join(' · ')),
      ...related.map(edge=>note(edge.kind+' · '+edge.evidence)),
      ...(current.path?[row(link('Open Application Editor','#edit/project/'+project),button('Include in AI Review',()=>{
        if(graphFiles.size>=5&&!graphFiles.has(current.path)){notify('Select up to five source files.',true);return;}
        graphFiles.add(current.path);choosePage('ai');
      }))]:[]),...(source!==null&&source!==undefined?[pre(source)]:[]));
  }
  function profileDialog(kind,item){
    const name=input(item?.name);name.required=true;
    const content=node('div');content.append(field('Name',name));
    let payload;
    if(kind==='database'){
      const engine=select([['sqlite','SQLite'],['postgres','PostgreSQL'],['mysql','MySQL']],item?.engine??'sqlite');
      const file=input(item?.file??'project.sqlite'),create=check(false),readOnly=check(item?.readOnly??true);
      const host=input(item?.host??'127.0.0.1'),port=input(item?.port??'','number'),username=input(item?.username??''),database=input(item?.database??'');
      const password=input('','password');password.autocomplete='new-password';
      const tls=check(item?.tls),clear=check(false);
      const embedded=fields(field('Managed SQLite filename',file),field('Create new SQLite file',create));
      const remote=fields(field('Host',host),field('Port',port),field('Database name',database),field('Username',username),field('Password',password),
        field('Verified TLS',tls),field('Clear saved password',clear));
      const redraw=()=>{embedded.hidden=engine.value!=='sqlite';remote.hidden=engine.value==='sqlite';};
      engine.onchange=redraw;redraw();
      content.append(field('Driver',engine),field('Read-only connection',readOnly),embedded,remote);
      payload=()=>({name:name.value,engine:engine.value,readOnly:readOnly.checked,file:file.value,create:create.checked,
        host:host.value,port:port.value,username:username.value,database:database.value,tls:tls.checked,password:password.value||undefined,clear:clear.checked});
    }else if(kind==='authentication'){
      const origin=input(item?.origin??'','url');origin.required=true;
      const type=select([['bearer','Bearer token'],['basic','Basic authentication'],['api-key','API key in header']],item?.type??'bearer');
      const username=input(item?.username??''),header=input(item?.header??'X-API-Key'),secret=input('','password'),clear=check(false);
      secret.autocomplete='new-password';
      const basic=field('Username',username),key=field('Header name',header);
      const redraw=()=>{basic.hidden=type.value!=='basic';key.hidden=type.value!=='api-key';};
      type.onchange=redraw;redraw();
      content.append(field('Allowed origin',origin),field('Authentication type',type),basic,key,field('Credential',secret),field('Clear saved credential',clear));
      payload=()=>({name:name.value,origin:origin.value,type:type.value,username:username.value,header:header.value,secret:secret.value||undefined,clear:clear.checked});
    }else{
      const vars=area(JSON.stringify(item?.values??{base_url:'http://127.0.0.1:3000'},null,2));
      content.append(field('Non-secret variables (JSON)',vars),note('Use {{variable_name}} in requests. Store tokens in an authentication profile.'));
      payload=()=>({name:name.value,values:JSON.parse(vars.value)});
    }
    if(!state.encryptionReady&&kind!=='environment')content.append(note('Saving credentials requires STUDIO_CREDENTIAL_KEY on the Studio server.'));
    dialog(item?'Edit profile':'Create profile',content,'Save',async()=>{
      const value=await request('/profiles/'+kind+(item?'/'+item.id:''),item?'PUT':'POST',payload());
      if(kind==='database'){connection=value.id;tables=[];result=null;}
      if(kind==='authentication')auth=value.id;
      if(kind==='environment')environment=value.id;
      remember();state=await load();render();notify('Profile saved.');
    });
  }
  function removeProfile(kind,item){
    dialog('Remove profile',note('Remove '+item.name+' from Technical Studio?'),'Remove',async()=>{
      await request('/profiles/'+kind+'/'+item.id,'DELETE',{confirm:true});
      if(connection===item.id){connection='';tables=[];}
      if(auth===item.id)auth='';
      if(environment===item.id)environment='';
      remember();state=await load();render();
    });
  }
  function pickerFor(kind,value,onChange){
    const picker=select([['','No profile'],...profiles(kind).map(item=>[item.id,item.name])],value);
    picker.onchange=()=>{onChange(picker.value);remember();render();};
    return picker;
  }
  function profileActions(kind,selected){
    const item=profiles(kind).find(item=>item.id===selected);
    return row(button('New profile',()=>profileDialog(kind)),...(item?[button('Edit',()=>profileDialog(kind,item)),button('Remove',()=>removeProfile(kind,item))]:[]));
  }
  function importSqlite(){
    const file=input('','file');file.accept='.db,.sqlite,.sqlite3';
    const name=input();name.required=true;
    file.onchange=()=>{if(file.files[0])name.value=file.files[0].name;};
    dialog('Import SQLite database',fields(field('Database file',file),field('Managed filename',name)),'Import',async()=>{
      const source=file.files[0];
      if(!source||source.size>9_000_000)throw Error('Choose a SQLite database under 9 MB.');
      const contents=await new Promise((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('Could not read the file.'));reader.readAsDataURL(source);
      });
      const value=await request('/sqlite/import','POST',{contents,file:name.value});
      const profile=await request('/profiles/database','POST',{name:value.file,engine:'sqlite',file:value.file,readOnly:true});
      state=await load();connection=profile.id;tables=[];remember();render();notify('SQLite copy imported as read-only.');
    });
  }
  function tabs(kind){
    const all=kind==='sql'?sqlTabs:apiTabs;
    const selected=activeTab(kind);
    const strip=node('div',undefined,'technical-tabs');
    for(const [index,item] of all.entries()){
      const select=button((kind==='sql'?'Query ':'Request ')+(index+1),()=>{
        if(kind==='sql'){sqlActive=item.id;result=null;}else apiActive=item.id;
        render();
      });
      if(item.id===selected.id)select.setAttribute('aria-current','true');
      const close=button('×',()=>{
        all.splice(index,1);
        if(item.id===selected.id){
          if(kind==='sql'){sqlActive=all[Math.max(0,index-1)].id;result=null;}else apiActive=all[Math.max(0,index-1)].id;
        }
        render();
      });
      close.disabled=all.length===1;
      close.setAttribute('aria-label','Close '+select.textContent);
      strip.append(row(select,close));
    }
    strip.append(button('New tab',()=>{
      if(all.length>=12){notify('Close a tab before adding another.',true);return;}
      if(kind==='sql'){sqlActive=nextTab++;all.push({id:sqlActive,text:''});result=null;}
      else{apiActive=nextTab++;all.push({id:apiActive,url:'',method:'GET',headers:'{}',query:'{}',body:'',json:true});}
      render();
    }));
    return strip;
  }
  function inspectTable(table,control){
    perform(control,async()=>{
      const {result:value}=await request('/database/'+connection+'/inspect','POST',{name:table.name,table:table.name,schema:table.schema});
      result={kind:'schema',data:value};schemaContext=JSON.stringify(value).slice(0,16000);render();
    });
  }
  function database(){
    const current=profiles('database').find(item=>item.id===connection),draft=activeTab('sql');
    const tableButtons=tableList().map(item=>button((item.schema?item.schema+'.':'')+item.name,control=>inspectTable(item,control)));
    left.replaceChildren(field('Database profile',pickerFor('database',connection,value=>{connection=value;tables=[];result=null;})),
      profileActions('database',connection),row(button('Import SQLite file',importSqlite)),
      ...(current?[note(current.engine+' · '+(current.readOnly?'Read-only':'Writes require approval')),
        row(button('Test Connection',control=>perform(control,async()=>{
          const {result:value}=await request('/database/'+connection+'/test','POST',{});notify('Connected · '+value.version);
        })),button('Load schema',control=>perform(control,async()=>{
          const {result:value}=await request('/database/'+connection+'/tables','POST',{});tables=value;render();
        })))] : []));
    const list=node('div',undefined,'technical-list');list.append(...tableButtons);left.append(list);
    const sql=area(draft.text,10);sql.oninput=()=>{draft.text=sql.value;};
    const run=button('Run SQL',()=>{
      const execute=async confirm=>{
        const {result:value}=await request('/database/'+connection+'/query','POST',{sql:sql.value,confirm});
        result={kind:'sql',data:value};draft.result=result;
        state=await load();render();notify('SQL statement completed.');
      };
      if(!/^\s*(?:SELECT|WITH)\b/i.test(sql.value)){
        dialog('Review database write',pre(sql.value),'Approve and execute',()=>execute(true));
      }else perform(run,()=>execute(false));
    },'primary');
    run.disabled=!current;
    center.replaceChildren(tabs('sql'),field('SQL statement',sql),row(run,button('Migration History',()=>{
      result={kind:'migrations',data:state.migrations.filter(item=>item.profile===connection)};render();
    })));
    const display=result??draft.result;
    if(!display){right.replaceChildren(note('Inspect a table, run SQL, or review schema statements executed by Studio.'));return;}
    if(display.kind==='schema'){
      const {table,columns,relationships,definition}=display.data;
      const tableNodes=[{id:'current',name:table},...relationships.map((item,index)=>({id:String(index),name:(item.target_schema?item.target_schema+'.':'')+item.target_table}))];
      const links=relationships.map((item,index)=>({from:'current',to:String(index),kind:'Foreign key',evidence:item.column_name+' → '+item.target_column}));
      right.replaceChildren(node('h3',table),outputTable(columns),node('h4','Foreign-key relationships'),outputTable(relationships),
        ...(links.length?[drawGraph({nodes:tableNodes,edges:links},'current',id=>{
          if(id==='current')return;
          const item=relationships[Number(id)];
          inspectTable({name:item.target_table,schema:item.target_schema},null);
        })]:[]),...(definition?[pre(definition)]:[]));
    }else if(display.kind==='migrations')right.replaceChildren(node('h3','Studio migration history'),outputTable(display.data));
    else if(display.kind==='sql')right.replaceChildren(node('h3','Query result'),...(display.data.affected!==undefined?[note('Affected rows · '+display.data.affected)]:[]),
      outputTable(display.data.rows),...(display.data.truncated?[note('Showing a bounded result set.')]:[]));
    else right.replaceChildren(note('Run a query to inspect its result.'));
  }
  function api(){
    const draft=activeTab('api');
    left.replaceChildren(field('Authentication',pickerFor('authentication',auth,value=>{auth=value;})),profileActions('authentication',auth),
      field('Environment',pickerFor('environment',environment,value=>{environment=value;})),profileActions('environment',environment),node('h3','Request history'),
      ...state.apiHistory.slice(0,12).map(item=>note(item.method+' · '+item.origin+' · '+item.status+' · '+clock(item.time))));
    const method=select(methods.map(value=>[value,value]),draft.method),url=input(draft.url),headers=area(draft.headers,3),query=area(draft.query,3),body=area(draft.body,7),json=check(draft.json);
    for(const [key,control] of [['method',method],['url',url],['headers',headers],['query',query],['body',body]]){
      control.oninput=()=>{draft[key]=control.value;};
    }
    json.onchange=()=>{draft.json=json.checked;};
    const format=button('Format JSON',()=>{
      try{body.value=JSON.stringify(JSON.parse(body.value),null,2);draft.body=body.value;notify('JSON is valid.');}
      catch{notify('The request body is not valid JSON.',true);}
    });
    center.replaceChildren(tabs('api'),fields(field('Method',method),field('Request URL',url)),
      fields(field('Headers (JSON)',headers),field('Query parameters (JSON)',query)),field('Request body',body),
      row(field('Validate as JSON',json),format,button('Send Request',()=>{
        dialog('Review outbound request',note(method.value+' '+url.value+(auth?' · A saved origin-bound credential will be used.':'')),
          'Send',async()=>{
            const value=await request('/request','POST',{method:method.value,url:url.value,headers:JSON.parse(headers.value||'{}'),
              query:JSON.parse(query.value||'{}'),body:body.value,json:json.checked,authentication:auth,environment,confirm:true});
            draft.result=value;state=await load();render();
          });
      },'primary')));
    const value=draft.result;
    if(!value){right.replaceChildren(note('Send a request to inspect its response.'));return;}
    let content=value.body;
    try{content=JSON.stringify(JSON.parse(value.body),null,2);}catch{}
    right.replaceChildren(node('h3','Response'),note('HTTP '+value.status+' · '+value.duration+' ms · '+value.bytes+' bytes'),
      ...(value.redirect?[note('Redirect returned. Review the destination separately.')]:[]),
      pre(value.headers),pre(content));
  }
  function ai(){
    const paths=graph?.paths??[];
    const choices=node('div',undefined,'technical-list');
    for(const path of paths.filter(path=>/\.(?:[cm]?[jt]sx?|sql|prisma|ya?ml|json|md)$/i.test(path)).slice(0,150)){
      const control=check(graphFiles.has(path));
      control.onchange=()=>{
        if(control.checked&&graphFiles.size>=5){control.checked=false;notify('Select up to five source files.',true);return;}
        if(control.checked)graphFiles.add(path);else graphFiles.delete(path);
      };
      choices.append(field(path,control));
    }
    left.replaceChildren(node('h3','Source context'),note('Choose up to five files from the active architecture project.'),choices);
    const model=select([['','Select model'],...Object.entries(state.models).filter(([id])=>id.startsWith('model:')).map(([id,item])=>[id,item.name])],'');
    const task=select(Object.entries(readable),'architecture'),question=area('',4),context=area('',8),consent=check(false);
    const insert=button('Include verified architecture',()=>{
      if(!graph)return;
      context.value=JSON.stringify({edges:graph.edges.slice(0,50),endpoints:graph.endpoints.slice(0,30)}).slice(0,16000);
    });
    const schema=button('Include inspected table schema',()=>{context.value=schemaContext;});
    insert.disabled=!graph;schema.disabled=!schemaContext;
    center.replaceChildren(fields(field('Task',task),field('Configured model',model)),field('Question',question),field('Optional context',context),
      row(insert,schema),field('Approve sharing selected input with this model',consent),row(button('Request Suggestion',control=>perform(control,async()=>{
        if(!consent.checked)throw Error('Approve sharing the selected inputs with the model.');
        const value=await request('/advise','POST',{project,action:task.value,model:model.value,question:question.value,context:context.value,
          paths:[...graphFiles],confirm:true});
        advice=value.text;right.replaceChildren(node('h3','Review suggestion'),note(value.model),pre(advice));notify('Suggestion ready for review.');
      }),'primary')));
    right.replaceChildren(node('h3','Review suggestion'),advice?pre(advice):note('Review results here before using SQL or API suggestions.'));
  }
  return {
    async open(id){
      visible=true;revision++;const current=revision;
      try{
        const data=await load(true);
        if(!visible||current!==revision)return;
        state=data;
        if(id&&project!==id)page='architecture';
        const chosen=id||project;
        if(chosen&&state.projects.some(item=>item.id===chosen)&&(!graph||graph.project!==chosen))await selectProject(chosen);
        else render();
      }catch(error){
        if(!visible||current!==revision)return;
        notify(error.message,true);
        if(error.status===401)center.replaceChildren(button('Open Settings',openSettings,'primary'));
      }
    },
    close(){visible=false;revision++;requestSeq++;if(modal.open)modal.close();}
  };
}
