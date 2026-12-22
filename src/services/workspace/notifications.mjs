import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../../../platform/sqlite.mjs';
import { HttpProblem } from '../../../platform/http.mjs';
import { eventCatalog, notificationGroups } from '../../features/notifications/catalog.js';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const safeId=value=>typeof value==='string'&&uuid.test(value)?value:null;
const defaultPreferences={
  groups:Object.fromEntries(Object.keys(notificationGroups).map(key=>[key,true])),
  inApp:true,browser:false,grouping:true,quiet:false,days:30
};
const targets=new Set(['build','agent','workflow','tests','github','provider','model','security','settings']);
const defaults=Object.keys(defaultPreferences);
const retentionDays=[7,30,90];

export function createNotifications(filename,{getPreferences=()=>null,writePreferences=()=>{}}={}){
  const db=new DatabaseSync(filename);
  migrate(db,'Notifications',[`
    CREATE TABLE notification_events (
      id TEXT PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, type TEXT NOT NULL, severity TEXT NOT NULL,
      category TEXT NOT NULL, resource_type TEXT, resource_id TEXT, project_id TEXT, created TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0, dismissed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX notification_active ON notification_events (dismissed, read, created);
  `]);
  const listeners=new Set();
  const preferences=()=>({...defaultPreferences,...getPreferences()});
  function updatePreferences(body){
    const next=preferences();
    for(const key of defaults){
      if(body[key]===undefined)continue;
      if(key==='days'){
        if(!retentionDays.includes(body.days))throw Error('Choose a supported retention period.');
        next.days=body.days;
      }else if(key==='groups'){
        if(!body.groups||typeof body.groups!=='object'||Array.isArray(body.groups))throw Error('Enter notification category settings.');
        next.groups={...next.groups};
        for(const [group,value] of Object.entries(body.groups)){
          if(!Object.hasOwn(notificationGroups,group)||typeof value!=='boolean')throw Error('Choose a supported notification category.');
          next.groups[group]=value;
        }
      }else{
        if(typeof body[key]!=='boolean')throw Error('Choose a valid notification preference.');
        next[key]=body[key];
      }
    }
    writePreferences(next);prune();broadcast();
    return next;
  }
  const insert=db.prepare('INSERT OR IGNORE INTO notification_events (id,event_key,type,severity,category,resource_type,resource_id,project_id,created) VALUES (?,?,?,?,?,?,?,?,?)');
  const pruneBefore=db.prepare('DELETE FROM notification_events WHERE created < ?');
  const countUnread=db.prepare('SELECT count(*) AS count FROM notification_events WHERE dismissed=0 AND read=0');
  const listRows=db.prepare('SELECT id,type,severity,category,resource_type AS resource,resource_id AS resourceId,project_id AS project,created,read FROM notification_events WHERE dismissed=0 ORDER BY rowid DESC LIMIT ? OFFSET ?');
  const get=db.prepare('SELECT 1 FROM notification_events WHERE id=? AND dismissed=0');
  const read=db.prepare('UPDATE notification_events SET read=1 WHERE id=?');
  const dismiss=db.prepare('UPDATE notification_events SET dismissed=1,read=1 WHERE id=?');
  const readAll=db.prepare('UPDATE notification_events SET read=1 WHERE dismissed=0 AND read=0');
  function prune(){pruneBefore.run(new Date(Date.now()-preferences().days*86_400_000).toISOString());}
  const unread=()=>{prune();return countUnread.get().count;};
  function broadcast(){
    const count=unread();
    for(const listener of listeners)listener({count,changed:true});
  }
  function record({type,key,resource,resourceId,project}){
    if(!Object.hasOwn(eventCatalog,type)||typeof key!=='string'||!key||key.length>170)return false;
    const [category,severity]=eventCatalog[type];
    const prefs=preferences();
    if(severity!=='CRITICAL'&&(!prefs.inApp||!prefs.groups[category]))return false;
    const id=randomUUID();
    const result=insert.run(id,type+':'+key,type,severity,category,targets.has(resource)?resource:null,safeId(resourceId),safeId(project),new Date().toISOString());
    if(result.changes)broadcast();
    return Boolean(result.changes);
  }
  function list(offset=0){
    prune();
    const items=listRows.all(41,offset).map(({read:seen,...item})=>{
      const [,,title,message]=eventCatalog[item.type];
      return {...item,title,message,read:Boolean(seen)};
    });
    return {items:items.slice(0,40),more:items.length>40,count:countUnread.get().count,preferences:preferences()};
  }
  function mark(id,remove=false){
    if(!get.get(id))throw new HttpProblem(404,'notification_missing','Notification not found.');
    (remove?dismiss:read).run(id);
    broadcast();
    return {count:unread()};
  }
  return {record,list,unread,preferences,updatePreferences,mark,markAll(){readAll.run();broadcast();return {count:unread()};},
    subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},close(){listeners.clear();db.close();}};
}
