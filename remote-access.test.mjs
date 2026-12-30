import test from 'node:test';
import assert from 'node:assert/strict';
import { localRequestProblem, requireRemoteSession } from './platform/http.mjs';

test('workspace access depends on the socket peer and an authenticated session',t=>{
  const original=process.env.STUDIO_SETTINGS_PASSWORD;
  t.after(()=>{
    if(original===undefined)delete process.env.STUDIO_SETTINGS_PASSWORD;
    else process.env.STUDIO_SETTINGS_PASSWORD=original;
  });
  const request=(remoteAddress,method='GET')=>({
    method,socket:{remoteAddress},headers:{host:'localhost','x-forwarded-for':'127.0.0.1'}
  });
  delete process.env.STUDIO_SETTINGS_PASSWORD;
  for(const ip of ['127.0.0.1','::1','::ffff:127.0.0.1']){
    requireRemoteSession(request(ip),'/api/config',()=>false);
  }
  for(const ip of ['192.0.2.1','::ffff:192.0.2.1','2001:db8::1',undefined]){
    for(const [method,path] of [['GET','/api/runs'],['POST','/api/runs'],['POST','/api/settings/session']]){
      const req=request(ip,method);
      assert.throws(()=>requireRemoteSession(req,path,()=>true),{status:403});
    }
  }
  process.env.STUDIO_SETTINGS_PASSWORD='only-for-this-test';
  const remote=request('192.0.2.1');
  for(const path of ['/api/config','/api/runs','/api/projects','/api/prompts','/api/studio/runtime']){
    assert.throws(()=>requireRemoteSession(remote,path,()=>false),{status:401});
    requireRemoteSession(remote,path,()=>true);
  }
  requireRemoteSession(request('192.0.2.1','POST'),'/api/settings/session',()=>false);
  const tunnel=request('127.0.0.1');
  tunnel.headers={host:'studio.example.com','x-forwarded-proto':'https','cf-access-jwt-assertion':'fixture'};
  assert.equal(localRequestProblem(tunnel,tunnel.headers.host),undefined);
  assert.throws(()=>requireRemoteSession(tunnel,'/api/config',()=>false),{status:401});
});

test('Prisma login requires the configured HTTPS host and same-origin writes',()=>{
  const domain='studio.fra.prisma.build';
  const headers={host:domain,origin:'https://'+domain,'x-forwarded-proto':'https'};
  const check=changes=>localRequestProblem({method:'POST',headers:{...headers,...changes}},domain);
  assert.equal(check({}),undefined);
  assert.equal(check({host:'other.fra.prisma.build'}).status,403);
  assert.equal(check({'x-forwarded-proto':'http'}).status,403);
  assert.equal(check({origin:'https://other.fra.prisma.build'}).status,403);
  const req={method:'GET',headers,socket:{remoteAddress:'127.0.0.1'}};
  assert.equal(localRequestProblem(req,domain),undefined);
  assert.equal(req.studioHttps,true);
  assert.throws(()=>requireRemoteSession(req,'/api/config',()=>false));
});
