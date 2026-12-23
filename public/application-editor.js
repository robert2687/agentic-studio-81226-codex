import { element as make,actionButton as button,downloadText } from '/src/components/ui/elements.js';
import { enhanceEditor } from './appearance.js';
import { renderDiff } from './github.js';

const modes={code:'Code',visual:'Visual',preview:'Preview',ai:'AI Assistant'};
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
async function request(path,method='GET',body){
  const response=await fetch('/api/editor/'+path,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  if(!response.ok)throw Object.assign(Error(data.error??'Application editor request failed.'),{status:response.status});
  return data;
}

export function mountApplicationEditor({storage,openProject,openSourceControl,openSettings,openPullRequests,openImport,modelChoices}){
  const area=Object.fromEntries(['title','meta','toolbar','status','files','surface','inspector','inspector-title','diagnostics'].map(key=>[key,document.getElementById('application-'+key)]));
  const documents=new Map();
  let active='',openTabs=[],project,mode='code',selection='',viewport='desktop',entry='',sequence=0;
  let editorText,previewFrame,refreshToken=0,visualRequest=0,busy=false;
  let issues=[],runtime=[],filter='';
  const assistantHistory=[];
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
    if(project)storage.write('agentic-editor-'+project.project.id,JSON.stringify({active,openTabs,mode,selection,viewport,entry,assistantOpen}));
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
    assistantHistory.length=0;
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
      assistantOpen=previous.mode==='ai'||previous.assistantOpen===true;
      mode=Object.hasOwn(modes,previous.mode)&&previous.mode!=='ai'?previous.mode:'code';
      viewport=['desktop','tablet','mobile'].includes(previous.viewport)?previous.viewport:'desktop';
      entry=info.files.includes(previous.entry)?previous.entry:info.entry;
      active=info.files.includes(file)?file:info.files.includes(previous.active)?previous.active:entry||info.files[0]||'';
      if(file&&active===file)mode='code';
      openTabs=Array.isArray(previous.openTabs)?previous.openTabs.filter(name=>info.files.includes(name)).slice(0,20):[];
      selection=typeof previous.selection==='string'?previous.selection:'';
      issues=[];runtime=[];filter='';aiPaths=new Set();proposal=null;aiInstruction='';versionChoice='';snapshotChoice='';
      area.title.textContent=info.project.name;
      area.meta.textContent=info.project.remote?.fullName??'Local working copy';
      status();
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
    active=name;
    if(!openTabs.includes(name))openTabs.push(name);
    if(selectMode)mode='code';
    remember();toolbar();fileExplorer();render();diagnostics();
  }
  async function refresh(changed=[]){
    project=await request(path());
    builtPreviews.delete(project.project.id);
    for(const name of changed)documents.delete(name);
    openTabs=openTabs.filter(name=>project.files.includes(name));
    if(!project.files.includes(active))active=project.entry||project.files[0]||'';
    if(!project.files.includes(entry))entry=project.entry;
    if(active)await loadFile(active);
    if(active&&!openTabs.includes(active))openTabs.push(active);
    refreshToken++;
    remember();toolbar();fileExplorer();render();diagnostics();
  }
  function switchMode(next){
    mode=next;
    remember();toolbar();render();
  }
  function toolbar(){
    const nav=make('nav',undefined,'application-modes');
    nav.setAttribute('aria-label','Editor modes');
    for(const [key,name] of Object.entries(modes)){
      if(key==='ai')continue;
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
    actions.append(button('Save As',saveAs),
      ...(current()?[button('Download current file',()=>downloadText(active,current().draft))]:[]),
      button('Deploy',()=>{location.hash='workflows/deployment';}),
      button('Versions',openVersions),button('Import Project',openImport),button('Source Control',()=>openSourceControl(project.project.id)),
      button('Testing & Debugging',()=>{location.hash='quality/'+project.project.id;}),
      button('Technical Studio',()=>{location.hash='technical/'+project.project.id;}),
      ...(project.project.remote?[button('Pull Requests',()=>openPullRequests(project.project.id))]:[]));
    area.toolbar.replaceChildren(nav,row(save,undo,redo,more));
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
      if(!files.length)list.append(make('p','No editable files match.','config-description'));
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
    const assistant=make('details',undefined,'assistant-context');
    assistant.open=assistantOpen||mode==='ai';
    assistant.ontoggle=()=>{if(assistant.isConnected){assistantOpen=assistant.open;remember();}};
    assistant.append(make('summary','AI Assistant'));
    area.files.prepend(assistant);
    const fillAssistant=()=>{
      if(assistant.open&&!assistant.querySelector('textarea'))renderAI(assistant);
    };
    assistant.addEventListener('toggle',fillAssistant);
    fillAssistant();
    if(mode==='preview'){renderPreview();return;}
    if(mode==='ai'){
      area.inspector.append(make('p','Review the changes before applying them.'));
      return;
    }
    if(mode==='visual'){renderVisual();return;}
    renderCode();
    const find=make('details',undefined,'editor-search');
    find.append(make('summary','Find & replace'),...area.inspector.childNodes);
    area.inspector.replaceChildren(find,make('div',undefined,'side-preview'));
    updateSidePreview();
  }
  function renderCode(){
    area.surface.replaceChildren(tabs());
    const doc=current();
    if(!doc){area.surface.append(make('p','Select a file from the explorer.','config-description'));return;}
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
  function frameFor(html,visual=false){
    const frame=make('iframe');
    frame.title=visual?'Select a visible component':'Isolated application preview';
    frame.setAttribute('sandbox','allow-scripts');
    frame.referrerPolicy='no-referrer';
    frame.src='/api/editor/'+path('preview')+'?'+new URLSearchParams({entry:html,revision:String(refreshToken),...(visual?{visual:'1'}:{})});
    frame.dataset.viewport=visual?'desktop':viewport;
    previewFrame=frame;
    return frame;
  }
  const builtPreviews=new Map();
  function renderPreview(target=area.surface){
    const html=project.files.filter(name=>/\.html$/i.test(name));
    if(!html.length){target.replaceChildren(make('p','This project has no HTML entry. Open its source in Code Editor.','config-description'));return;}
    const picker=options(html.map(name=>[name,name]),entry||html[0]);
    picker.onchange=()=>{entry=picker.value;remember();renderPreview(target);};
    const display=options([['desktop','Desktop'],['tablet','Tablet'],['mobile','Mobile']],viewport);
    const frame=frameFor(picker.value);
    const id=project.project.id;
    const built=builtPreviews.get(id);
    if(built)frame.src=built;
    display.onchange=()=>{viewport=display.value;frame.dataset.viewport=viewport;remember();};
    const stage=make('div',undefined,'application-preview');
    stage.append(frame);
    target.replaceChildren(row(field('HTML entry',picker),field('Viewport',display),
      button('Refresh',()=>{refreshToken++;renderPreview(target);}),
      ...(project.files.includes('package-lock.json')?[button('Build Vite Preview',async control=>{
        if(!window.confirm('Install locked npm packages and build the saved project in Docker? The build runs offline without host credentials.'))return;
        control.disabled=true;status('Building an isolated Vite preview…');
        try{
          const response=await fetch('/api/editor/projects/'+id+'/vite-build',{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true})});
          const result=await response.json();
          if(!response.ok)throw Error(result.error);
          builtPreviews.set(id,result.url);
          if(project?.project.id===id&&stage.isConnected){renderPreview(target);status('Isolated Vite preview built.');}
        }catch(error){if(project?.project.id===id)status(error.message,true);}
        finally{control.disabled=false;}
      },'primary')]:[]),
      ...(built?[button('Source Preview',()=>{builtPreviews.delete(id);renderPreview(target);})]:[]),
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
    const intro=make('p','Select up to eight files and ask for a targeted edit. Review the proposed changes before applying them.','config-description');
    const models=modelChoices();
    const model=options([['','Choose configured model'],...models],aiModel);
    model.onchange=()=>{aiModel=model.value;};
    const instruction=make('textarea');instruction.value=aiInstruction;instruction.rows=5;
    instruction.oninput=()=>{aiInstruction=instruction.value;};
    if(assistantHistory.length){
      const recent=make('details');
      recent.append(make('summary','Recent requests'));
      for(const item of assistantHistory){
        recent.append(button(item,()=>{aiInstruction=instruction.value=item;instruction.focus();}));
      }
      host.append(recent);
    }
    const approved=input('','checkbox');
    const files=make('div',undefined,'application-file-list');
    for(const name of project.files){
      const check=input('','checkbox');check.checked=aiPaths.has(name);
      check.onchange=()=>{if(check.checked)aiPaths.add(name);else aiPaths.delete(name);};
      files.append(field(name,check));
    }
    if(!aiPaths.size&&active){aiPaths.add(active);const first=[...files.querySelectorAll('label')].find(label=>label.textContent===active);if(first)first.querySelector('input').checked=true;}
    host.append(intro,field('Configured model',model),field('Edit request',instruction),make('h3','Files to share'),files,
      field('Allow sending these saved files to the selected model',approved),row(button('Propose changes',control=>handle(control,async()=>{
        if(!approved.checked)throw Error('Confirm sharing the selected files.');
        if([...aiPaths].some(name=>documents.get(name)?.saved!==documents.get(name)?.draft))throw Error('Save selected files before sharing them with the model.');
        status('Waiting for the configured model…');
        const prompt=instruction.value;
        proposal=await request(path('propose'),'POST',{model:model.value,instruction:prompt,paths:[...aiPaths],confirm:true});
        assistantHistory.unshift(prompt);
        if(assistantHistory.length>8)assistantHistory.pop();
        status(proposal.changes.length?'Review the proposed file changes.':'The model returned no changes.');
        switchMode('ai');
      }),'primary')));
    if(mode!=='ai'){
      if(proposal?.changes.length)host.append(button('Review proposal',()=>switchMode('ai')));
      return;
    }
    area.surface.replaceChildren(make('h3','AI review'));
    if(proposal?.changes.length){
      area.surface.append(make('h3','Proposed changes from '+proposal.model),diffs(proposal.changes),
        row(button('Apply approved changes',control=>handle(control,async()=>{
          if(proposal.changes.some(change=>documents.get(change.path)?.saved!==documents.get(change.path)?.draft))throw Error('Save or discard local edits to these files before applying the proposal.');
          const result=await request(path('apply-proposal'),'POST',{proposal:proposal.proposal,confirm:true});
          issues=proposal.changes.flatMap(change=>change.issues??[]);proposal=null;
          mode='code';await refresh(result.changed);status('Applied and validated '+result.changed.length+' file changes.');
        }),'primary'),button('Reject proposal',()=>{proposal=null;switchMode('code');status('Proposal rejected.');})));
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
    assistantHistory.length=0;
    documents.clear();
    openTabs=[];
    project=null;
    return true;
  }
  return {open,pausePreview,captureProfile,restoreProfile,projectTrashed};
}
