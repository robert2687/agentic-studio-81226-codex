import test from 'node:test';
import assert from 'node:assert/strict';
import { tunnelConfig,publicHost } from './platform/cloudflare.mjs';
import { localRequestProblem } from './platform/http.mjs';

const host='studio.example.com';
const env={STUDIO_PUBLIC_HOST:host,STUDIO_SETTINGS_PASSWORD:'test-only-password',
  CF_TUNNEL_ID:'12345678-1234-1234-1234-123456789012',CF_ACCESS_TEAM:'example',CF_ACCESS_AUD:'a'.repeat(64)};
test('Tunnel requires Access, fixed loopback origin and fallback denial',()=>{
  assert.equal(publicHost({}),null);
  assert.throws(()=>publicHost({...env,STUDIO_PUBLIC_HOST:'*.example.com'}));
  assert.throws(()=>publicHost({...env,STUDIO_SETTINGS_PASSWORD:''}));
  assert.throws(()=>tunnelConfig({...env,CF_ACCESS_AUD:''},'/tmp'));
  const [route,fallback]=tunnelConfig(env,'/tmp').ingress;
  assert.equal(route.service,'http://127.0.0.1:4173');
  assert.equal(route.originRequest.httpHostHeader,host);
  assert.deepEqual(route.originRequest.access,{required:true,teamName:'example',audTag:[env.CF_ACCESS_AUD]});
  assert.equal(fallback.service,'http_status:404');
});
test('Hosted requests require tunnel headers and same-origin writes',()=>{
  const headers={host,origin:'https://'+host,'x-forwarded-proto':'https','cf-access-jwt-assertion':'fixture'};
  const check=changes=>localRequestProblem({method:'POST',headers:{...headers,...changes}},host);
  assert.equal(localRequestProblem({method:'GET',headers}).code,'invalid_host');
  assert.equal(check({}),undefined);
  assert.equal(check({host:'another.example.com'}).code,'invalid_host');
  assert.equal(check({origin:undefined}).code,'cross_origin_mutation');
  assert.equal(check({origin:'https://another.example.com'}).code,'cross_origin_mutation');
  assert.equal(check({'cf-access-jwt-assertion':''}).code,'access_required');
  assert.equal(check({'x-forwarded-proto':'http'}).code,'access_required');
});
