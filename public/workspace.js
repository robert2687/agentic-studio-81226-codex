const preferenceKey='agentic-workspace-v1';
const DEFAULTS={resizable:true,floating:true,snap:true,remember:true,scale:100,density:'comfortable',preset:'standard'};
const PRESETS={
  standard:{sidebar:240,assistant:45,'source-control':'minimized',editor:'minimized',preview:'minimized',terminal:220},
  developer:{sidebar:220,assistant:31,'source-control':'minimized',editor:'docked',preview:'docked',terminal:240},
  focus:{sidebar:192,assistant:37,'source-control':'minimized',editor:'minimized',preview:'minimized',terminal:190},
  preview:{sidebar:200,assistant:27,'source-control':'minimized',editor:'minimized',preview:'docked',terminal:160},
  compact:{sidebar:168,assistant:29,'source-control':'minimized',editor:'minimized',preview:'minimized',terminal:140},
  custom:{sidebar:240,assistant:32,'source-control':'minimized',editor:'minimized',preview:'minimized',terminal:220}
};
const applicationPanels=new Set(['application-files','application-surface','application-inspector','application-diagnostics']);
const technicalPanels=new Set(['technical-navigation','technical-editor','technical-inspector']);
const definitions={
  navigation:{label:'Navigation',id:'app-sidebar',width:248,height:530,minWidth:56,minHeight:140},
  main:{label:'Execution pipeline',id:'execution-pipeline',width:750,height:445,minWidth:300,minHeight:110},
  assistant:{label:'AI Assistant',id:'workspace-assistant',width:460,height:410,minWidth:270,minHeight:155},
  editor:{label:'Generated source',id:'workspace-code',width:780,height:480,minWidth:300,minHeight:150},
  preview:{label:'Application preview',id:'workspace-preview',width:820,height:550,minWidth:300,minHeight:170},
  'source-control':{label:'Source Control',id:'workspace-source-control',width:920,height:640,minWidth:310,minHeight:170},
  terminal:{label:'Terminal / activity log',id:'workspace-terminal',width:640,height:300,minWidth:260,minHeight:120},
  explorer:{label:'Project Explorer',id:'workspace-explorer',width:700,height:510,minWidth:280,minHeight:150},
  'application-files':{label:'Application Files',id:'application-files-panel',width:320,height:500,minWidth:160,minHeight:140},
  'application-surface':{label:'Application Editor',id:'application-surface-panel',width:850,height:610,minWidth:280,minHeight:210},
  'application-inspector':{label:'Application Inspector',id:'application-inspector-panel',width:350,height:550,minWidth:200,minHeight:160},
  'application-diagnostics':{label:'Application Diagnostics',id:'application-diagnostics-panel',width:620,height:270,minWidth:250,minHeight:120},
  'technical-navigation':{label:'Technical Navigator',id:'technical-navigation-panel',width:320,height:560,minWidth:160,minHeight:140},
  'technical-editor':{label:'Technical Workspace',id:'technical-editor-panel',width:820,height:610,minWidth:280,minHeight:180},
  'technical-inspector':{label:'Technical Inspector',id:'technical-inspector-panel',width:440,height:560,minWidth:200,minHeight:160},
  settings:{label:'Settings',id:'workspace-settings',width:980,height:660,minWidth:300,minHeight:170}
};
const clamp=(value,min,max)=>Math.min(Math.max(value,Math.min(min,max)),max);
const number=(value,fallback)=>Number.isFinite(value)?value:fallback;
const modes=['docked','floating','maximized','minimized'];
const get=id=>document.getElementById(id);
function element(tag,className,text){
  const node=document.createElement(tag);
  if(className) node.className=className;
  if(text) node.textContent=text;
  return node;
}
function control(text,label,action){
  const item=element('button','workspace-control',text);
  item.type='button';
  item.title=label;
  item.setAttribute('aria-label',label);
  item.addEventListener('click',action);
  return item;
}

export function mountWorkspace({storage,onOpenSettings,onOpenProjects}){
  let saved;
  try {saved=JSON.parse(storage.read(preferenceKey)??'null');}
  catch {}
  function cleanPreferences(value){
    const preferences={};
    for(const key of ['resizable','floating','snap','remember']){
      if(typeof value?.[key]==='boolean')preferences[key]=value[key];
    }
    if([80,90,100,110,125].includes(value?.scale))preferences.scale=value.scale;
    if(['compact','comfortable','spacious'].includes(value?.density))preferences.density=value.density;
    if(Object.hasOwn(PRESETS,value?.preset))preferences.preset=value.preset;
    return preferences;
  }
  const prefs={...DEFAULTS,...cleanPreferences(saved?.prefs)};
  let geometry={};
  let sidebarWidth,assistantShare,top=10,view='studio';
  const dock=get('workspace-dock');
  const layer=get('workspace-windows');
  const grid=get('ide-grid');
  const technicalGrid=get('technical').querySelector('.technical-grid');
  const applicationGrid=get('application').querySelector('.application-grid');
  const panels={};

  function initial(preset){
    const layout=PRESETS[preset];
    sidebarWidth=layout.sidebar;
    assistantShare=layout.assistant;
    geometry=Object.fromEntries(Object.entries(definitions).map(([name,value],index)=>[name,{
      mode:layout[name] && typeof layout[name]==='string'?layout[name]:['application-inspector','application-diagnostics'].includes(name)?'minimized':'docked',
      previous:'docked',returnMode:'docked',collapsed:name==='navigation' && preset==='focus',
      width:value.width,height:value.height,x:100+index*24,y:70+index*24,
      dockWidth:null,dockHeight:name==='terminal'?layout.terminal:null
    }]));
    if(preset==='focus'){
      geometry.main.mode='minimized';
      geometry.terminal.mode='minimized';
    }
    if(preset==='preview'){
      geometry.main.mode='minimized';
      geometry.assistant.mode='minimized';
    }
  }
  initial(prefs.preset);
  function applyGeometry(snapshot){
    sidebarWidth=clamp(number(snapshot.sidebarWidth,sidebarWidth),160,400);
    assistantShare=clamp(number(snapshot.assistantShare,assistantShare),25,55);
    for(const [name,state] of Object.entries(geometry)){
      const sample=snapshot.geometry?.[name];
      if(!sample)continue;
      for(const key of ['width','height','x','y'])state[key]=number(sample[key],state[key]);
      for(const key of ['dockWidth','dockHeight'])state[key]=sample[key]===null?null:number(sample[key],state[key]);
      for(const key of ['mode','previous','returnMode'])if(modes.includes(sample[key]))state[key]=sample[key];
      state.collapsed=Boolean(sample.collapsed);
    }
  }
  if(prefs.remember&&saved?.geometry)applyGeometry(saved);
  else if(!saved&&storage.read('nav-collapsed')==='1')geometry.navigation.collapsed=true;
  const namedLayouts=new Map((Array.isArray(saved?.namedLayouts)?saved.namedLayouts:[]).slice(0,12)
    .filter(item=>typeof item?.name==='string'&&item.name.length>0&&item.name.length<=40&&item.geometry)
    .map(item=>[item.name,item]));

  function save() {
    return storage.write(preferenceKey,JSON.stringify({prefs,namedLayouts:[...namedLayouts.values()],
      ...(prefs.remember?{geometry,sidebarWidth,assistantShare}:{})}));
  }

  function frame(name) {
    const inset=8;
    const nav=geometry.navigation;
    const desktop=window.innerWidth>760;
    const left=name!=='navigation' && desktop && nav.mode==='docked'
      ? (nav.collapsed?56:clamp(sidebarWidth,160,window.innerWidth*.42))+inset : inset;
    return {left,top:inset,right:window.innerWidth-inset,bottom:window.innerHeight-84};
  }
  function fit(name,state) {
    const limits=frame(name), definition=definitions[name];
    const maxW=Math.max(60,limits.right-limits.left),maxH=Math.max(48,limits.bottom-limits.top);
    if(state.mode==='maximized') return {x:limits.left,y:limits.top,width:maxW,height:maxH};
    const width=clamp(state.width,definition.minWidth,maxW);
    const height=clamp(state.height,definition.minHeight,maxH);
    return {width,height,x:clamp(state.x,limits.left,limits.right-width),y:clamp(state.y,limits.top,limits.bottom-(state.collapsed?48:height))};
  }
  function raise(name) {
    const panel=panels[name];
    if(!panel.node.classList.contains('workspace-window')) return;
    if(top>10000){
      const windows=[...layer.children].sort((a,b)=>Number(a.style.zIndex)-Number(b.style.zIndex));
      windows.forEach((item,index)=>item.style.zIndex=String(index+10));
      top=windows.length+10;
    }
    panel.node.style.zIndex=String(++top);
  }
  function place(name) {
    const panel=panels[name], state=geometry[name];
    const floating=state.mode==='floating'||state.mode==='maximized';
    if(floating){
      if(panel.node.parentNode!==layer) move(layer,panel.node);
      const box=fit(name,state);
      for(const [key,value] of Object.entries(box)) panel.node.style.setProperty('--window-'+key,value+'px');
    }else if(panel.node.parentNode!==panel.anchor.parentNode){
      move(panel.anchor.parentNode,panel.node,panel.anchor.nextSibling);
    }
    const outsideEditor=applicationPanels.has(name)&&view!=='application'||technicalPanels.has(name)&&view!=='technical';
    panel.node.hidden=state.mode==='minimized'||outsideEditor;
    panel.tab.hidden=outsideEditor;
    panel.node.dataset.panelMode=state.mode;
    panel.node.classList.toggle('workspace-window',floating);
    panel.node.classList.toggle('workspace-maximized',state.mode==='maximized');
    panel.node.classList.toggle('workspace-collapsed',state.collapsed && state.mode!=='maximized');
    if(state.dockWidth) panel.node.style.setProperty('--dock-width',state.dockWidth+'px');
    else panel.node.style.removeProperty('--dock-width');
    if(state.dockHeight) panel.node.style.setProperty('--dock-height',state.dockHeight+'px');
    else panel.node.style.removeProperty('--dock-height');
    panel.collapse.textContent=state.collapsed?'+':'−';
    describe(panel.collapse,(state.collapsed?'Expand ':'Collapse ')+panel.label);
    panel.collapse.setAttribute('aria-expanded',String(!state.collapsed));
    panel.collapse.disabled=state.mode==='maximized';
    panel.float.textContent=floating?'⇤':'↗';
    describe(panel.float,(floating?'Dock ':'Float ')+panel.label);
    panel.float.hidden=!prefs.floating;
    panel.max.textContent=state.mode==='maximized'?'❐':'□';
    describe(panel.max,(state.mode==='maximized'?'Restore ':'Maximize ')+panel.label);
    panel.tab.setAttribute('aria-pressed',String(state.mode!=='minimized'));
    panel.tab.dataset.mode=state.mode;
    panel.tab.title=(state.mode==='minimized'?'Restore ':state.collapsed?'Expand ':'Toggle ')+panel.label;
    panel.tab.classList.toggle('workspace-pane-inactive',state.mode==='minimized');
    panel.handles.forEach(handle=>{
      const enabled=prefs.resizable && !state.collapsed && state.mode!=='maximized';
      handle.hidden=!enabled || (name==='navigation' && !floating && handle.dataset.edge!=='east');
      const vertical=handle.dataset.edge==='south';
      const size=floating?fit(name,state):null;
      const value=vertical?(size?.height??state.dockHeight):(size?.width??(name==='navigation'?sidebarWidth:state.dockWidth));
      handle.setAttribute('aria-valuetext',value?Math.round(value)+' pixels':'Automatic size');
    });
  }
  function move(parent,node,before=null){
    if(parent.moveBefore) parent.moveBefore(node,before);
    else parent.insertBefore(node,before);
  }
  function describe(item,label){
    item.title=label;
    item.setAttribute('aria-label',label);
  }
  function paint() {
    document.body.dataset.studioView=view;
    document.body.dataset.workspaceDensity=prefs.density;
    document.body.dataset.workspacePreset=prefs.preset;
    document.body.classList.toggle('workspace-resizable',prefs.resizable);
    document.body.classList.toggle('workspace-nav-detached',geometry.navigation.mode!=='docked');
    document.body.classList.toggle('nav-collapsed',geometry.navigation.collapsed&&geometry.navigation.mode==='docked');
    document.body.style.setProperty('--workspace-sidebar',clamp(sidebarWidth,160,window.innerWidth*.42)+'px');
    document.body.style.setProperty('--workspace-scale',String(prefs.scale/100));
    grid.style.setProperty('--workspace-assistant',assistantShare+'%');
    for(const name of ['technical-navigation','technical-inspector']){
      const state=geometry[name];
      if(state.mode==='docked'&&state.dockWidth)technicalGrid.style.setProperty('--'+name+'-width',state.dockWidth+'px');
      else technicalGrid.style.removeProperty('--'+name+'-width');
    }
    for(const name of ['application-files','application-inspector']){
      const state=geometry[name];
      if(state.mode==='docked'&&state.dockWidth)applicationGrid.style.setProperty('--'+name+'-width',state.dockWidth+'px');
      else applicationGrid.style.removeProperty('--'+name+'-width');
    }
    divider.setAttribute('aria-valuenow',String(Math.round(assistantShare)));
    const toggle=get('sidebar-toggle');
    const expanded=!geometry.navigation.collapsed;
    describe(toggle,expanded?'Collapse sidebar':'Expand sidebar');
    toggle.setAttribute('aria-expanded',String(expanded));
    const toggleIcon=get('sidebar-toggle-icon');
    toggleIcon.classList.toggle('workspace-sidebar-icon-collapsed',!expanded);
    for(const nav of document.querySelectorAll('.nav')){
      if(!expanded) nav.title=nav.getAttribute('aria-label')??nav.textContent.trim();
      else nav.removeAttribute('title');
    }
    preset.value=prefs.preset;
    for(const name of Object.keys(panels)) place(name);
  }
  function update(){paint();save();}
  function toggleCollapse(name) {
    geometry[name].collapsed=!geometry[name].collapsed;
    update();
    (name==='navigation'?get('sidebar-toggle'):panels[name].collapse).focus({preventScroll:true});
  }
  function minimize(name) {
    const state=geometry[name];
    state.previous=state.mode;
    state.mode='minimized';
    update();
    panels[name].tab.focus({preventScroll:true});
  }
  function activate(name,{focus=true}={}) {
    const state=geometry[name], panel=panels[name];
    if(state.mode==='minimized') state.mode=state.previous==='minimized'?'docked':state.previous;
    if(!prefs.floating && state.mode==='floating') state.mode='docked';
    state.collapsed=false;
    if(state.mode==='docked' && name==='settings' && view!=='settings') onOpenSettings();
    if(state.mode==='docked' && name==='explorer' && view!=='history')onOpenProjects();
    if(state.mode==='docked' && !applicationPanels.has(name) && !technicalPanels.has(name) && !['navigation','settings','explorer'].includes(name) && !['studio','session'].includes(view)) panel.onNavigate?.();
    update();
    raise(name);
    document.dispatchEvent(new CustomEvent('workspace:activated',{detail:name}));
    if(focus){
      panel.heading.focus({preventScroll:true});
      if(state.mode==='docked') panel.heading.scrollIntoView({block:'nearest'});
    }
  }
  function maximize(name) {
    const state=geometry[name];
    if(state.mode==='maximized') state.mode=state.returnMode==='floating'&&prefs.floating?'floating':'docked';
    else {state.returnMode=state.mode;state.mode='maximized';}
    update();raise(name);
  }
  function toggleFloat(name) {
    if(!prefs.floating) return;
    const state=geometry[name], panel=panels[name];
    if(state.mode==='floating'||state.mode==='maximized'){
      state.mode='docked';
      if(name==='settings'&&view!=='settings') onOpenSettings();
      if(name==='explorer'&&view!=='history') onOpenProjects();
    }else{
      const rect=panel.node.getBoundingClientRect();
      state.x=rect.left;state.y=Math.max(12,rect.top);
      state.mode='floating';state.collapsed=false;
    }
    update();raise(name);
  }
  function applySnap(name,state){
    if(!prefs.snap) return;
    const limits=frame(name),box=fit(name,state),height=state.collapsed?48:box.height;
    state.x=Math.abs(box.x-limits.left)<24?limits.left:Math.abs(box.x+box.width-limits.right)<24?limits.right-box.width:box.x;
    state.y=Math.abs(box.y-limits.top)<24?limits.top:Math.abs(box.y+height-limits.bottom)<24?limits.bottom-height:box.y;
  }
  function interacting(handle,event,move,finish) {
    if(event.button!==0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add('workspace-dragging');
    const pointerId=event.pointerId;
    const progress=next=>{if(next.pointerId===pointerId) move(next.clientX-event.clientX,next.clientY-event.clientY);};
    const end=next=>{
      if(next.pointerId!==pointerId) return;
      handle.removeEventListener('pointermove',progress);
      handle.removeEventListener('pointerup',end);
      handle.removeEventListener('pointercancel',end);
      handle.removeEventListener('lostpointercapture',end);
      document.body.classList.remove('workspace-dragging');
      finish();
    };
    handle.addEventListener('pointermove',progress);
    handle.addEventListener('pointerup',end);
    handle.addEventListener('pointercancel',end);
    handle.addEventListener('lostpointercapture',end);
  }
  function resizeOrigin(name) {
    const state=geometry[name],rect=panels[name].node.getBoundingClientRect();
    return {width:rect.width,height:rect.height,max:panels[name].anchor.parentElement.clientWidth,sidebar:sidebarWidth,assistant:assistantShare,state};
  }
  function resize(name,edge,origin,dx,dy) {
    const {state,width,height,max}=origin;
    if(state.mode==='floating'){
      const limits=frame(name),definition=definitions[name];
      if(edge!=='south') state.width=clamp(width+dx,definition.minWidth,limits.right-state.x);
      if(edge!=='east') state.height=clamp(height+dy,definition.minHeight,limits.bottom-state.y);
    }else if(name==='navigation'){
      sidebarWidth=clamp(origin.sidebar+dx,160,Math.min(400,window.innerWidth*.42));
    }else{
      const definition=definitions[name],scale=prefs.scale/100;
      if(edge!=='south') state.dockWidth=clamp((width+dx)/scale,definition.minWidth,max);
      if(edge!=='east') state.dockHeight=clamp((height+dy)/scale,definition.minHeight,Math.min(950,window.innerHeight*1.1)/scale);
    }
    paint();
  }
  function handleFor(name,edge) {
    const item=element('div','workspace-resize workspace-resize-'+edge);
    item.dataset.edge=edge;
    item.setAttribute('role','separator');
    item.setAttribute('tabindex','0');
    item.setAttribute('aria-orientation',edge==='south'?'horizontal':'vertical');
    item.setAttribute('aria-controls',definitions[name].id);
    describe(item,'Resize '+definitions[name].label+(edge==='east'?' width':edge==='south'?' height':' window'));
    item.addEventListener('pointerdown',event=>{
      if(!prefs.resizable) return;
      raise(name);
      const origin=resizeOrigin(name);
      interacting(item,event,(dx,dy)=>resize(name,edge,origin,dx,dy),save);
    });
    item.addEventListener('keydown',event=>{
      const dx={ArrowLeft:-16,ArrowRight:16}[event.key]??0;
      const dy={ArrowUp:-16,ArrowDown:16}[event.key]??0;
      if(!prefs.resizable || !dx&&!dy || edge==='east'&&!dx || edge==='south'&&!dy) return;
      event.preventDefault();
      resize(name,edge,resizeOrigin(name),dx,dy);
      save();
    });
    return item;
  }
  function createPanel(name,definition) {
    const node=get(definition.id);
    const anchor=document.createComment(name+' panel position');
    node.before(anchor);
    const heading=name==='navigation'?element('div','workspace-navigation-heading','Navigation'):node.querySelector('.panel-heading');
    if(name==='navigation') get('sidebar-toggle').after(heading);
    heading.setAttribute('tabindex','-1');
    heading.classList.add('workspace-panel-heading');
    node.classList.add('managed-panel');
    if(name==='navigation'){
      const inner=element('div','workspace-navigation-content');
      inner.append(...Array.from(node.children).filter(child=>child!==heading && child.id!=='sidebar-toggle' && !child.classList.contains('brand')));
      node.append(inner);
    }
    const toolbar=element('div','workspace-controls');
    const collapse=control('−','Collapse '+definition.label,()=>toggleCollapse(name));
    const max=control('□','Maximize '+definition.label,()=>maximize(name));
    const float=control('↗','Float '+definition.label,()=>toggleFloat(name));
    const close=control('×','Close '+definition.label,()=>{
      // Closing returns the panel to its dock on reopen. Minimizing remembers its window.
      const state=geometry[name];
      state.mode='docked';
      state.collapsed=false;
      minimize(name);
      if(!tab.getClientRects().length)get('panel-toggle').focus({preventScroll:true});
    });
    close.classList.add('panel-close');
    toolbar.append(collapse,max,float,close);
    heading.append(toolbar);
    const handles=['east','south','corner'].map(edge=>handleFor(name,edge));
    node.append(...handles);
    const tab=control(definition.label,'Toggle '+definition.label,()=>{
      const state=geometry[name];
      if(state.mode!=='minimized'&&!state.collapsed&&node.getClientRects().length) minimize(name);
      else activate(name);
    });
    tab.classList.add('workspace-tab');
    dock.append(tab);
    panels[name]={node,heading,anchor,collapse,max,float,handles,tab,label:definition.label};
    node.addEventListener('pointerdown',()=>raise(name),true);
    node.addEventListener('focusin',()=>raise(name));
    heading.addEventListener('dblclick',event=>{if(!event.target.closest('button')) maximize(name);});
    heading.addEventListener('pointerdown',event=>{
      if(!prefs.floating||geometry[name].mode!=='floating'||event.target.closest('button,a,input,select,textarea')) return;
      const state=geometry[name], start=fit(name,state);
      interacting(heading,event,(dx,dy)=>{
        state.x=start.x+dx;state.y=start.y+dy;
        const bounds=fit(name,state);
        state.x=bounds.x;state.y=bounds.y;
        place(name);
      },()=>{applySnap(name,state);update();});
    });
    heading.addEventListener('keydown',event=>{
      if(event.target!==heading || geometry[name].mode!=='floating') return;
      const delta={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}[event.key];
      if(!delta) return;
      event.preventDefault();
      const state=geometry[name],box=fit(name,state);
      state.x=box.x+delta[0];state.y=box.y+delta[1];
      const next=fit(name,state);state.x=next.x;state.y=next.y;update();
    });
  }
  const presets=element('label','workspace-preset','Layout ');
  const preset=element('select');
  for(const [id,title] of [['standard','Standard'],['developer','Developer'],['focus','AI Focus'],['preview','Preview Focus'],['compact','Compact'],['custom','Custom']]){
    const option=element('option',undefined,title);option.value=id;preset.append(option);
  }
  presets.append(preset);
  dock.append(presets);
  for(const [name,definition] of Object.entries(definitions)) createPanel(name,definition);
  const divider=get('workspace-divider');
  divider.classList.add('workspace-divider');
  divider.tabIndex=0;
  divider.setAttribute('role','separator');
  divider.setAttribute('aria-orientation','vertical');
  divider.setAttribute('aria-controls','workspace-assistant execution-pipeline');
  divider.setAttribute('aria-valuemin','25');
  divider.setAttribute('aria-valuemax','55');
  describe(divider,'Resize main workspace and assistant columns');
  function share(value){assistantShare=clamp(value,25,55);paint();}
  divider.addEventListener('pointerdown',event=>{
    if(!prefs.resizable) return;
    const start=assistantShare,width=grid.getBoundingClientRect().width;
    interacting(divider,event,dx=>share(start-dx/width*100),save);
  });
  divider.addEventListener('keydown',event=>{
    if(!prefs.resizable||!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();share(assistantShare+(event.key==='ArrowLeft'?3:-3));save();
  });
  preset.addEventListener('change',()=>{prefs.preset=preset.value;if(prefs.preset!=='custom')initial(prefs.preset);if(prefs.preset==='compact')prefs.density='compact';update();
    for(const name of ['editor','preview']) if(geometry[name].mode!=='minimized') document.dispatchEvent(new CustomEvent('workspace:activated',{detail:name}));
  });
  get('sidebar-toggle').addEventListener('click',()=>toggleCollapse('navigation'));
  window.addEventListener('resize',paint);
  paint();

  return {
    activate,
    isOpen:name=>geometry[name].mode!=='minimized',
    preferences:()=>({...prefs}),
    change(value){
      const updatePrefs=cleanPreferences(value);
      if(updatePrefs.preset && updatePrefs.preset!=='custom' && prefs.preset!==updatePrefs.preset) initial(updatePrefs.preset);
      Object.assign(prefs,updatePrefs);
      if(!prefs.floating) for(const state of Object.values(geometry)){
        if(state.mode==='floating') state.mode='docked';
        if(state.previous==='floating') state.previous='docked';
        if(state.returnMode==='floating') state.returnMode='docked';
      }
      paint();return save();
    },
    captureProfile:()=>({geometry:structuredClone(geometry),sidebarWidth,assistantShare,density:prefs.density,scale:prefs.scale}),
    restoreProfile(layout){
      initial('custom');applyGeometry(layout);
      Object.assign(prefs,cleanPreferences({preset:'custom',density:layout.density,scale:layout.scale}));
      if(!prefs.floating)for(const state of Object.values(geometry)){
        for(const key of ['mode','previous','returnMode'])if(state[key]==='floating')state[key]='docked';
      }
      paint();return save();
    },
    layouts:()=>[...namedLayouts.keys()],
    saveLayout(value){
      const name=value.trim();
      if(!name||name.length>40||/[\x00-\x1f\x7f]/.test(name))throw Error('Use a layout name between 1 and 40 characters.');
      if(!namedLayouts.has(name)&&namedLayouts.size>=12)throw Error('Save up to 12 layouts.');
      namedLayouts.set(name,{name,geometry:structuredClone(geometry),sidebarWidth,assistantShare,density:prefs.density,scale:prefs.scale});
      return save();
    },
    loadLayout(name){
      const snapshot=namedLayouts.get(name);
      if(!snapshot)throw Error('Choose a saved layout.');
      initial('custom');applyGeometry(snapshot);
      Object.assign(prefs,cleanPreferences({preset:'custom',density:snapshot.density,scale:snapshot.scale}));
      if(!prefs.floating)for(const state of Object.values(geometry)){
        for(const key of ['mode','previous','returnMode'])if(state[key]==='floating')state[key]='docked';
      }
      paint();return save();
    },
    reset(){
      prefs.preset=DEFAULTS.preset;
      initial(prefs.preset);
      paint();return save();
    },
    setView(name){view=name;paint();},
    onNavigateHome(handler){for(const [name,panel] of Object.entries(panels)) if(!['navigation','settings'].includes(name)) panel.onNavigate=handler;}
  };
}
