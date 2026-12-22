import { storage,withLocalSession } from '../../app/AppProviders.js';
import { button,element,formatDate,glyph } from '../../components/ui/elements.js';
import { notificationGroups } from './catalog.js';

const endpoint='notifications';
const symbol={task:'check',build:'box',github:'git',agent:'cpu',provider:'spark',deployment:'deployment',security:'shield',system:'activity'};
const verifiedTypes={SUCCESS:'good',WARNING:'warn',ERROR:'bad',CRITICAL:'bad'};
const noticeAction={
  build:['Open Build Logs',item=>'run/'+item.resourceId],
  agent:['Inspect Agent Run',item=>'orchestration/runs/'+item.resourceId],
  workflow:['Open Deployment',item=>'workflows/monitor?run='+item.resourceId],
  tests:['Open Test Run',item=>'quality/'+item.project+'?run='+item.resourceId],
  github:['Open Source Control',item=>'source/'+item.resourceId],
  provider:['Open AI Providers',()=> 'settings/providers'],
  model:['Open Model Registry',()=> 'settings/models'],
  security:['Open Security Report',item=>'command/'+item.project],
  settings:['Open Runtime Settings',()=> 'settings/runtime']
};
const settingsFlags={inApp:'In-app notifications',browser:'Browser notifications',grouping:'Group notifications',quiet:'Do Not Disturb'};

export function mountNotificationCenter({run,icons}){
  const control=document.getElementById('notification-bell'),badge=document.getElementById('notification-count');
  const dialog=element('dialog',undefined,'studio-palette studio-notification-dialog');
  dialog.setAttribute('aria-label','Notifications');
  const alert=element('p',undefined,'studio-muted');alert.role='status';
  const contents=element('div',undefined,'studio-notification-list');
  const actions=element('div',undefined,'studio-actions');
  const header=element('div',undefined,'studio-widget-heading');
  header.append(element('h2','Notifications'),button('Close',()=>dialog.close()));
  dialog.append(header,actions,alert,contents);document.body.append(dialog);
  let stream,count,loading,offset=0,generation=0;
  function showCount(value){
    count=value;badge.hidden=value===0;badge.textContent=value>99?'99+':String(value);
    control.setAttribute('aria-label',value?'Notifications, '+value+' unread':'Notifications');
  }
  async function readList(){
    const current=++generation;
    try{
      const data=await withLocalSession(endpoint+'?offset='+offset);
      if(current!==generation)return;
      showCount(data.count);
      render(data);alert.textContent='';
    }catch(error){if(current===generation){contents.replaceChildren();alert.textContent=error.status===401?'Open Settings to unlock notifications.':error.message;}}
  }
  async function mutate(method,suffix){
    try{await withLocalSession(endpoint+suffix,{method});await readList();}
    catch(error){alert.textContent=error.message;}
  }
  function go(route){dialog.close();run(route);}
  function render(data){
    actions.replaceChildren(button('Mark All as Read',()=>mutate('POST','/mark-all-read')),button('Preferences',()=>go('settings/notifications')));
    actions.firstChild.disabled=data.count===0;
    contents.replaceChildren();
    let category;
    const list=data.preferences.grouping?[...data.items].sort((a,b)=>a.category.localeCompare(b.category)):data.items;
    for(const item of list){
      if(data.preferences.grouping&&category!==item.category){
        category=item.category;contents.append(element('h3',notificationGroups[category]));
      }
      const entry=element('article',undefined,'studio-notice');
      if(!item.read)entry.dataset.unread='true';
      const head=element('div',undefined,'studio-row-title');
      const severity=element('span',item.severity.toLowerCase(),'studio-pill');
      severity.dataset.tone=verifiedTypes[item.severity]??'';
      head.append(glyph(symbol[item.category]),element('strong',item.title),severity);
      const details=element('details');
      details.append(element('summary','View Details'),element('p',item.message,'studio-muted'),
        element('p',[formatDate(item.created),item.projectName??(item.project?'Linked to a project':null),item.read?'Read':'Unread'].filter(Boolean).join(' · '),'studio-muted'));
      const row=element('div',undefined,'studio-actions');
      if(!item.read)row.append(button('Mark as Read',()=>mutate('PATCH','/'+item.id+'/read')));
      row.append(button('Dismiss',()=>mutate('DELETE','/'+item.id)));
      const action=noticeAction[item.resource];
      if(action&&(item.resourceId||['settings','model','provider'].includes(item.resource))){
        const title=item.type==='AGENT_APPROVAL_REQUIRED'?'Review Approval Request':item.type==='GITHUB_SYNC_CONFLICT'?'Open GitHub Conflict':action[0];
        row.append(button(title,()=>go(action[1](item))));
      }
      if(item.project)row.append(button('Open Related Project',()=>go('edit/project/'+item.project)));
      entry.append(head,element('small',formatDate(item.created),'studio-muted'),details,row);
      contents.append(entry);
    }
    if(!list.length)contents.append(element('p','No notifications.','studio-muted'));
    if(offset||data.more){
      const row=element('div',undefined,'studio-actions');
      if(offset)row.append(button('Previous',()=>{offset=Math.max(0,offset-40);readList();}));
      if(data.more)row.append(button('Next',()=>{offset+=40;readList();}));
      contents.append(row);
    }
    icons(dialog);
  }
  async function desktopAlert(){
    if(!('Notification' in window)||Notification.permission!=='granted')return;
    try{
      const {items,preferences}=await withLocalSession(endpoint);
      const latest=items.find(item=>!item.read);
      if(!latest||!preferences.browser||preferences.quiet||document.visibilityState==='visible'||storage.read('studio-last-browser-notice')===latest.id)return;
      storage.write('studio-last-browser-notice',latest.id);
      const notice=new Notification('Agentic Studio · '+latest.title,{tag:latest.id});
      notice.onclick=()=>{window.focus();open();};
    }catch{}
  }
  async function connect(){
    if(stream||loading)return;
    loading=true;
    try{
      const initial=await withLocalSession(endpoint+'/unread-count');
      showCount(initial.count);
      stream=new EventSource('/api/'+endpoint+'/stream');
      stream.onmessage=event=>{
        const update=JSON.parse(event.data),previous=count;
        showCount(update.count);
        if(dialog.open&&(update.changed||previous!==update.count))readList();
        if(update.count>previous)desktopAlert();
      };
      stream.addEventListener('locked',()=>{stream.close();stream=null;showCount(0);if(dialog.open)readList();});
      stream.onerror=()=>{
        // EventSource retries transient failures. Revalidate the session without exposing event data.
        if(!stream)return;
        withLocalSession(endpoint+'/unread-count').then(result=>showCount(result.count)).catch(error=>{
          if(error.status===401){stream?.close();stream=null;showCount(0);}
        });
      };
    }catch{}finally{loading=false;}
  }
  function open(){
    if(!dialog.open){offset=0;dialog.showModal();}
    readList();connect();
  }
  control.onclick=open;
  document.addEventListener('studio:session',connect);
  return {open,connect};
}

export function notificationPreferencesPanel(){
  const area=element('div',undefined,'studio-workspace-panel');
  const alert=element('p','Loading notification preferences…','studio-muted');alert.role='status';
  area.append(alert);
  withLocalSession(endpoint+'/preferences').then(preferences=>{
    const form=element('form',undefined,'studio-notification-preferences');
    const flags={},groups={};
    function check(label,value){
      const wrapper=element('label',undefined,'studio-setting-check');
      const item=element('input');item.type='checkbox';item.checked=value;
      wrapper.append(item,element('span',label));form.append(wrapper);return item;
    }
    for(const [key,label] of Object.entries(settingsFlags))flags[key]=check(label,preferences[key]);
    form.append(element('h3','Notification categories'));
    for(const [key,label] of Object.entries(notificationGroups))groups[key]=check(label,preferences.groups[key]);
    const days=element('select',undefined,'studio-search-input');
    for(const value of [7,30,90]){
      const option=element('option',value+' days');option.value=value;days.append(option);
    }
    days.value=preferences.days;
    const retention=element('label',undefined,'config-field');retention.append(element('span','Retention'),days);
    const permission=button('Enable Browser Notifications',async()=>{
      if(!('Notification' in window)){alert.textContent='This browser does not support desktop notifications.';return;}
      try{
        const result=await Notification.requestPermission();
        flags.browser.checked=result==='granted';
        alert.textContent=result==='granted'?'Browser permission granted. Save preferences to enable it.':'Browser permission was not granted.';
      }catch{alert.textContent='Browser notifications are unavailable.';}
    });
    const save=element('button','Save Preferences','primary');save.type='submit';
    form.append(retention,permission,save);
    form.onsubmit=async event=>{
      event.preventDefault();save.disabled=true;
      try{
        if(flags.browser.checked&&!flags.inApp.checked)throw Error('Enable in-app notifications to deliver browser notifications.');
        if(flags.browser.checked&&(!('Notification' in window)||Notification.permission!=='granted'))throw Error('Grant browser permission before enabling browser notifications.');
        await withLocalSession(endpoint+'/preferences',{method:'PATCH',body:{...Object.fromEntries(Object.entries(flags).map(([key,item])=>[key,item.checked])),
          groups:Object.fromEntries(Object.entries(groups).map(([key,item])=>[key,item.checked])),days:Number(days.value)}});
        alert.textContent='Notification preferences saved.';
      }catch(error){alert.textContent=error.message;}finally{save.disabled=false;}
    };
    alert.textContent='';area.prepend(form);
  }).catch(error=>{alert.textContent=error.message;});
  return area;
}
