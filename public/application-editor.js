import { element as make,actionButton as button,downloadText } from '/src/components/ui/elements.js';
import { enhanceEditor } from './appearance.js';
import { renderDiff } from './github.js';

const modes={preview:'Preview',code:'Code',visual:'Visual',ai:'Edit with AI'};
const properties={'color':'Text color','background-color':'Background','padding':'Padding','margin':'Margin','gap':'Gap','width':'Width','height':'Height','font-family':'Font family','font-size':'Font size','font-weight':'Font weight','border-radius':'Corner radius'};
function field(name,input){
  const element=make('label',undefined,'config-field');
  element.append(make('span',name),input);
  return element;
}
function input(value='',type='text'){
  const control=make('input');
  control.type=type;
  control.value=value;
  return control;
}
function options(values,selected){
  const element=make('select');
  for(const [key,name] of values){
    const option=make('option',name);
    option.value=key;
    element.append(option);
  }
  if(selected!==undefined)element.value=selected;
  return element;
}
function row(...children){
  const element=make('div',undefined,'application-actions');
  element.append(...children);
  return element;
}
async function request(path,method='GET',body,signal){
  const response=await fetch('/api/editor/'+path,{method,signal,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  if(!response.ok)throw Object.assign(Error(data.error??'Application editor request failed.'),{status:response.status});
  return data;
}

export function mountApplicationEditor({storage,activatePanel,openProject,openSourceControl,openSettings,openPullRequests,openImport,deleteProject,modelChoices}){
  const area=Object.fromEntries(['title','meta','toolbar','status','files','surface','inspector','inspector-title','diagnostics'].map(key=>[key,document.getElementById('application-'+key)]));
  const documents=new Map();
  let active='',openTabs=[],project,mode='code',selection='',viewport='desktop',entry='',sequence=0;
  let editorText,previewFrame,refreshToken=0,visualRequest=0,busy=false;
  let issues=[],runtime=[],filter='';
  let conversation='main',intent='ask',task,lastResult='',testEvidence='';
  let aiPaths=new Set(),aiInstruction='',aiModel='',proposal=null;
  let versionChoice='',snapshotChoice='';
  const path=verb=>'projects/'+project.project.id+(verb?'/'+verb:'');
  const dirty=()=>[...documents.values()].some(doc=>doc.draft!==doc.saved);
  const current=()=>documents.get(active);
  const status=(text='',error=false)=>{
    area.status.textContent=text;
    area.status.classList.toggle('error',error);
  };
  function remember(){
    if(project)storage.write('agentic-editor-'+project.project.id,JSON.stringify({aiModel,active,openTabs,mode,selection,viewport,entry,assistantOpen}));
  }
  function stored(id){
    try{return JSON.parse(storage.read('agentic-editor-'+id)??'{}')??{};}catch{return {};}
  }
  async function handle(control,operation){
    if(busy)return;
    busy=true;
    if(control)control.disabled=true;
    status();
    try{await operation();}
    catch(error){status(error.message,true);}
    finally{busy=false;if(control)control.disabled=false;}
  }
  function validSession(){
    return fetch('/api/settings/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  }
  async function ensureOpen(type,id){
    const load=()=>type==='run'?request('run/'+id,'POST',{}):request('projects/'+id);
    try{return await load();}
    catch(error){
      if(error.status!==401)throw error;
      if(!(await validSession()).ok)throw error;
      return load();
    }
  }
  async function open(type,id,file){
    activatePanel("application-surface");
    const generation=++sequence;
    const same=project&&(type==='project'&&project.project.id===id||type==='run'&&project.project.run===id);
    if(same){
      try{
        const clean=[...documents].filter(([,doc])=>doc.saved===doc.draft).map(([name])=>name);
        await refresh(clean);
        if(file&&project.files.includes(file))await selectFile(file,{selectMode:true});
      }catch(error){status(error.message,true);}
      return;
    }
    if(busy&&project){openProject('project',project.project.id);return;}
    if(dirty()&&!window.confirm('Open another project and discard unsaved editor changes?')){openProject('project',project.project.id);return;}
    conversation='main';intent='edit';lastResult='';testEvidence='';
    documents.clear();
    project=null;
    area.title.textContent='Edit Application';
    area.meta.textContent='';
    for(const key of ['toolbar','files','surface','inspector','diagnostics'])area[key].replaceChildren();
    status('Opening editable working copy…');
    try{
      const data=await ensureOpen(type,id);
      const info=type==='run'?await request('projects/'+data.id):data;
      if(generation!==sequence)return;
      project=info;
      const previous=stored(info.project.id);
      aiModel=previous.aiModel||'';
      assistantOpen=previous.assistantOpen!==false;
      mode=Object.hasOwn(modes,previous.mode)&&previous.mode!=='ai'?previous.mode:info.entry?'preview':'code';
      viewport=['desktop','tablet','mobile'].includes(previous.viewport)?previous.viewport:'desktop';
      entry=info.files.includes(previous.entry)?previous.entry:info.entry;
      active=info.files.includes(file)?file:info.files.includes(previous.active)?previous.active:entry||info.files[0]||'';
      if(file&&active===file)mode='code';
      openTabs=Array.isArray(previous.openTabs)?previous.openTabs.filter(name=>info.files.includes(name)).slice(0,20):[];
      selection=typeof previous.selection==='string'?previous.selection:'';
      issues=[];runtime=[];filter='';aiPaths=new Set();proposal=null;aiInstruction='';versionChoice='';snapshotChoice='';
      area.title.textContent=info.project.name;
      area.meta.textContent='Edit with AI · '+(info.project.remote?.fullName??'Local working copy');
      status();
      if(info.files.includes('package.json'))await loadFile('package.json').catch(()=>null);
      if(generation!==sequence)return;
      if(active)await selectFile(active);
      else{toolbar();fileExplorer();render();diagnostics();}
    }catch(error){
      if(generation!==sequence)return;
      status(error.message,true);
      if(error.status===401)area.surface.append(button('Open Settings',openSettings,'primary'));
      else area.surface.append(button('Retry',()=>open(type,id)));
    }
  }
  async function loadFile(name){
    if(documents.has(name))return documents.get(name);
    const id=project.project.id;
    const {contents}=await request(path('file')+'?'+new URLSearchParams({path:name}));
    if(project?.project.id!==id)return null;
    const doc={saved:contents,draft:contents};
    documents.set(name,doc);
    return doc;
  }
  async function selectFile(name,{selectMode=false}={}){
    const id=project.project.id;
    await loadFile(name);
    if(project?.project.id!==id)return;
    if(aiPaths.size===1&&aiPaths.has(active))aiPaths=new Set([name]);
    active=name;
    if(!openTabs.includes(name))openTabs.push(name);
    if(selectMode)mode='code';
    remember();toolbar();fileExplorer();render();diagnostics();
  }
  async function refresh(changed=[]){
    const original=project.project.id;
    const updated=await request(path());
    if(project?.project.id!==original)return;
    project=updated;
    aiPaths=new Set([...aiPaths].filter(name=>project.files.includes(name)));
    builtPreviews.delete(project.project.id);
    for(const name of changed)documents.delete(name);
    openTabs=openTabs.filter(name=>project.files.includes(name));
    if(!project.files.includes(active))active=project.entry||project.files[0]||'';
    if(!project.files.includes(entry))entry=project.entry;
    if(project.files.includes('package.json'))await loadFile('package.json').catch(()=>null);
    if(project?.project.id!==original)return;
    if(active)await loadFile(active);
    if(active&&!openTabs.includes(active))openTabs.push(active);
    refreshToken++;
    remember();toolbar();fileExplorer();render();diagnostics();
  }
  function switchMode(next){
    activatePanel("application-surface");
    mode=next;
    remember();toolbar();render();
  }
  function toolbar(){
    const nav=make('nav',undefined,'application-modes');
    nav.setAttribute('aria-label','Editor modes');
    for(const [key,name] of Object.entries(modes)){
      if(key==='visual')continue;
      const control=button(name,()=>switchMode(key));
      control.setAttribute('aria-pressed',String(mode===key));
      nav.append(control);
    }
    const save=button('Save',control=>handle(control,saveFile),'primary');
    save.dataset.editorSave='';
    save.disabled=!current()||current().draft===current().saved;
    const undo=button('Undo',control=>handle(control,()=>historyStep('undo')));
    const redo=button('Redo',control=>handle(control,()=>historyStep('redo')));
    undo.disabled=!project.undo;redo.disabled=!project.redo;
    const more=make('details',undefined,'studio-project-menu');
    const actions=make('div');
    actions.onclick=event=>{if(event.target.closest('button'))more.open=false;};
    more.append(make('summary','More'),actions);
    actions.append(button('Visual editor',()=>switchMode('visual')),button('Save As',saveAs),
      ...(current()?[button('Download current file',()=>downloadText(active,current().draft))]:[]),
      button('Deploy',()=>{location.hash='workflows/deployment';}),
      button('Versions',openVersions),button('Import Project',openImport),button('Source Control',()=>openSourceControl(project.project.id)),
      button('Testing & Debugging',()=>{location.hash='quality/'+project.project.id;}),
      button('Technical Studio',()=>{location.hash='technical/'+project.project.id;}),
      ...(project.project.remote?[button('Pull Requests',()=>openPullRequests(project.project.id))]:[]));
    actions.append(button('Delete Project',()=>deleteProject(project.project),'subtle danger-text'));
    const download=button('Export',c=>handle(c,async()=>{
      if(dirty())throw Error('Save your changes before exporting.');
      const response=await fetch('/api/editor/'+path('export'));
      if(!response.ok)throw Error((await response.json()).error||'Export failed.');
      const link=make('a');
      link.href=URL.createObjectURL(await response.blob());
      link.download='project-source.zip';link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }));
    download.title='Download saved editable source files';
    area.toolbar.replaceChildren(nav,row(undo,redo,save,download,more));
  }
  function fileExplorer(){
    const search=input(filter,'search');
    search.placeholder='Find a file';
    search.setAttribute('aria-label','Find a file');
    const list=make('div',undefined,'application-file-list');
    const draw=()=>{
      const files=project.files.filter(name=>name.toLowerCase().includes(filter.toLowerCase()));
      list.replaceChildren(...files.map(name=>{
        const item=button(name,control=>handle(control,()=>selectFile(name,{selectMode:mode==='preview'||mode==='ai'||mode==='visual'&&!name.endsWith('.html')})));
        item.title=name;
        if(name===active)item.setAttribute('aria-current','true');
        return item;
      }));
      if(!files.length)list.append(make('p',project.files.length?'No files match this search.':'This project has no saved source files. Create a file or propose one with AI.','config-description'));
    };
    search.oninput=()=>{filter=search.value;draw();};
    draw();
    area.files.replaceChildren(search,row(button('New file',newFile)),list);
  }
  async function saveFile(){
    const doc=current(),name=active;
    if(!doc||doc.saved===doc.draft)return;
    const contents=doc.draft;
    const result=await request(path('file'),'PUT',{path:name,contents,expected:doc.saved});
    builtPreviews.delete(project.project.id);
    doc.saved=contents;issues=result.issues;
    Object.assign(project,result);
    if(!project.files.includes(name))project.files=[...project.files,name].sort();
    refreshToken++;
    fileExplorer();toolbar();render();diagnostics();
    status('Saved '+name+'.');
  }
  function markDirty(){
    const save=area.toolbar.querySelector('[data-editor-save]');
    if(save)save.disabled=current()?.draft===current()?.saved;
    area.surface.querySelector('[data-editor-file-status]')?.replaceChildren(current()?.draft===current()?.saved?'Saved':'Unsaved changes');
  }
  function tabs(){
    const bar=make('div',undefined,'application-documents');
    for(const name of openTabs){
      const show=button(name,control=>handle(control,()=>selectFile(name)));
      show.title=name;
      if(name===active)show.setAttribute('aria-current','true');
      const close=button('×',control=>handle(control,async()=>{
        const doc=documents.get(name);
        if(doc&&doc.draft!==doc.saved&&!window.confirm('Close this file and discard its unsaved edits?'))return;
        openTabs=openTabs.filter(item=>item!==name);documents.delete(name);
        if(name===active){
          active='';
          if(openTabs.length){await selectFile(openTabs.at(-1));return;}
        }
        remember();toolbar();fileExplorer();render();
      }));
      close.setAttribute('aria-label','Close '+name);
      bar.append(row(show,close));
    }
    return bar;
  }
  const wide=matchMedia('(min-width:1200px)');
  let assistantOpen=false;
  function pausePreview(){
    previewFrame?.remove();
    previewFrame=undefined;
  }
  function updateSidePreview(){
    if(!project||mode!=='code'||document.getElementById('application').hidden)return;
    const host=area.inspector.querySelector('.side-preview');
    if(!host)return;
    if(wide.matches&&project.entry){
      area['inspector-title'].textContent='Live Preview';
      renderPreview(host);
    }else{
      pausePreview();
      host.replaceChildren();
      area['inspector-title'].textContent='Inspector';
    }
  }
  wide.addEventListener('change',updateSidePreview);
  function render(){
    editorText=undefined;previewFrame=undefined;
    area['inspector-title'].textContent=mode==='ai'?'AI Assistant':mode==='visual'?'Properties':'Inspector';
    area.inspector.replaceChildren();
    area.files.querySelector('.assistant-context')?.remove();
    if(mode==='ai'){
      const panel=make('div',undefined,'assistant-context assistant-workbench');
      area.surface.replaceChildren(panel);
      renderAI(panel);
      area.inspector.append(make('p','Review the proposed diff before applying changes.'));
      return;
    }
    const assistant=make('details',undefined,'assistant-context');
    assistant.open=assistantOpen;
    assistant.ontoggle=()=>{if(assistant.isConnected){assistantOpen=assistant.open;remember();}};
    assistant.append(make('summary','Edit with AI'));
    area.files.prepend(assistant);
    const fillAssistant=()=>{
      if(assistant.open&&!assistant.querySelector('textarea'))renderAI(assistant);
    };
    assistant.addEventListener('toggle',fillAssistant);
    fillAssistant();
    if(mode==='preview'){renderPreview();return;}
    if(mode==='visual'){activatePanel('application-inspector');renderVisual();return;}
    renderCode();
    const find=make('details',undefined,'editor-search');
    find.append(make('summary','Find & replace'),...area.inspector.childNodes);
    area.inspector.replaceChildren(find,make('div',undefined,'side-preview'));
    updateSidePreview();
  }
  function renderCode(){
    area.surface.replaceChildren(tabs());
    const doc=current();
    if(!doc){area.surface.append(make('p',project.files.length?'Select a file from the explorer.':'Start with a new file. Describe the page in Edit with AI and review the proposed index.html before applying it.','config-description'));return;}
    const source=make('textarea',undefined,'workspace-editor-text application-source');
    source.value=doc.draft;
    source.spellcheck=false;
    source.setAttribute('aria-label','Editing '+active);
    const fileStatus=make('small',undefined,'config-description');
    fileStatus.dataset.editorFileStatus='';
    const completion=make('div',undefined,'application-completions');
    completion.hidden=true;
    editorText=source;
    source.oninput=()=>{doc.draft=source.value;completion.hidden=true;markDirty();};
    source.onkeydown=event=>{
      if((event.metaKey||event.ctrlKey)&&event.key==='s'){
        event.preventDefault();handle(null,saveFile);
      }
      if(event.ctrlKey&&event.code==='Space'){event.preventDefault();complete();}
      if(event.key==='Tab'&&!event.shiftKey&&!completion.hidden&&completion.firstChild){
        event.preventDefault();completion.firstChild.click();
      }
      if(event.key==='Escape')completion.hidden=true;
    };
    function complete(){
      const caret=source.selectionStart;
      const word=/[\w$-]+$/.exec(source.value.slice(0,caret))?.[0]??'';
      const vocabulary=['const','let','function','return','import','export','async','await','class','document','querySelector','addEventListener','display','padding','margin','background-color','section','button','label'];
      const words=new Set([...vocabulary,...(source.value.match(/[A-Za-z_$][\w$-]{2,}/g)??[])]);
      const results=[...words].filter(value=>value!==word&&value.startsWith(word)).sort().slice(0,12);
      completion.replaceChildren(...results.map(value=>button(value,()=>{
        source.setRangeText(value,caret-word.length,caret,'end');
        source.dispatchEvent(new Event('input'));
        source.focus();
      })));
      completion.hidden=!results.length;
      if(!results.length)status('No completions for this selection.');
    }
    const find=input(),replacement=input();
    const findNext=()=>{
      const query=find.value;
      if(!query)return;
      const original=source.value;
      let index=original.indexOf(query,source.selectionEnd);
      if(index<0)index=original.indexOf(query);
      if(index<0){status('Text not found.');return;}
      source.focus();source.setSelectionRange(index,index+query.length);
    };
    area.surface.append(row(fileStatus,button('Complete',complete),button('Format',control=>handle(control,async()=>{
      const before=doc.draft;
      const {contents}=await request(path('format'),'POST',{path:active,contents:before});
      if(doc.draft!==before)throw Error('The buffer changed during formatting. Try again.');
      source.value=contents;source.dispatchEvent(new Event('input'));status('Formatted the current buffer.');
    })),button('Validate',control=>handle(control,async()=>{
      issues=await request(path('validate'),'POST',{path:active,contents:doc.draft});diagnostics();
      status(issues.length?'See diagnostics for validation results.':'Source validation passed.');
    })),button('View diff',control=>handle(control,async()=>{
      const change=await request(path('compare-file'),'POST',{path:active,contents:doc.draft});
      showComparison('Unsaved file changes',change);
    }))),enhanceEditor(source),completion);
    area.inspector.append(field('Find text',find),row(button('Find next',findNext)),
      field('Replace with',replacement),row(button('Replace match',()=>{
        if(!find.value)return;
        if(source.value.slice(source.selectionStart,source.selectionEnd)!==find.value){findNext();return;}
        source.setRangeText(replacement.value,source.selectionStart,source.selectionEnd,'end');
        source.dispatchEvent(new Event('input'));findNext();
      }),button('Replace all',()=>{
        if(!find.value)return;
        source.value=source.value.split(find.value).join(replacement.value);
        source.dispatchEvent(new Event('input'));
      })));
    markDirty();
  }
  function frameFor(html,visual=false,defer=false){
    const frame=make('iframe');
    frame.title=visual?'Select a visible component':'Isolated application preview';
    frame.setAttribute('sandbox','allow-scripts allow-forms');
    frame.referrerPolicy='no-referrer';
    if(!defer)frame.src='/api/editor/'+path('preview')+'?'+new URLSearchParams({entry:html,revision:String(refreshToken),...(visual?{visual:'1'}:{})});
    frame.dataset.viewport=visual?'desktop':viewport;
    previewFrame=frame;
    return frame;
  }
  const builtPreviews=new Map();
  function sourceOnlyPackage(){
    try{
      const config=JSON.parse(documents.get('package.json')?.saved);
      return project.files.includes('index.html')&&!config.scripts?.build&&!config.devDependencies?.vite&&!config.dependencies?.vite;
    }catch{return false;}
  }
  function renderPreview(target=area.surface,sourceOnly=false){
    const html=project.files.filter(name=>/\.html$/i.test(name));
    const packages=project.files.filter(name=>/(^|\/)package\.json$/.test(name));
    const targets=[...html,...packages.filter(name=>!html.includes(name.slice(0,-12)+'index.html'))];
    if(!targets.length){
      if(target===area.surface)area.inspector.replaceChildren();
      const readme=project.files.find(name=>/(^|\/)readme(\.md|\.txt)?$/i.test(name));
      const file=readme||project.files[0];
      target.replaceChildren(make('p','No HTML or npm package found. This repository needs its own runtime.','config-description'));
      if(file)target.append(button('Open '+file,()=>selectFile(file,{selectMode:true})));
      return;
    }
    const picker=options(targets.map(name=>[name,name]),targets.includes(entry)?entry:targets[0]);
    picker.onchange=()=>{entry=picker.value;builtPreviews.delete(project.project.id);remember();renderPreview(target);};
    const display=options([['desktop','Desktop'],['tablet','Tablet'],['mobile','Mobile']],viewport);
    const root=picker.value.replace(/[^/]+$/,'');
    const manifest=root+'package.json';
    const packageOnly=picker.value===manifest;
    const npmApp=packageOnly||picker.value===root+'index.html'&&packages.includes(manifest)&&(root!==''||!sourceOnlyPackage());
    const needsBuild=packageOnly||npmApp&&!sourceOnly&&project.files.some(name=>name.startsWith(root)&&/^(vite\.config\.|(?:src\/)?(?:main|index)\.(?:tsx?|jsx)$)/.test(name.slice(root.length)));
    const id=project.project.id;
    const built=!sourceOnly&&builtPreviews.get(id);
    const frame=frameFor(picker.value,false,needsBuild||built);
    if(built)frame.src=built;
    display.onchange=()=>{viewport=display.value;frame.dataset.viewport=viewport;remember();};
    const stage=make('div',undefined,'application-preview');
    if(needsBuild&&!built){
      const hint=make('p','Choose Build Preview to bundle the selected frontend. The package must support Vite or produce a static website with npm run build.','config-description');
      stage.append(hint);
    }else stage.append(frame);
    if(npmApp&&!built&&!sourceOnly){
      const initial=stage.firstElementChild;
      request(path('vite-cache')+'?target='+encodeURIComponent(manifest)).then(result=>{
        if(result.url&&initial?.isConnected&&project?.project.id===id){
          builtPreviews.set(id,result.url);
          renderPreview(target);
        }
      }).catch(()=>{});
    }
    target.replaceChildren(row(field('Preview target',picker),field('Viewport',display),
      button('Refresh',()=>{refreshToken++;renderPreview(target);}),
      ...(npmApp?[button('Build Preview',async control=>{
        if(!window.confirm('Download dependencies for '+manifest+' and run Vite or the repository’s build script offline in Docker? Without a package lock, versions are resolved temporarily.'))return;
        control.disabled=true;control.textContent='Building…';
        const progress=make('p','Building '+manifest+' in Docker…','config-description');
        if(!built)stage.replaceChildren(progress);
        status('Building an isolated web preview…');
        try{
          const response=await fetch('/api/editor/projects/'+id+'/vite-build',{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true,target:manifest})});
          const result=await response.json();
          if(!response.ok)throw Error(result.error);
          if(project?.project.id===id&&stage.isConnected&&control.isConnected){
            builtPreviews.set(id,result.url);
            renderPreview(target);status('Isolated web preview built.');
          }
        }catch(error){
          progress.textContent=error.message;
          if(project?.project.id===id)status(error.message,true);
        }finally{control.disabled=false;control.textContent='Build Preview';}
      },'primary')]:[]),
      ...(!packageOnly&&(built||needsBuild)?[button('Source Preview',()=>{builtPreviews.delete(id);renderPreview(target,true);})]:[]),
      button('Stop',()=>{pausePreview();stage.replaceChildren(button('Run preview',()=>renderPreview(target)));}),
      button('Full screen',()=>stage.requestFullscreen().catch(error=>status(error.message,true)))),
      stage);
    if(target===area.surface)area.inspector.replaceChildren(make('p','Preview uses saved source in an isolated frame. Project servers and external requests are unavailable.','config-description'));
  }
  function renderVisual(){
    const html=project.files.filter(name=>/\.html$/i.test(name));
    area.surface.replaceChildren();
    if(!html.length){
      area.surface.append(make('p','Visual editing supports components in HTML files.', 'config-description'),row(button('Open Code Editor',()=>switchMode('code'))));
      return;
    }
    if(!active?.endsWith('.html')){selectFile(entry||html[0]).catch(error=>status(error.message,true));return;}
    const file=active, doc=current();
    const chooser=options(html.map(name=>[name,name]),file);
    chooser.onchange=()=>handle(null,()=>selectFile(chooser.value));
    const stage=make('div',undefined,'application-preview application-visual-preview');
    if(doc.saved!==null)stage.append(frameFor(file,true));
    const outlet=make('div',undefined,'application-outline');
    area.surface.append(row(field('HTML document',chooser),button('Open in Code Editor',()=>switchMode('code'))),stage,
      make('h3','Components'),outlet);
    const generation=++visualRequest;
    request(path('visual'),'POST',{source:doc.draft}).then(components=>{
      if(mode!=='visual'||generation!==visualRequest||file!==active)return;
      const choose=key=>{
        selection=key;remember();
        [...outlet.children].forEach(item=>item.setAttribute('aria-pressed',String(item.dataset.component===key)));
        renderProperties(components.find(item=>item.key===key),doc);
      };
      for(const component of components){
        const option=button('<'+component.tag+'>'+ (component.label?' '+component.label:''),()=>choose(component.key));
        option.dataset.component=component.key;
        option.style.setProperty('--component-depth',String(Math.min(6,component.depth)));
        outlet.append(option);
      }
      choose(components.some(item=>item.key===selection)?selection:components[0]?.key??'');
      if(!components.length)outlet.append(make('p','No explicit HTML components found. Add markup in Code Editor.','config-description'));
    }).catch(error=>{if(generation===visualRequest&&mode==='visual')status(error.message,true);});
  }
  function renderProperties(component,doc){
    area.inspector.replaceChildren();
    if(!component){
      area.inspector.append(make('p','Select a component in the preview or outline.', 'config-description'));
      return;
    }
    const update=(action,value,name)=>handle(null,async()=>{
      const before=doc.draft;
      const {contents}=await request(path('visual'),'POST',{source:before,operation:{key:component.key,action,value,name,confirm:action==='remove'}});
      if(doc.draft!==before)throw Error('The source changed. Select the component again.');
      doc.draft=contents;
      status('Visual edit ready to save.');
      toolbar();renderVisual();
    });
    area.inspector.append(make('h3','<'+component.tag+'>'));
    if(component.text!==null){
      const text=make('textarea');text.value=component.text;
      area.inspector.append(field('Text',text),row(button('Apply text',()=>update('text',text.value))));
    }
    for(const [name,label] of Object.entries(properties)){
      const control=input(component.values[name]);
      const apply=()=>{
        if(control.value&&!CSS.supports(name,control.value)){status('Enter a valid CSS value for '+label.toLowerCase()+'.',true);return;}
        update('style',control.value.trim(),name);
      };
      control.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();apply();}};
      area.inspector.append(row(field(label,control),button('Apply',apply)));
    }
    const movement=row();
    if(component.up)movement.append(button('Move up',()=>update('up')));
    if(component.down)movement.append(button('Move down',()=>update('down')));
    if(component.canRemove)movement.append(button('Remove component',()=>{
      if(window.confirm('Remove this component and its children from the draft?'))update('remove');
    },'subtle danger-text'));
    area.inspector.append(movement);
    if(component.canAdd){
      const picker=options([['heading','Heading'],['paragraph','Paragraph'],['button','Button'],['section','Section'],['divider','Divider']]);
      area.inspector.append(row(field('New component',picker),button('Add',()=>update('add',picker.value))));
    }
  }
  function renderAI(host){
    const id=project.project.id;
    const here=()=>project?.project.id===id;
    const base=path();
    const modePicker=options([['ask','Ask · read only'],['edit','Edit · propose diff'],['agent','Agent · plan and edit']],intent);

    const configured=modelChoices();
    const selected=configured.some(([key])=>key===aiModel)||aiModel==='agent'?aiModel:configured[0]?.[0];
    const model=options(configured.length?[...configured,['agent','Agent routing']]:[['','No model configured']],selected);
    model.disabled=!configured.length;
    if(!configured.length)host.append(make('p','Add a generation model in Settings, then return to this project. Project tools remain available.'),button('Configure AI model',openSettings));
    model.onchange=()=>{aiModel=model.value;approved.checked=false;remember();};
    const selectedModel=()=>model.value==='auto'?configured.find(([key])=>key==='auto')?.[2]:model.value;
    const instruction=make('textarea');instruction.value=aiInstruction;instruction.rows=4;
    instruction.placeholder='Ask about this project or describe a change';

    const thread=make('div',undefined,'assistant-thread');
    const expand=button('Expand chat',()=>{
      const expanded=host.classList.toggle('assistant-expanded');
      expand.textContent=expanded?'Dock chat':'Expand chat';
    });
    thread.setAttribute('aria-live','polite');
    const activity=make('p','','config-description');
    const show=messages=>{
      thread.replaceChildren();
      for(const {role,content,created} of messages){
        const card=make('article');
        card.dataset.role=role;
        const label=['assistant','plan','proposal'].includes(role)?'AI suggestion · '+role:role;
        card.append(make('strong',label+' · '+new Date(created).toLocaleTimeString()));
        for(const [index,part] of content.split('```').entries()){
          if(index%2){
            const code=make('pre');
            for(const word of part.split(/(\b(?:function|return|const|let|import|export|class|async|await|if|else|throw)\b)/))
              code.append(/^(function|return|const|let|import|export|class|async|await|if|else|throw)$/.test(word)?make('b',word):word);
            card.append(code);
          }else for(const chunk of part.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)){
            const file=chunk.slice(1,-1);
            if(chunk.startsWith('`')&&project.files.includes(file))card.append(button(file,c=>handle(c,()=>selectFile(file,{selectMode:true}))));
            else if(chunk.startsWith('`'))card.append(make('code',file));
            else if(chunk.startsWith('**'))card.append(make('strong',chunk.slice(2,-2)));
            else card.append(chunk);
          }
        }
        thread.append(card);
      }
      thread.scrollTop=thread.scrollHeight;
    };
    const history=make('details');
    const activityList=make('div');
    const conversationList=make('div');
    const filterHistory=input('','search');
    filterHistory.placeholder='Search conversations';
    filterHistory.setAttribute('aria-label','Search conversations');
    const currentThread=make('summary','Conversations');
    const connection=make('small','Connecting…');
    const live=make('div',undefined,'copilot-live');
    let lastBuildFailed=false;
    live.setAttribute('aria-live','polite');
    const changeThread=next=>{
      if(busy||proposal?.proposal){status('Finish the pending task before switching conversations.',true);return;}
      conversation=next;lastResult='';aiInstruction='';testEvidence='';render();
    };
    const manage=async operation=>{
      if(busy||proposal?.proposal)return status('Finish the pending task first.',true);
      const title=operation==='delete'?'':window.prompt('Conversation title');
      if(operation==='delete'?!window.confirm('Delete this conversation? Execution audit metadata is retained.'):!title)return;
      try{
        const result=await request(base+'/threads','POST',{id:conversation,operation,title});
        if(here())changeThread(result.id);
      }catch(error){status(error.message,true);}
    };
    history.append(currentThread,filterHistory,row(button('New',()=>manage('new')),button('Rename',()=>manage('rename')),
      button('Delete',()=>manage('delete'))),conversationList,make('h4','Recent activity'),activityList);
    const reload=async()=>{
      const key=conversation;
      const params='?conversation='+encodeURIComponent(key);
      const [messages,threads,jobs]=await Promise.all([request(base+'/conversation'+params),
        request(base+'/threads'+params+'&query='+encodeURIComponent(filterHistory.value)),request(base+'/executions'+params)]);
      if(!here()||!host.isConnected||key!==conversation)return;
      if(!runId.value)runId.value=jobs.find(job=>job.tool==='agents.start_task'&&job.status==='COMPLETED')?.summary??'';
      connection.textContent='Project connected';
      show(messages);
      lastBuildFailed=messages.findLast(item=>item.role==='build')?.content.startsWith('Build failed:')??false;
      conversationList.replaceChildren();
      for(const item of threads.items){
        if(item.id===key)currentThread.textContent='History · '+item.title;
        conversationList.append(button(item.title,()=>changeThread(item.id)));
      }
      activityList.replaceChildren();
      for(const job of jobs.slice(0,12)){
        const line=make('p',job.tool+' · '+job.status+' · '+new Date(job.created).toLocaleTimeString()+'\n'+(job.error||job.summary||''));
        line.title=job.id;
        if(job.status==='WAITING_APPROVAL'&&!proposal)line.append(button('Review changes',c=>handle(c,async()=>{
          const result=await tool('editor.validate_patch',{proposal:job.proposal});
          proposal={...result,proposal:job.proposal,model:job.model};switchMode('ai');
        })));
        if(['RUNNING','PLANNING'].includes(job.status)&&['assistant.ask','editor.propose_patch','build.start'].includes(job.tool))
          line.append(button('Cancel',async()=>{try{await request(base+'/cancel','POST',{id:job.id});await reload();}catch(e){status(e.message,true);}}));
        if(job.tool==='tests.run'&&job.status==='RUNNING'&&job.summary)line.append(button('Stop tests',c=>handle(c,async()=>{
          await tool('tests.cancel',{id:job.summary});await reload();
        })));
        activityList.append(line);
      }
    };
    filterHistory.onsearch=()=>reload().catch(e=>status(e.message,true));
    filterHistory.onkeydown=e=>{if(e.key==='Enter')reload().catch(err=>status(err.message,true));};
    const review=async payload=>{
      const info=await request(base+'/approvals','POST',payload);
      const panel=make('div',undefined,'copilot-review');
      const impact={
        'build.start':'Install npm packages without lifecycle scripts and build offline in Docker. Without a lockfile, versions are resolved temporarily.',
        'tests.run':'Execute the listed tests against saved source in isolated containers.',
        'editor.restore_snapshot':'Save a recovery snapshot and restore the listed files, including any deletions.',
        'agents.start_task':'Delegate one task. Model tasks send the description and assigned project knowledge to the configured provider.',
        'git.commit':'Create a local commit from all staged files.',
        'git.pull':'Fetch and fast-forward the working branch. Saved files may change.',
        'git.fetch':'Contact the configured remote and update remote tracking branches.',
        'git.stage':'Update the Git index for the selected paths.',
        'git.create_branch':'Create a local branch at the current commit.'
      };
      panel.append(make('p',impact[info.operation]),make('strong',project.project.name+' · '+info.risk),
        make('pre',info.resources.join('\n')),make('pre',JSON.stringify(info.details.args,null,2)));
      if(info.changes)panel.append(diffs(info.changes));
      const details=make('details');
      details.append(make('summary','Approval details'),make('pre',JSON.stringify({approval:info.approval,...info.details},null,2)));
      panel.append(details);
      const ok=await new Promise(resolve=>{
        const box=dialog('Review '+info.operation,panel);
        const confirm=button('Approve and run',()=>box.close('approved'),'primary');
        confirm.disabled=Boolean(info.changes?.some(c=>!c.patch.startsWith('diff --git ')));
        panel.append(row(confirm,button('Reject',()=>box.close('rejected'))));
        box.addEventListener('close',()=>resolve(box.returnValue==='approved'),{once:true});
      });
      if(!ok||dirty()||!here()||payload.conversation!==conversation||intent!==payload.mode){
        await request(base+'/approvals','POST',{tool:payload.tool,conversation:payload.conversation,reject:info.approval});
        throw Error('Operation declined or context changed. No action was started.');
      }
      payload.approval=info.approval;
    };
    const tool=async(name,args={},work)=>{
      const execution=crypto.randomUUID();
      const payload={execution,conversation,mode:intent,tool:name,args,confirm:true};
      if(['git.stage','git.create_branch','git.commit','git.fetch','git.pull','build.start','tests.run','agents.start_task','editor.restore_snapshot'].includes(name))await review(payload);
      if(work)work.execution=execution;
      let events;
      const timer=setTimeout(()=>{
        events=new EventSource('/api/editor/'+base+'/events?id='+execution);
        events.onmessage=event=>{
          const data=JSON.parse(event.data);
          if(data.event==='message.delta')live.textContent=data.text;
          if(data.event==='execution.status')activity.textContent=name+' · '+data.status;
          if(['execution.completed','execution.failed','execution.cancelled','approval.required'].includes(data.event))events.close();
        };
      },350);
      try{return await request(base+'/tool','POST',payload);}
      finally{clearTimeout(timer);events?.close();live.textContent='';if(work)work.execution=null;}
    };
    const contextTools=make('details');
    const query=input('','search');
    query.setAttribute('aria-label','Search saved source');
    const output=make('pre');
    const inspect=(name,args={})=>handle(null,async()=>{
      const result=await tool(name,args);
      delete result.execution;
      output.textContent=JSON.stringify(result,null,2);
      await reload();
    });
    const delegates=make('details');
    const delegateSelect=make('select'),operationSelect=make('select'),delegateOutput=make('pre');
    const runId=input('');
    const listAgents=button('Load agents',c=>handle(c,async()=>{
      const {agents}=await tool('agents.list');
      delegateSelect.replaceChildren();
      for(const agent of agents){
        const option=make('option',agent.name+' · '+agent.model);
        option.value=agent.id;delegateSelect.append(option);
      }
      delegateSelect.onchange=()=>{
        operationSelect.replaceChildren();
        const agent=agents.find(a=>a.id===delegateSelect.value);
        for(const name of agent?.tools??[]){
          const option=make('option',name==='file'?'Read '+active:name);
          option.value=name;operationSelect.append(option);
        }
      };
      delegateSelect.onchange();
      delegateOutput.textContent=agents.length?'Choose a task and enter its description in Message.':'No enabled agents. Configure an agent in Orchestration.';
    }));
    const agentCommand=(verb,c)=>handle(c,async()=>{
      const operation=operationSelect.value;
      const args=verb==='start_task'?{agent:delegateSelect.value,operation,description:instruction.value,...(operation==='file'?{path:active}:{})}:{id:runId.value};
      const result=await tool('agents.'+verb,args);
      runId.value=result.id;
      delegateOutput.textContent=JSON.stringify(result,null,2);
      await reload();
    });
    delegates.append(make('summary','Agent tasks'),listAgents,field('Assigned agent',delegateSelect),field('Operation',operationSelect),
      button('Delegate message',c=>agentCommand('start_task',c)),field('Task run ID',runId),
      row(button('Inspect task',c=>agentCommand('status',c)),button('Cancel task',c=>agentCommand('cancel_task',c))),delegateOutput);
    const backups=make('details');
    const snapshot=options(project.snapshots.map(s=>[s.id,s.title+' · '+new Date(s.created).toLocaleString()]));
    backups.append(make('summary','Recovery'),field('Saved snapshot',snapshot),
      button('Create snapshot',c=>handle(c,async()=>{
        if(dirty())throw Error('Save your drafts first.');
        const title=window.prompt('Snapshot name');
        if(title){await tool('editor.create_snapshot',{title});await refresh();}
      })),button('Review restore',c=>handle(c,async()=>{
        if(dirty())throw Error('Save your drafts first.');
        const result=await tool('editor.restore_snapshot',{id:snapshot.value});
        await refresh(result.changed);
      })));
    const shareDiff=input('','checkbox');
    const gitAction=(action,args)=>handle(null,async()=>{
      if(dirty())throw Error('Save unsaved files before Git operations.');
      if(intent!=='agent')throw Error('Choose Agent mode for Git changes.');
      const result=await tool(action,args);
      output.textContent=JSON.stringify(result,null,2);
      if(action==='git.pull')await refresh([...documents.keys()]);
      else await reload();
    });
    const gitActions=make('details');
    gitActions.append(make('summary','Git actions · Agent mode'),row(
      button('Create branch',()=>{const name=window.prompt('New branch name');if(name)gitAction('git.create_branch',{name});}),
      button('Stage active file',()=>gitAction('git.stage',{paths:[active]})),
      button('Commit staged files',()=>{const message=window.prompt('Commit all staged changes with this message');if(message)gitAction('git.commit',{message});}),
      button('Fetch',()=>gitAction('git.fetch',{})),button('Pull',()=>gitAction('git.pull',{}))));
    shareDiff.onchange=()=>{approved.checked=false;};
    contextTools.append(make('summary','Project and Git tools'),field('Search saved source',query),
      row(button('Search',()=>inspect('project.search',{query:query.value})),button('Dependencies',()=>inspect('project.get_dependencies')),
        button('Git status',()=>inspect('git.status')),button('Diff',()=>inspect('git.diff')),button('PR outline',()=>inspect('git.prepare_pull_request'))),
      field('Share unstaged diff with next message',shareDiff),gitActions,output);
    const approved=input('','checkbox');
    const files=make('div',undefined,'application-file-list');
    if(!aiPaths.size&&project.files.includes(active))aiPaths.add(active);
    for(const name of project.files){
      const check=input('','checkbox');check.checked=aiPaths.has(name);
      check.onchange=()=>{if(check.checked)aiPaths.add(name);else aiPaths.delete(name);approved.checked=false;};
      files.append(field(name,check));
    }
    const picker=make('details');
    const create=input('');
    const memories=make('div');
    const selectionLabel=make('summary');
    const newPath=field(project.files.length?'New file path (optional)':'First file path',create);
    create.placeholder='index.html';
    if(!project.files.length){picker.open=true;create.value='index.html';instruction.placeholder='Describe the first page to create in index.html';}
    picker.append(selectionLabel,files,newPath,memories);
    const documentsToSend=new Map();
    picker.append(button('Choose project memory',c=>handle(c,async()=>{
      const response=await fetch('/api/library',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scope:id,action:'overview'})});
      const data=await response.json();
      if(!response.ok)throw Error(data.error);
      documentsToSend.clear();memories.replaceChildren();approved.checked=false;ready();
      for(const item of data.documents.filter(d=>d.review!=='unverified')){
        const check=input('','checkbox');
        check.onchange=()=>{
          approved.checked=false;
          if(check.checked)documentsToSend.set(item.id,{id:item.id,version:item.version});
          else documentsToSend.delete(item.id);
        };
        memories.append(field(item.name,check));
      }
      if(!memories.childElementCount)memories.append('No reviewed memory available.');
    })));
    const stop=button('Stop task',async()=>{
      if(!task||task.id!==id)return;
      try{
        if(task.run)await tool('tests.cancel',{id:task.run});
        else if(task.execution)await request(base+'/cancel','POST',{id:task.execution});
        else task.controller.abort();
      }catch(error){status(error.message,true);}
    });
    const monitor=()=>{
      activity.textContent=task?.id===id?task.label:lastResult;
      stop.hidden=task?.id!==id;
    };
    const run=(control,label,operation)=>handle(control,async()=>{
      if(dirty())throw Error('Save or discard unsaved changes before continuing.');
      modePicker.disabled=true;
      const currentTask={id,label,controller:new AbortController()};
      task=currentTask;monitor();
      try{await operation(currentTask);}
      catch(error){
        if(here())lastResult=error.name==='AbortError'?'Request stopped.':error.message;
        throw error;
      }finally{
        task=null;modePicker.disabled=false;
        if(here()){
          if(host.isConnected){monitor();await reload();}
          else render();
        }
      }
    });
    const submit=control=>run(control,'Waiting for '+modePicker.selectedOptions[0].textContent,async work=>{
      if(!ready())throw Error(hint.textContent);
      if(proposal?.proposal&&intent!=='ask')throw Error('Apply or reject the pending proposal first.');
      const body={includeDiff:shareDiff.checked,create:intent==='ask'?'':create.value.trim(),documents:[...documentsToSend.values()],model:selectedModel(),instruction:instruction.value,paths:[...aiPaths],active,
        component:mode==='visual'?selection:undefined,start:editorText?.selectionStart,end:editorText?.selectionEnd,
        diagnostics:[testEvidence,...runtime,...issues.map(i=>i.path+': '+i.message)].join('\n').slice(0,3500)};
      approved.checked=false;
      shareDiff.checked=false;ready();
      const result=await tool(intent==='ask'?'assistant.ask':'editor.propose_patch',body,work);
      if(!here())return;
      lastResult=result.model+' · '+(result.proposal?'Waiting for approval':'No files changed');
      show(result.messages);
      if(result.proposal){proposal=result;switchMode('ai');}
    }).finally(ready);
    async function quality(route,body){
      const response=await fetch('/api/quality/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
      const data=await response.json();
      if(!response.ok)throw Error(data.error);
      return data;
    }
    const tests=button('Run tests',c=>run(c,'Discovering tests…',async work=>{
      const found=await quality('?project='+id);
      const names=found.tests.map(t=>t.path);
      if(!names.length)throw Error('No supported tests discovered.');
      if(!here()||work.controller.signal.aborted)return;
      let result=await tool('tests.run',{tests:names},work);
      work.run=result.id;
      if(work.controller.signal.aborted)await quality('runs/'+work.run+'/stop',{});
      while(['QUEUED','RUNNING'].includes(result.status)){
        work.label='Tests · '+result.status+' · '+work.run;monitor();
        await new Promise(resolve=>setTimeout(resolve,750));
        result=await quality('runs/'+work.run);
      }
      if(!here())return;
      testEvidence=['Tests '+result.status+' · '+result.id,result.tests.join(', '),result.error,
        ...result.cases.map(item=>item.name+' · '+(item.error||item.status||(item.skipped?'skipped':item.passed?'passed':'not passed'))),...result.logs].filter(Boolean).join('\n');
      lastResult=testEvidence;monitor();
    }));
    tests.dataset.copilotTests='';
    const build=button('Build Vite',c=>{
      return run(c,'Building Vite preview…',async work=>{
        const result=await tool('build.start',{},work);
        const reachable=await fetch(result.url,{cache:'no-store'});
        if(!reachable.ok||!((await reachable.text()).trim()))throw Error('Vite output is not reachable.');
        if(here()){builtPreviews.set(id,result.url);lastResult='Vite preview built. Tests not run.';switchMode('preview');}
      });
    });
    build.dataset.copilotBuild='';
    build.hidden=sourceOnlyPackage()&&!project.files.some(name=>name.endsWith('/package.json'));
    const previewAction=action=>handle(null,async()=>{
      const result=await tool('preview.'+action);
      if(action==='stop'){builtPreviews.delete(id);pausePreview();status('Preview stopped.');}
      else{
        entry=result.entry;refreshToken++;
        const url='/api/editor/'+base+'/managed-preview?token='+encodeURIComponent(result.token);
        const response=await fetch(url,{cache:'no-store'});
        if(!response.ok)throw Error((await response.json()).error);
        if(!(await response.text()).trim())throw Error('Empty preview response.');
        builtPreviews.set(id,url);
        switchMode('preview');
      }
    });
    instruction.onkeydown=e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();submit(null);}};
    const docs=button('Project guide',()=>{
      instruction.value=aiInstruction='Use the selected documentation and manifests to explain setup, environment variables, build and test commands with citations. Mark unverified steps.';
      picker.open=true;approved.checked=false;ready();instruction.focus();
    });
    const diagnose=button('Diagnose',()=>{
      instruction.value=aiInstruction='Analyze the latest build, test and runtime errors. Cite evidence and affected files. Propose a minimal fix and explain how to verify it.';
      approved.checked=false;ready();instruction.focus();
    });
    const submitMessage=button('Propose changes',submit,'primary');
    const hint=make('small',undefined,'assistant-guidance');
    hint.role='status';
    const consent=field('Share the selected saved files, project paths, Git status, recent chat and diagnostics with this model for one request',approved);
    consent.classList.add('assistant-consent');
    function ready(){
      const adding=intent!=='ask'&&create.value.trim();
      newPath.hidden=intent==='ask';
      picker.querySelector('summary').title='Choose saved files to share';
      const max=adding?7:8;
      selectionLabel.textContent=!project.files.length?'No saved files yet':aiPaths.size?'Files · '+[...aiPaths].join(', '):'Choose files · up to '+max;
      const reason=!model.value?'Configure a model before sending a message.':
        !instruction.value.trim()?'Describe what you want the model to do.':
        aiPaths.size>max?'Select at most '+max+' saved files.':
        adding&&project.files.includes(adding)?'Select the existing file instead of creating it.':
        intent!=='ask'&&!aiPaths.size&&!adding?'Select a saved file or enter a new file path.':
        !approved.checked?'Check the sharing box above to send this request.':'';
      hint.textContent=reason;
      hint.hidden=!reason;
      submitMessage.disabled=!!reason||!!task;
      return !reason;
    }
    host.addEventListener('change',ready);
    create.oninput=()=>{approved.checked=false;ready();};
    instruction.oninput=()=>{aiInstruction=instruction.value;ready();};
    approved.disabled=!configured.length;
    const tools=make('details');
    tools.append(make('summary','Build, test and project tools'),contextTools,delegates,backups);
    const selectors=row(field('Mode',modePicker),field('Model',model));
    selectors.classList.add('assistant-selectors');
    if(mode==='ai')picker.open=true;
    host.append(row(connection,...(mode==='ai'?[]:[expand]),button('Manage models',openSettings)),selectors,history,thread,live,activity,stop,
      field('Message',instruction),picker,consent,hint,
      row(submitMessage,diagnose,docs,button('Clear chat',c=>handle(c,async()=>{
        if(window.confirm('Clear saved conversation and assistant build messages for this project?')){
          await request(base+'/clear-chat','POST',{conversation});await reload();
        }
      }))),tools);
    tools.append(row(build,tests,button('Preview',()=>previewAction('start')),button('Restart preview',()=>previewAction('restart')),button('Stop preview',()=>previewAction('stop')),
        button('Build logs',c=>handle(c,async()=>{
          const jobs=await request(base+'/executions?conversation='+encodeURIComponent(conversation));
          const build=jobs.find(job=>job.tool==='build.start');
          if(!build)throw Error('No recorded Copilot build in this conversation.');
          const result=await tool('build.logs',{id:build.id});
          dialog('Build '+result.status,make('pre',result.log||result.error||result.summary||'No logs yet.'));
        })),button('Git changes',()=>openSourceControl(id))));
    const processControls=[build,tests,...[...host.querySelectorAll('button')].filter(el=>['Preview','Restart preview','Stop preview'].includes(el.textContent))];
    const permissions=()=>{
      submitMessage.textContent=intent==='ask'?'Ask':intent==='agent'?'Plan changes':'Propose changes';
      for(const control of processControls){control.disabled=intent!=='agent';control.title=intent!=='agent'?'Choose Agent mode to run processes':'';}
    };
    modePicker.onchange=()=>{intent=modePicker.value;approved.checked=false;permissions();};
    permissions();monitor();ready();
    reload().catch(error=>{connection.textContent='Unavailable';activity.textContent=error.message;});
    if(mode!=='ai'){
      if(proposal?.changes.length)host.append(button('Review proposal',()=>switchMode('ai')));
      return;
    }
    if(proposal?.changes.length){
      const pending=proposal;
      area.surface.prepend(make('h3','Proposed changes from '+pending.model),make('p',pending.analysis),diffs(pending.changes),
        row(button('Apply approved changes',control=>handle(control,async()=>{
          if(dirty())throw Error('Save or discard unsaved edits before applying.');
          if(pending.changes.some(change=>!change.patch.startsWith('diff --git ')))throw Error('Cannot apply a diff too large to inspect. Request smaller edits.');
          const rerun=intent==='agent';
          const result=await tool('editor.apply_approved_patch',{proposal:pending.proposal});
          if(!here())return;
          issues=pending.changes.flatMap(change=>change.issues??[]);proposal=null;
          lastResult=result.report+'\nBuild and tests not run.';
          mode=entry?'preview':'code';await refresh(result.changed);status(lastResult);
          if(rerun&&here())setTimeout(()=>{
            if(here()&&intent==='agent')area.files.querySelector(lastBuildFailed?'[data-copilot-build]':'[data-copilot-tests]')?.click();
          },0);
        }),'primary'),button('Reject proposal',c=>handle(c,async()=>{
          await tool('editor.reject_patch',{proposal:pending.proposal});
          if(here()){proposal=null;lastResult='Rejected. No changes applied.';switchMode('code');}
        }))));
    }
  }
  function diffs(changes){
    const body=make('div',undefined,'application-diffs');
    for(const item of changes){
      const section=make('section');
      section.append(make('h4',item.path+(item.after===null?' · Deleted':item.before===null?' · Added':'')),renderDiff(item.patch,'inline'));
      body.append(section);
    }
    if(!changes.length)body.append(make('p','No differences.','config-description'));
    return body;
  }
  function dialog(title,content){
    const box=make('dialog',undefined,'git-dialog application-dialog');
    box.setAttribute('aria-label',title);
    box.append(make('h2',title),content,row(button('Close',()=>box.close())));
    document.body.append(box);
    box.onclose=()=>box.remove();
    box.showModal();
    return box;
  }
  function showComparison(title,changes){dialog(title,diffs(changes));}
  function newFile(){
    const name=input();name.placeholder='src/example.js';
    const panel=make('div');
    const box=dialog('New source file',panel);
    panel.append(field('Project-relative path',name),row(button('Create draft',control=>handle(control,()=>{
      const file=name.value.trim();
      if(!file||project.files.includes(file)||documents.has(file))throw Error('Choose a new file path.');
      documents.set(file,{saved:null,draft:''});openTabs.push(file);active=file;mode='code';
      box.close();toolbar();render();
    }),'primary')));
  }
  function saveAs(){
    const name=input(project.project.name+' copy');
    const panel=make('div');
    const box=dialog('Save As',panel);
    panel.append(field('New project name',name),make('p','Copies saved files into a new local project. Save unsaved buffers before copying.','config-description'),
      row(button('Create copy',control=>handle(control,async()=>{
        if(dirty())throw Error('Save your open edits before duplicating this project.');
        const result=await request(path('save-as'),'POST',{title:name.value});
        box.close();openProject('project',result.id);
      }),'primary')));
  }
  async function historyStep(action){
    if(dirty())throw Error('Save or close unsaved files before changing versions.');
    const result=await request(path(action),'POST',{});
    issues=[];
    await refresh(result.changed);status(action==='undo'?'Undid the last saved edit.':'Redid the saved edit.');
  }
  function openVersions(){
    const panel=make('div');
    const box=dialog('Application versions',panel);
    const note=make('p','Snapshots store supported text files. Git remains available for full repository history.','config-description');
    const error=make('p',undefined,'config-live');error.role='status';
    const preview=make('div');
    const name=input();name.placeholder='Before redesign';
    const snapshots=options([['','Select snapshot'],...project.snapshots.map(item=>[item.id,item.title+' · '+new Date(item.created).toLocaleString()])],snapshotChoice);
    snapshots.onchange=()=>{snapshotChoice=snapshots.value;preview.replaceChildren();};
    const versions=options([['','Select saved edit'],...project.history.map(item=>[String(item.id),item.title])],versionChoice);
    versions.onchange=()=>{versionChoice=versions.value;preview.replaceChildren();};
    const operate=async(control,operation)=>{
      control.disabled=true;error.textContent='';
      try{await operation();}
      catch(failure){error.textContent=failure.message;error.classList.add('error');}
      finally{control.disabled=false;}
    };
    panel.append(note,field('Snapshot name',name),row(button('Create Snapshot',control=>operate(control,async()=>{
      if(dirty())throw Error('Save your edits before creating a snapshot.');
      const result=await request(path('snapshot'),'POST',{title:name.value});
      Object.assign(project,result);
      snapshotChoice=result.id;
      const skipped=result.skipped;
      box.close();openVersions();
      status(skipped.length?'Snapshot created. Unreadable files skipped: '+skipped.join(', '):'Snapshot created.');
    }),'primary')),
    field('Snapshot',snapshots),row(button('Compare Snapshot',control=>operate(control,async()=>{
      if(!snapshotChoice)throw Error('Select a snapshot.');
      const id=snapshotChoice;
      const changes=await request(path('compare-snapshot')+'?'+new URLSearchParams({id}));
      const restore=button('Restore Snapshot',item=>operate(item,async()=>{
        if(dirty())throw Error('Save or close unsaved files first.');
        if(!window.confirm('Restore this snapshot? The displayed files will be overwritten or removed.'))return;
        const result=await request(path('restore-snapshot'),'POST',{id,confirm:true,changes:changes.map(({path,before,after})=>({path,before,after}))});
        box.close();await refresh(result.changed);status('Snapshot restored.');
      }),'primary');
      restore.disabled=!changes.length;
      preview.replaceChildren(diffs(changes),row(restore));
    }))),field('Saved edit',versions),row(button('Compare Versions',control=>operate(control,async()=>{
      if(!versionChoice)throw Error('Select a saved edit.');
      preview.replaceChildren(diffs(await request(path('compare-version')+'?'+new URLSearchParams({seq:versionChoice}))));
    }))),error,preview);
  }
  function diagnostics(){
    if(editorText){
      const activeIssues=issues.filter(issue=>issue.path===active);
      editorText.dataset.editorDiagnostics=JSON.stringify(activeIssues.filter(issue=>issue.line).map(issue=>[issue.line,issue.severity]));
      if(activeIssues.some(issue=>issue.severity==='error'))editorText.setAttribute('aria-invalid','true');
      else editorText.removeAttribute('aria-invalid');
      editorText.dispatchEvent(new Event('editor-diagnostics'));
    }
    if(runtime.length||issues.some(issue=>issue.severity==='error'))activatePanel('application-diagnostics');
    area.diagnostics.dataset.empty=String(!issues.length&&!runtime.length);
    area.diagnostics.replaceChildren(...issues.map(issue=>{
      const item=button(issue.path+(issue.line?':'+issue.line:'')+' · '+issue.message,control=>handle(control,async()=>{
        if(active!==issue.path||mode!=='code')await selectFile(issue.path,{selectMode:true});
        if(editorText&&issue.line){
          const start=editorText.value.split('\n').slice(0,issue.line-1).join('\n').length+(issue.line>1?1:0);
          editorText.focus();editorText.setSelectionRange(start,editorText.value.indexOf('\n',start)<0?editorText.value.length:editorText.value.indexOf('\n',start));
        }
      }),issue.severity==='error'?'subtle error':'subtle');
      return item;
    }),...runtime.map(message=>make('p',message,'error')));
    if(project){
      const id=project.project.id;
      const tools=row(button('Tests',()=>{location.hash='quality/'+id;}),button('Git changes',()=>openSourceControl(id)));
      if(project.project.run){
        const runId=project.project.run;
        const log=make('details');
        log.append(make('summary','Build log'));
        log.ontoggle=async()=>{
          if(!log.open||log.childElementCount>1)return;
          const output=make('pre','Loading build events…');
          log.append(output);
          try{
            const response=await fetch('/api/runs/'+encodeURIComponent(runId));
            if(!response.ok)throw Error('Build log unavailable.');
            const data=await response.json();
            output.textContent=data.events.map(event=>event.text).join('\n')||'No events recorded.';
          }catch(error){output.textContent=error.message;}
        };
        tools.append(log);
      }
      area.diagnostics.prepend(tools);
    }
    if(!issues.length&&!runtime.length)area.diagnostics.append(make('p','Validation and preview errors appear here.','config-description'));
  }
  addEventListener('message',event=>{
    if(event.source!==previewFrame?.contentWindow||event.origin!=='null'||event.data?.studioEditorPreview!==true)return;
    const {message,component}=event.data;
    if(typeof component==='string'&&/^body(?:\.\d+)*$/.test(component)&&mode==='visual'){
      [...area.surface.querySelectorAll('[data-component]')].find(item=>item.dataset.component===component)?.click();
    }
    if(typeof message==='string'&&runtime.length<30){
      runtime.push(message.slice(0,500));diagnostics();
      dispatchEvent(new CustomEvent('studio:diagnostic',{detail:{source:'preview',project:project?.project.id,message,
        file:event.data.file,line:event.data.line,stack:event.data.stack}}));
    }
  });
  addEventListener('beforeunload',event=>{
    if(dirty()){event.preventDefault();event.returnValue='';}
  });
  function captureProfile(){
    return project?{project:project.project.id,mode,active,tabs:[...openTabs]}:undefined;
  }
  async function restoreProfile(snapshot){
    if(!project||!snapshot||snapshot.project!==project.project.id)return;
    const valid=snapshot.tabs.filter(name=>project.files.includes(name));
    const unsaved=openTabs.filter(name=>documents.has(name)&&documents.get(name).draft!==documents.get(name).saved);
    openTabs=[...new Set([...valid,...unsaved])];
    if(Object.hasOwn(modes,snapshot.mode))mode=snapshot.mode;
    if(snapshot.active&&project.files.includes(snapshot.active))await selectFile(snapshot.active);
    else{
      if(active&&!openTabs.includes(active))openTabs.push(active);
      remember();toolbar();fileExplorer();render();diagnostics();
    }
  }
  function projectTrashed(id){
    if(project?.project.id!==id)return true;
    if(dirty()||busy){
      status('This project moved to Trash in another tab. Restore it before saving. Your open edits are still here.',true);
      return false;
    }
    conversation='main';intent='edit';lastResult='';testEvidence='';
    documents.clear();
    openTabs=[];
    project=null;
    return true;
  }
  return {open,pausePreview,captureProfile,restoreProfile,projectTrashed,blocksDeletion:id=>project?.project.id===id&&(busy||dirty())};
}
