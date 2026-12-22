import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export const loopback=hostname=>hostname==='localhost'||hostname==='127.0.0.1';
function publicIPv4(address){
  if(isIP(address)!==4)return false;
  const [a,b,c]=address.split('.').map(Number);
  return a>0&&a<224&&![10,127].includes(a)&&
    !(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
    !(a===192&&(b===168||b===0||b===88))&&!(a===198&&(b===18||b===19||b===51))&&!(a===203&&b===0&&c===113);
}
export function hostName(host){
  if(typeof host!=='string'||host.length>253||!/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(host)){
    throw Error('Enter a hostname or IPv4 address without a port.');
  }
  return host.toLowerCase();
}
export async function resolveHost(host){
  const name=hostName(host);
  if(loopback(name))return '127.0.0.1';
  const address=isIP(name)?name:(await lookup(name,{family:4})).address;
  if(!publicIPv4(address))throw Error('Use an explicit loopback endpoint or a public IPv4 hostname.');
  return address;
}
