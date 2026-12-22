import { storage } from '../../app/AppProviders.js';
import { searchWorkspace } from '../../services/api/search.js';
import { button, element, glyph } from '../ui/elements.js';
import { categories,createCommandRegistry,rankCommands } from './commands.js';

const recentKey='studio-command-history';
const kind={Project:'Project',File:'File',Repository:'Repository',Agent:'Agent',Model:'Model',Profile:'Profile'};
const aliases={Project:'Projects',File:'Files',Repository:'Repositories',Agent:'Agents',Model:'Models',Settings:'Settings',Profile:'Profiles',Command:'Commands'};

export function mountCommandPalette({run,profiles,icons}){
  const registry=createCommandRegistry(run);
  const dialog=element('dialog',undefined,'studio-palette');
  dialog.setAttribute('aria-label','Command palette');
  const search=element('input',undefined,'studio-search-input');
  search.type='search';search.placeholder='Search the workspace';
  search.setAttribute('aria-label','Search Studio');search.autocomplete='off';
  search.setAttribute('role','combobox');search.setAttribute('aria-autocomplete','list');search.setAttribute('aria-expanded','true');
  search.setAttribute('aria-controls','studio-command-results');
  const filters=element('div',undefined,'studio-command-filters');filters.setAttribute('aria-label','Search categories');
  const results=element('div',undefined,'studio-search-results');results.role='listbox';results.id='studio-command-results';
  const status=element('p',undefined,'studio-muted');status.setAttribute('role','status');
  const close=button('Close',()=>dialog.close());
  const header=element('div',undefined,'studio-palette-header');header.append(search,close);
  dialog.append(header,filters,results,status);
  document.body.append(dialog);
  let entries=[],active=0,controller,timer,remote=[],category='All',commandsOnly=false,authorized=false,profileEntries=[],generation=0;
  let recent=[];
  try{const value=JSON.parse(storage.read(recentKey)??'[]');if(Array.isArray(value))recent=value.filter(id=>typeof id==='string').slice(0,8);}catch{}
  function renderFilters(){
    filters.replaceChildren(...Object.keys(categories).map(item=>{
      const control=button(aliases[item]??item,()=>{
        if(commandsOnly&&item!=='Command')commandsOnly=false;
        category=item;query();
      });
      control.setAttribute('aria-pressed',String(item===category));
      return control;
    }));
  }
  function markActive(){
    Array.from(results.children).forEach((item,index)=>item.setAttribute('aria-selected',String(index===active)));
    if(entries.length)search.setAttribute('aria-activedescendant','studio-command-result-'+active);
    else search.removeAttribute('aria-activedescendant');
  }
  function render(){
    const query=search.value.trim();
    const available=registry.list(authorized);
    const accepted=item=>commandsOnly||category==='Command'?Boolean(item.permission):
      category==='All'||item.category===category;
    const items=[...available,...remote].filter(accepted);
    if(!query){
      const ids=new Map(recent.map((id,index)=>[id,index]));
      items.sort((a,b)=>(ids.get(a.id)??100)-(ids.get(b.id)??100));
    }
    entries=rankCommands(items,query).slice(0,22);
    active=Math.min(active,Math.max(0,entries.length-1));
    results.replaceChildren(...entries.map((item,index)=>{
      const option=button('',()=>pick(item),'studio-search-result');
      option.id='studio-command-result-'+index;option.role='option';option.tabIndex=-1;
      const label=element('span',undefined,'studio-search-result-label');
      label.append(element('strong',item.title),element('small',item.description));
      option.append(glyph(item.icon??categories[item.category]),label,element('small',item.shortcut??item.category));
      return option;
    }));
    markActive();icons(results);
  }
  function pick(item){
    if(item.permission){
      recent=[item.id,...recent.filter(id=>id!==item.id)].slice(0,8);
      storage.write(recentKey,JSON.stringify(recent));
    }
    dialog.close();
    if(item.execute)item.execute();
    else run(item.route);
  }
  function query(){
    clearTimeout(timer);controller?.abort();remote=[];active=0;
    renderFilters();render();
    const value=search.value.trim();
    const searchRemote=authorized&&!commandsOnly&&['All','Project','File','Repository','Agent','Model'].includes(category)&&value.length>=2;
    if(!searchRemote){
      status.textContent=value?entries.length?'':'No results.':recent.length?'Recent commands and suggested actions':'Suggested actions';
      return;
    }
    status.textContent='Searching workspace…';
    const request=new AbortController();controller=request;
    timer=setTimeout(async()=>{
      try{
        const data=await searchWorkspace(value,category,request.signal);
        if(request.signal.aborted)return;
        remote=data.results.map(item=>({title:item.label,route:item.route,category:kind[item.kind]??item.kind,
          description:aliases[item.kind]??item.kind,keywords:value,icon:categories[item.kind]}));
        render();status.textContent=entries.length?'':'No results.';
      }catch(error){if(!request.signal.aborted)status.textContent=error.status===401?'Open Settings to unlock workspace search.':error.message;}
    },190);
  }
  search.oninput=query;
  search.onkeydown=event=>{
    if(event.key==='Enter'&&entries[active]){event.preventDefault();pick(entries[active]);}
    if(!['ArrowDown','ArrowUp'].includes(event.key)||!entries.length)return;
    event.preventDefault();
    active=(active+entries.length+(event.key==='ArrowDown'?1:-1))%entries.length;
    markActive();results.children[active]?.scrollIntoView({block:'nearest'});
  };
  dialog.addEventListener('close',()=>{generation++;clearTimeout(timer);controller?.abort();});
  return {open(only=false){
    const token=++generation;
    commandsOnly=only;category=only?'Command':'All';authorized=false;
    for(const dispose of profileEntries)dispose();
    profileEntries=[];
    if(!dialog.open)dialog.showModal();
    search.value='';query();search.focus();
    profiles.refresh().then(data=>{
      if(token!==generation||!dialog.open)return;
      authorized=true;
      profileEntries=data.profiles.map(profile=>registry.register({id:'profile:'+profile.id,title:'Switch to '+profile.name,
        description:profile.description,category:'Profile',icon:'layers',keywords:'workspace layout profile',
        shortcut:profile.id==='standard'?'⌘/Ctrl ⇧ 1':undefined,permission:'session',route:'profile/'+profile.id}));
      query();
    }).catch(()=>{if(token===generation&&dialog.open)status.textContent='Unlock Settings to search workspace resources.';});
  }};
}
