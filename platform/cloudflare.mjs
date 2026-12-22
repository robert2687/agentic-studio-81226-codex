import { join } from 'node:path';

export function publicHost(env){
  if(env.STUDIO_PUBLIC_HOST===undefined)return null;
  const host=env.STUDIO_PUBLIC_HOST;
  if(host.length>253||!/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))
    throw Error('Set STUDIO_PUBLIC_HOST to a lowercase DNS name without protocol, path or port.');
  if((env.STUDIO_SETTINGS_PASSWORD??'').trim().length<16)
    throw Error('Set a private STUDIO_SETTINGS_PASSWORD of at least 16 characters for hosted Studio.');
  return host;
}

export function tunnelConfig(env,home){
  const hostname=publicHost(env);
  const {CF_TUNNEL_ID:tunnel,CF_ACCESS_TEAM:teamName,CF_ACCESS_AUD:aud}=env;
  if(!hostname||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/).test(tunnel??'')||
    !/^[a-z0-9-]+$/.test(teamName??'')||!/^[a-f0-9]{64}$/.test(aud??''))
    throw Error('Configure the Studio hostname, tunnel UUID, Access team and application audience. See docs/cloudflare.md.');
  const port=Number(env.PORT??4173);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid Studio port.');
  return {tunnel,'credentials-file':join(home,'.cloudflared',tunnel+'.json'),ingress:[
    {hostname,service:'http://127.0.0.1:'+port,originRequest:{
      httpHostHeader:hostname,access:{required:true,teamName,audTag:[aud]}
    }},
    {service:'http_status:404'}
  ]};
}
