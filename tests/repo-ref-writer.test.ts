import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {openRepoWriteLock} from '../server/repoWriteLock.ts';
import {createLocalRepoRefWriter} from '../server/repoRefWriter.ts';

const linuxOnly = {skip: process.platform !== 'linux' ? 'writer Git Linux-only' : false};

function fixture() {
  const d = mkdtempSync(join(tmpdir(), 'forgia-ref-'));
  const gitDir = join(d, 'bare');
  execFileSync('git', ['init','--bare','--object-format=sha1',gitDir], {stdio:'ignore'});
  const git = (args:string[], input?:string) => execFileSync('git', ['--git-dir='+gitDir,
    '-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
  const tree = git(['mktree'],'');
  const root = git(['commit-tree',tree], 'baseline\n');
  const branch = 'ai/codex/gia-37-fixture';
  git(['update-ref','refs/heads/'+branch,root]);
  git(['update-ref','refs/heads/main',root]);
  const lock = openRepoWriteLock(join(d,'lock.db'));
  const take = (now=100) => lock.acquire({repo:'gianpaolobol/forgia',holder:'codex',job:'job',now,ttl:1000})!;
  const commit = (base:string, fence:number, extra='') => git(['commit-tree',tree,'-p',base],
    'candidate\n\nForgia-Fence: '+fence+'\n'+extra);
  const write = createLocalRepoRefWriter(lock,{repo:'gianpaolobol/Forgia',gitDir,branch});
  const head = () => git(['rev-parse','refs/heads/'+branch]);
  const last = () => git(['rev-parse','refs/forgia/last-write']);
  return {d,gitDir,git,root,branch,lock,take,commit,write,head,last,close(){lock.close();rmSync(d,{recursive:true,force:true});}};
}

test('RW1 real Git branch and fence marker advance atomically, main stays unchanged', linuxOnly, async () => {
  const f=fixture();
  try {
    const lease=f.take(); const commit=f.commit(f.root,lease.fence);
    assert.deepEqual(await f.write(lease,{expectedHead:f.root,commit},()=>101),
      {repo:'gianpaolobol/forgia',ref:'refs/heads/'+f.branch,commit,fence:lease.fence});
    assert.equal(f.head(),commit); assert.equal(f.last(),commit);
    assert.equal(f.git(['rev-parse','refs/heads/main']),f.root);
    assert.equal(f.lock.release(lease,102),true);
    const next=f.take(103); const c2=f.commit(commit,next.fence);
    await f.write(next,{expectedHead:commit,commit:c2},()=>104);
    assert.equal(f.head(),c2); assert.equal(f.last(),c2);
  } finally {f.close();}
});

test('RW2 reject stale/revoked/foreign leases and invalid fence without a mutation', linuxOnly, async () => {
  const f=fixture();
  try {
    const lease=f.take(); const c=f.commit(f.root,lease.fence);
    await assert.rejects(f.write({...lease,repo:'other/repo'},{expectedHead:f.root,commit:c},()=>101),/altro repository/);
    const wrong=f.commit(f.root,lease.fence+1);
    await assert.rejects(f.write(lease,{expectedHead:f.root,commit:wrong},()=>101),/Fence/);
    const duplicate=f.commit(f.root,lease.fence,'Forgia-Fence: '+lease.fence+'\n');
    await assert.rejects(f.write(lease,{expectedHead:f.root,commit:duplicate},()=>101),/Trailer/);
    f.lock.revoke(lease.repo,102,'operator','stop');
    await assert.rejects(f.write(lease,{expectedHead:f.root,commit:c},()=>103),/negata/);
    assert.equal(f.head(),f.root);
    assert.throws(f.last);
  } finally {f.close();}
});

test('RW3 reject changed base and previously consumed fence across branches', linuxOnly, async () => {
  const f=fixture();
  try {
    const l=f.take(), c=f.commit(f.root,l.fence);
    await f.write(l,{expectedHead:f.root,commit:c},()=>101);
    const extra=f.commit(c,l.fence);
    await assert.rejects(f.write(l,{expectedHead:c,commit:extra},()=>102),/consumato/);
    const branch='ai/claude/other';
    f.git(['update-ref','refs/heads/'+branch,f.root]);
    const other=createLocalRepoRefWriter(f.lock,{repo:l.repo,gitDir:f.gitDir,branch});
    await assert.rejects(other(l,{expectedHead:f.root,commit:c},()=>102),/consumato/);
    f.lock.release(l,103);
    const next=f.take(104), stale=f.commit(f.root,next.fence);
    await assert.rejects(f.write(next,{expectedHead:f.root,commit:stale},()=>105),/Base Git cambiata/);
    assert.equal(f.head(),c); assert.equal(f.last(),c);
    assert.equal(f.git(['rev-parse','refs/heads/'+branch]),f.root);
  } finally {f.close();}
});

test('RW4 reject protected branches, non-child commits and symbolic refs', linuxOnly, async () => {
  const f=fixture();
  try {
    for(const branch of ['main','ai/codex/../main','ai/unknown/fixture']){
      assert.throws(()=>createLocalRepoRefWriter(f.lock,{repo:'gianpaolobol/forgia',gitDir:f.gitDir,branch}));
    }
    const l=f.take(), first=f.commit(f.root,l.fence), nonChild=f.commit(first,l.fence);
    await assert.rejects(f.write(l,{expectedHead:f.root,commit:nonChild},()=>101),/fast-forward/);
    f.git(['symbolic-ref','refs/heads/'+f.branch,'refs/heads/main']);
    await assert.rejects(f.write(l,{expectedHead:f.root,commit:first},()=>102),/simbolico/);
    assert.equal(f.git(['rev-parse','refs/heads/main']),f.root);
    assert.throws(f.last);
  } finally {f.close();}
});

test('RW5 errors from a writer do not leak credentials into persistent lock audit', linuxOnly, async () => {
  const f=fixture();
  try {
    const l=f.take();
    await assert.rejects(f.lock.guardWrite(l,()=>101,()=>{throw Error('SECRET_FIXTURE_ABC');}),/SECRET_FIXTURE_ABC/);
    const audit=JSON.stringify(f.lock.auditTrail(l.repo));
    assert.match(audit,/write-failed/);
    assert.doesNotMatch(audit,/SECRET_FIXTURE_ABC/);
  } finally {f.close();}
});

test('RW6 destination rejects a stale restored lock database on a different branch', linuxOnly, async () => {
  const f=fixture();
  const restored=openRepoWriteLock(join(f.d,'restored.db'));
  try {
    const l=f.take(), c=f.commit(f.root,l.fence);
    await f.write(l,{expectedHead:f.root,commit:c},()=>101);
    const branch='ai/codex/restored';
    f.git(['update-ref','refs/heads/'+branch,f.root]);
    const old=restored.acquire({repo:l.repo,holder:'other',job:'old',now:100,ttl:1000})!;
    assert.equal(old.fence,l.fence);
    const staleWriter=createLocalRepoRefWriter(restored,{repo:l.repo,gitDir:f.gitDir,branch});
    await assert.rejects(staleWriter(old,{expectedHead:f.root,commit:c},()=>102),/consumato/);
    assert.equal(f.git(['rev-parse','refs/heads/'+branch]),f.root);
    assert.equal(f.last(),c);
  } finally {restored.close();f.close();}
});

// [Codex] A lease that expires during local Git validation cannot move either ref.
test('RW7 lease expires before atomic local update',linuxOnly,async()=>{
  const f=fixture();try {const lease=f.take();const commit=f.commit(f.root,lease.fence);let checks=0;
  await assert.rejects(f.write(lease,{expectedHead:f.root,commit},()=>checks++===0?100:1100),/negata/);
  assert.equal(f.head(),f.root);assert.throws(()=>f.last());}finally{f.close();}
});

