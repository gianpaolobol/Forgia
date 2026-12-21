// [Codex] GIA-37: independent-review gate, synthetic keys and real Git fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openRepoWriteLock} from '../server/repoWriteLock.ts';
import {createFixtureRemoteGitPort} from '../server/repoRemoteWriter.ts';
import {createReviewedRepoDispatcher,repoReviewBytes} from '../server/repoWriteDispatcher.ts';
function fixture(t: import('node:test').TestContext,ttl=10000) {
  const d=mkdtempSync(join(tmpdir(),'forgia-review-')), stage=join(d,'s.git'), remote=join(d,'r.git');
  const repo='owner/forgia', branch='ai/codex/gate', ref='refs/heads/'+branch, markerRef='refs/heads/ai/forgia/fence';
  const env={...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'};
  for(const p of [stage,remote])execFileSync('git',['init','--bare',p],{stdio:'ignore'});
  const git=(p:string,args:string[],input?:string)=>execFileSync('git',['--git-dir='+p,...args],{env,input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
  const tree=git(stage,['mktree'],'');
  const base=git(stage,['commit-tree',tree],'base\n');
  const marker=git(stage,['commit-tree',tree],'bootstrap\n\nForgia-Repository: '+repo+'\nForgia-Fence: 0\n');
  git(stage,['push','--atomic',remote,base+':'+ref,base+':refs/heads/main',marker+':'+markerRef]);
  const lock=openRepoWriteLock(join(d,'lock.db')), lease=lock.acquire({repo,holder:'codex',job:'job',now:1,ttl})!;
  const commit=git(stage,['commit-tree',tree,'-p',base],'reviewed\n\nForgia-Fence: '+lease.fence+'\n');
  const a={version:1,repo,ref,holder:lease.holder,job:lease.job,fence:lease.fence,operation:'op',expectedHead:base,commit,reviewer:'claude',reviewId:'synthetic-review-1',issuedAt:1,expiresAt:5000};
  const key=generateKeyPairSync('ed25519'), rogue=generateKeyPairSync('ed25519');
  const signature=sign(null,repoReviewBytes(a),key.privateKey).toString('base64url');
  const port=createFixtureRemoteGitPort({repo,branch,stagingGitDir:stage,remoteGitDir:remote});
  let calls=0, now=2;
  const counted={...port,observe(){calls++;return port.observe();}};
  const make=(p=counted)=>createReviewedRepoDispatcher(lock,join(d,'intents.db'),p,{reviewer:'claude',writer:'codex',publicKey:key.publicKey},()=>now);
  const dispatcher=make();
  const unchanged=()=>{assert.equal(git(remote,['rev-parse',ref]),base);assert.equal(git(remote,['rev-parse',markerRef]),marker);assert.equal(git(remote,['rev-parse','refs/heads/main']),base);};
  t.after(()=>{lock.close();rmSync(d,{recursive:true,force:true});});
  return {a,lease,signature,key,rogue,port,counted,make,dispatcher,unchanged,lock,git,remote,stage,tree,base,ref,markerRef,commit,calls:()=>calls,at:(n:number)=>{now=n;}};
}
test('RD1 trusted signed exact approval writes real refs and identical retry never replays',async t=>{
  const f=fixture(t), out=await f.dispatcher.dispatch(f.lease,f.a,f.signature);
  assert.equal(out.state,'confirmed');assert.equal(f.git(f.remote,['rev-parse',f.ref]),f.commit);assert.equal(f.git(f.remote,['rev-parse',f.markerRef]),out.marker);
  assert.equal(f.git(f.remote,['rev-parse','refs/heads/main']),f.base);
  const calls=f.calls();assert.deepEqual(await f.dispatcher.dispatch(f.lease,f.a,f.signature),out);assert.equal(f.calls(),calls);
});
test('RD2 forged signature, modified commit/job/operation/target/fence or unknown reviewer denied before Git',async t=>{
  const f=fixture(t), rogue=sign(null,repoReviewBytes(f.a),f.rogue.privateKey).toString('base64url');
  await assert.rejects(f.dispatcher.dispatch(f.lease,f.a,rogue),/Approvazione/);
  for(const delta of [{commit:'a'.repeat(40)},{expectedHead:'b'.repeat(40)},{job:'other'},{operation:'other'},{repo:'owner/other'},{ref:'refs/heads/ai/codex/other'},{fence:2},{reviewer:'gemini'},{extra:'injected'}]){
    await assert.rejects(f.dispatcher.dispatch(f.lease,{...f.a,...delta},f.signature),/Approvazione/);
  }
  assert.equal(f.calls(),0);f.unchanged();
});
test('RD3 expiry, future approval, same reviewer and revoked lease are denied',async t=>{
  const f=fixture(t);f.at(5000);await assert.rejects(f.dispatcher.dispatch(f.lease,f.a,f.signature),/Approvazione/);
  f.at(0);await assert.rejects(f.dispatcher.dispatch(f.lease,f.a,f.signature),/Approvazione/);
  assert.throws(()=>repoReviewBytes({...f.a,reviewer:'codex'}),/Approvazione/);
  f.at(2);f.lock.revoke(f.a.repo,2,'operator','synthetic revocation');await assert.rejects(f.dispatcher.dispatch(f.lease,f.a,f.signature),/negata/);
  assert.equal(f.calls(),0);f.unchanged();
});
test('RD4 approval expires during prepare: no push, durable aborted intent',async t=>{
  const f=fixture(t);let pushes=0;
  const dispatcher=f.make({...f.counted,prepare(req,obs,fence){const m=f.port.prepare(req,obs,fence);f.at(5000);return m;},pushAtomic(req,marker){pushes++;f.port.pushAtomic(req,marker);}});
  await assert.rejects(dispatcher.dispatch(f.lease,f.a,f.signature),/non inviata/);assert.equal(pushes,0);f.unchanged();
  assert.equal(dispatcher.reconcile(f.a.operation).state,'aborted');
});

// [Codex] A valid independent signature cannot extend an expired lease.
test('RD5 lease expires during preparation while approval still valid',async t=>{
  const f=fixture(t,100);let pushes=0;
  const dispatcher=f.make({...f.counted,prepare(req,obs,fence){const m=f.port.prepare(req,obs,fence);f.at(101);return m;},pushAtomic(req,marker){pushes++;f.port.pushAtomic(req,marker);}});
  await assert.rejects(dispatcher.dispatch(f.lease,f.a,f.signature),/negata/);assert.equal(pushes,0);f.unchanged();
});

test('RD6 approval expires after intent and before Git invocation', async t=>{
  const f=fixture(t); let pushes=0;
  const dispatcher=f.make({...f.counted,pushAtomic(req,marker,beforePush){f.at(5000);beforePush?.();pushes++;f.port.pushAtomic(req,marker);}});
  await assert.rejects(dispatcher.dispatch(f.lease,f.a,f.signature),/riconciliazione/);assert.equal(pushes,0);f.unchanged();
  assert.equal(dispatcher.reconcile(f.a.operation).state,'uncertain');
});

// Canonical fixture adapter proves expiry before dispatch (rather than an unknown adapter).
test('RD7 canonical adapter aborts expired approval and permits separately reviewed new fence',async t=>{
  const f=fixture(t);let calls=0;
  const dispatcher=f.make({...f.counted,pushAtomic(req,marker,beforePush){
    calls++;f.port.pushAtomic(req,marker,()=>{f.at(5000);beforePush?.();});
  }});
  await assert.rejects(dispatcher.dispatch(f.lease,f.a,f.signature),/non inviata/);
  assert.equal(dispatcher.reconcile(f.a.operation).state,'aborted');assert.equal(calls,1);f.unchanged();
  assert.equal(f.lock.release(f.lease,5001),true);
  const next=f.lock.acquire({repo:f.a.repo,holder:'codex',job:'next',now:5002,ttl:1000})!;
  const newCommit=f.git(f.stage,['commit-tree',f.tree,'-p',f.base],'new reviewed commit\n\nForgia-Fence: '+next.fence+'\n');
  const a={...f.a,job:next.job,fence:next.fence,operation:'op-next',commit:newCommit,issuedAt:5002,expiresAt:5500};
  const sig=sign(null,repoReviewBytes(a),f.key.privateKey).toString('base64url');
  f.at(5003);
  assert.equal((await f.dispatcher.dispatch(next,a,sig)).state,'confirmed');
  assert.equal(f.git(f.remote,['rev-parse',f.ref]),newCommit);
});
