import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('disposable Git remote synchronizes and rejects divergent writes without losing edits',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'git-sync-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const git=(path,...args)=>execFileSync('git',['-c','user.name=Studio QA','-c','user.email=qa@example.invalid',...args],{
    cwd:join(dir,path),encoding:'utf8',stdio:'pipe',timeout:12000,
    env:{PATH:process.env.PATH,HOME:dir,GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'file'}
  }).trim();
  const commit=async(repo,text)=>{
    await writeFile(join(dir,repo,'notes.txt'),text+'\n');
    git(repo,'add','notes.txt');
    assert.match(git(repo,'diff','--cached'),new RegExp(text));
    git(repo,'commit','-m',text);
  };
  git('.','init','--bare','-b','main','remote');
  git('.','clone','remote','alpha');
  await commit('alpha','original');
  git('alpha','push','-u','origin','main');
  git('.','clone','remote','beta');
  git('beta','switch','-c','feature');
  await commit('beta','change');
  git('beta','push','-u','origin','feature');
  git('alpha','pull','--ff-only','origin','feature');
  git('alpha','push','origin','main');
  git('beta','switch','main');
  await commit('beta','divergence');
  assert.throws(()=>git('beta','push','origin','main'),/rejected/);
  git('beta','fetch','origin');
  assert.throws(()=>git('beta','merge','origin/main'),error=>error.status===1&&error.stdout.includes('CONFLICT'));
  assert.equal(git('beta','status','--porcelain'),'UU notes.txt');
  assert.equal(git('remote','rev-parse','main'),git('alpha','rev-parse','HEAD'));
});
