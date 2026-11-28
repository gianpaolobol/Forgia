import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,renameSync,rmSync,symlinkSync,writeFileSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareDurableLocalAuth} from '../server/durableLocalAuth.ts';
const session='00000000-0000-0000-0000-000000000001';
const token='a'.repeat(64),rotated='b'.repeat(64);
const header='Bearer '+token;
const account=(value:string)=>({id:session,sha256:createHash('sha256').update(value).digest('hex'),expiresAt:new Date(Date.now()+600000).toISOString()});
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'forgia-auth-continuity-')),dir=join(root,'active');
 mkdirSync(dir,{mode:0o700});
 const initial=JSON.stringify([account(token)]);
 const snapshot=join(dir,'accounts.json'),marker=join(dir,'auth-required');
 writeFileSync(snapshot,initial,{mode:0o600});
 const auth=prepareDurableLocalAuth(dir,true)!,grant=auth.identity(header)!.grant;
 return {root,dir,initial,snapshot,marker,auth,grant,close:()=>rmSync(root,{recursive:true,force:true})};
}
test('AC1 normal atomic rotation and explicit revocation remain supported',async()=>{
 const f=fixture();try{
  assert.equal(await f.auth.active(session,f.grant),true);
  writeFileSync(f.snapshot+'.next',JSON.stringify([account(rotated)]),{mode:0o600});renameSync(f.snapshot+'.next',f.snapshot);
  assert.equal(await f.auth.active(session,f.grant),false);assert.equal(f.auth.identity(header),undefined);
  assert.equal(f.auth.identity('Bearer '+rotated)?.session,session);
  writeFileSync(f.snapshot,'[]');assert.equal(f.auth.identity('Bearer '+rotated),undefined);
 }finally{f.close();}
});
test('AC2 directory replacement cannot revive a revoked grant in a running process',async()=>{
 const f=fixture();try{
  writeFileSync(f.snapshot,'[]');assert.equal(await f.auth.active(session,f.grant),false);
  renameSync(f.dir,join(f.root,'previous'));mkdirSync(f.dir,{mode:0o700});
  writeFileSync(f.snapshot,f.initial,{mode:0o600});writeFileSync(f.marker,'',{mode:0o600});
  assert.equal(await f.auth.active(session,f.grant),false);assert.throws(()=>f.auth.identity(header));
 }finally{f.close();}
});
test('AC3 directory symlink substitution denied',{skip:process.platform==='win32'},async()=>{
 const f=fixture();try{
  const previous=join(f.root,'previous');renameSync(f.dir,previous);symlinkSync(previous,f.dir,'dir');
  assert.equal(await f.auth.active(session,f.grant),false);assert.throws(()=>f.auth.identity(header));
 }finally{f.close();}
});
test('AC4 missing or replaced marker denies authorization until controlled restart',async()=>{
 const f=fixture();try{
  renameSync(f.marker,f.marker+'.old');
  assert.equal(await f.auth.active(session,f.grant),false);assert.throws(()=>f.auth.identity(header));
  writeFileSync(f.marker,'',{mode:0o600});
  assert.equal(await f.auth.active(session,f.grant),false);assert.throws(()=>f.auth.identity(header));
  assert.equal(prepareDurableLocalAuth(f.dir,true)!.identity(header)?.session,session);
 }finally{f.close();}
});
test('AC5 directory permissions are rechecked during live authorization',{skip:process.platform==='win32'},async()=>{
 const f=fixture();try{
  chmodSync(f.dir,0o755);assert.equal(await f.auth.active(session,f.grant),false);assert.throws(()=>f.auth.identity(header));
 }finally{f.close();}
});
test('AC6 oversized or malformed snapshots fail closed, valid restart remains supported',async()=>{
 const f=fixture();try{
  writeFileSync(f.snapshot,' '.repeat(65537));assert.equal(await f.auth.active(session,f.grant),false);assert.throws(()=>f.auth.identity(header));
  writeFileSync(f.snapshot,'{');assert.equal(await f.auth.active(session,f.grant),false);
  writeFileSync(f.snapshot,f.initial);assert.equal(prepareDurableLocalAuth(f.dir,true)!.identity(header)?.session,session);
  assert.throws(()=>prepareDurableLocalAuth(f.dir,false));
 }finally{f.close();}
});
