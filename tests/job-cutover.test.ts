import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,rmSync,renameSync,existsSync,writeFileSync,symlinkSync,chmodSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareLocalLedger} from '../server/jobState.ts';

const id='00000000-0000-0000-0000-000000000001',session='00000000-0000-0000-0000-000000000002',key='project:p1';
const input={idea:'Catalogo',provider:'local',consent:false,context:{kind:'catalog',phase:'draft'}};
const snapshot=JSON.stringify([{id,session,requestKey:key,status:'queued',input}]);
function fixture(t: {after(fn:()=>void):void}) {
  const dir=mkdtempSync(join(tmpdir(),'forgia-job-cutover-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return {dir,path:join(dir,'jobs.sqlite'),marker:join(dir,'jobs-required')};
}
function finish(dir:string) {
  const ledger=prepareLocalLedger(dir,snapshot,true);
  try {
    const row=ledger.claim('worker',100,1000)!;
    assert.equal(row.id,id);
    const lease={id,fence:row.fence,worker:'worker'};
    assert.ok(ledger.markDispatched(lease,101));
    assert.ok(ledger.finish(lease,102,'done','{"ok":true}'));
  } finally {ledger.close();}
}
test('JC1 lost job DB cannot reimport an already dispatched legacy queued job',t=>{
  const {dir,path,marker}=fixture(t);finish(dir);
  renameSync(path,path+'.backup');
  assert.throws(()=>prepareLocalLedger(dir,snapshot,true),/ripristino offline/);
  assert.equal(existsSync(path),false);
  assert.equal(existsSync(marker),true);
});
test('JC2 offline restore retains receipt and done state, with no replay',t=>{
  const {dir,path}=fixture(t);finish(dir);
  renameSync(path,path+'.backup');
  assert.throws(()=>prepareLocalLedger(dir,snapshot,false));
  renameSync(path+'.backup',path);
  const ledger=prepareLocalLedger(dir,snapshot,false);
  try {
    assert.deepEqual(ledger.findReceipt(session,key),{id});
    assert.equal(ledger.read(id,session)?.status,'done');
    assert.equal(ledger.claim('next',2000,1000),null);
  } finally {ledger.close();}
});
test('JC3 adopt pre-marker migration and keep marker private',t=>{
  const {dir,marker}=fixture(t);finish(dir);rmSync(marker);
  const ledger=prepareLocalLedger(dir,snapshot,false);ledger.close();
  assert.ok(existsSync(marker));
  if(process.platform!=='win32')assert.equal(lstatSync(marker).mode&0o077,0);
});
test('JC4 orphan sidecars block initialization without creating a DB',t=>{
  const {dir,path}=fixture(t);writeFileSync(path+'-wal','orphan',{mode:0o600});
  assert.throws(()=>prepareLocalLedger(dir,snapshot,true),/ausiliari/);
  assert.equal(existsSync(path),false);
});
test('JC5 marker symlink and insecure mode fail closed', {skip:process.platform==='win32'},t=>{
  const {dir,marker}=fixture(t);symlinkSync(join(dir,'missing'),marker);
  assert.throws(()=>prepareLocalLedger(dir,snapshot,true),/non privato/);
  rmSync(marker);finish(dir);chmodSync(marker,0o644);
  assert.throws(()=>prepareLocalLedger(dir,snapshot,false),/non privato/);
});
test('JC6 failed migration leaves no marker and normal restart refuses incomplete DB',t=>{
  const {dir,path,marker}=fixture(t);
  assert.throws(()=>prepareLocalLedger(dir,'not JSON',true));
  assert.ok(existsSync(path));assert.equal(existsSync(marker),false);
  assert.throws(()=>prepareLocalLedger(dir,snapshot,false),/Marker di migrazione mancante/);
});
