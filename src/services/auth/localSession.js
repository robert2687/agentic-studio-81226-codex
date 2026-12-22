import { request } from '../api/request.js';

let pending;
export async function withLocalSession(path,options){
  try{return await request(path,options);}
  catch(error){
    if(error.status!==401)throw error;
    pending??=request('settings/session',{method:'POST',body:{}}).finally(()=>{pending=null;});
    await pending;
    return request(path,options);
  }
}
