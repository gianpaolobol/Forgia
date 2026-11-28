import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {productivityReport} from './portfolio-productivity.mjs';

const a='a'.repeat(40), c='c'.repeat(64);
const proof=(kind,actor,n)=>({kind,actor,candidateSha:a,criterionSha256:c,evidenceSha256:String(n).repeat(64),result:'pass'});
const full=()=>({id:'feature-1',criterionSha256:c,implementation:proof('code','author',1),integration:proof('integrated-test','tester',2),realUse:proof('real-use','operator',3),review:proof('independent-review','reviewer',4)});
const manifest=(...features)=>({schemaVersion:1,projects:[{repository:'test/repo',candidateSha:a,features}]});

test('P1 one documented usable feature, no evidence verification or release authorization',()=>{
  const r=productivityReport(manifest(full()));
  assert.deepEqual(r.totals,{planned:1,implemented:1,integrated:1,usableDocumented:1});
  assert.equal(r.evidenceVerified,false);assert.equal(r.releaseAuthorized,false);
});
test('P2 build or simulation cannot count as actual use',()=>{
  const f=full();f.realUse.result='simulation';
  assert.equal(productivityReport(manifest(f)).totals.usableDocumented,0);
  f.realUse.kind='build';assert.throws(()=>productivityReport(manifest(f)));
});
test('P3 stale SHA and criterion cannot be reused',()=>{
  for(const stage of ['implementation','integration','realUse','review']) {
    const f=full();f[stage].candidateSha='b'.repeat(40);
    assert.equal(productivityReport(manifest(f)).totals.usableDocumented,0);
    f[stage].candidateSha=a;f[stage].criterionSha256='d'.repeat(64);
    assert.equal(productivityReport(manifest(f)).totals.usableDocumented,0);
  }
});
test('P4 self-review and repeated evidence are not counted',()=>{
  const f=full();f.review.actor='author';assert.equal(productivityReport(manifest(f)).totals.usableDocumented,0);
  f.review.actor='reviewer';f.review.evidenceSha256=f.integration.evidenceSha256;
  assert.equal(productivityReport(manifest(f)).totals.usableDocumented,0);
});
test('P5 duplicate feature and repository fail closed',()=>{
  assert.throws(()=>productivityReport(manifest(full(),full())));
  const m=manifest(full());m.projects.push({...m.projects[0],repository:'Test/Repo'});
  assert.throws(()=>productivityReport(m));
});
test('P6 partial stages cannot promote a feature; unknown metadata is rejected',()=>{
  const f=full();f.implementation=null;
  assert.equal(productivityReport(manifest(f)).totals.integrated,0);
  f.implementation=proof('code','author',1);f.review=null;
  assert.equal(productivityReport(manifest(f)).totals.usableDocumented,0);
  f.commits=99;assert.throws(()=>productivityReport(manifest(f)));
});
test('P7 CLI reads real JSON file; invalid file fails without echoing input',()=>{
  const dir=mkdtempSync(join(tmpdir(),'forgia-productivity-'));
  try {
    const path=join(dir,'manifest.json');const cli=new URL('./portfolio-productivity.mjs',import.meta.url);
    const run=()=>spawnSync(process.execPath,[decodeURIComponent(cli.pathname),path],{encoding:'utf8'});
    writeFileSync(path,JSON.stringify(manifest(full())));
    const good=run();assert.equal(good.status,0);assert.equal(JSON.parse(good.stdout).totals.usableDocumented,1);
    writeFileSync(path,'private fixture not JSON');const bad=run();assert.equal(bad.status,1);assert.doesNotMatch(bad.stderr,/private fixture/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
