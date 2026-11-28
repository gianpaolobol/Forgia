import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {runGate} from './cumulative-local-gate.mjs';

function fixture(t,{failure=false,mutate=false}={}) {
  const root=mkdtempSync(join(tmpdir(),'forgia-gate-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  mkdirSync(join(root,'scripts'));mkdirSync(join(root,'node_modules','typescript','bin'),{recursive:true});
  writeFileSync(join(root,'.gitignore'),'node_modules/\n');
  writeFileSync(join(root,'package-lock.json'),'{}\n');
  writeFileSync(join(root,'node_modules','typescript','bin','tsc'),'fixture');
  writeFileSync(join(root,'scripts','cumulative-local-gate.test.mjs'),`import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('fixture',()=>assert.equal(process.env.FORGIA_GATE_TEST_SECRET,undefined));\n`);
  const npmCli=join(root,'fixture-npm.cjs');
  writeFileSync(npmCli,`const assert=require('node:assert/strict');\nassert.equal(process.env.FORGIA_GATE_TEST_SECRET,undefined);\nassert.equal(process.env.npm_config_offline,'true');\nassert.equal(process.env.npm_config_ignore_scripts,'true');\nassert.deepEqual(process.argv.slice(2,4),['--offline','--ignore-scripts']);\n${mutate?"require('node:fs').writeFileSync('package-lock.json','changed');":""}\nif(process.argv.includes('check'))process.exit(${failure?1:0});\nassert.equal(process.argv.at(-1),'test');\n`);
  git('init','-q');git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture');
  const candidate=git('rev-parse','HEAD');
  const run=(options={})=>{
    const report=runGate({root,candidate,npmCli,nodeVersion:'24.0.0',...options});
    t.after(()=>rmSync(report.logDirectory,{recursive:true,force:true}));return report;
  };
  return {root,candidate,run};
}
test('CG1 sequential child processes, sanitized env, hashes, no release claim',t=>{
  const f=fixture(t);const old=process.env.FORGIA_GATE_TEST_SECRET;process.env.FORGIA_GATE_TEST_SECRET='synthetic';
  let r;try{r=f.run();}finally{if(old===undefined)delete process.env.FORGIA_GATE_TEST_SECRET;else process.env.FORGIA_GATE_TEST_SECRET=old;}
  assert.equal(r.pass,true,JSON.stringify(r));assert.equal(r.checkoutUnchanged,true);
  assert.deepEqual(r.steps.map(s=>s.stage),['gate-regression','typecheck','unit-and-integration']);
  for(const s of r.steps){assert.equal(s.pass,true);assert.equal(s.logSha256,createHash('sha256').update(readFileSync(join(r.logDirectory,s.log))).digest('hex'));}
  assert.equal(r.releaseAuthorized,false);assert.equal(r.realProviderVerified,false);assert.equal(r.independentReviewVerified,false);assert.equal(r.physicalDeviceVerified,false);
});
test('CG2 fails before any child test for wrong Node major and wrong SHA',t=>{
  const f=fixture(t);for(const [options,reason] of [[{nodeVersion:'22.16.0'},'node24-required'],[{candidate:'0'.repeat(40)},'candidate-sha-mismatch']]){
    const r=f.run(options);assert.equal(r.pass,false);assert.equal(r.failedReason,reason);assert.equal(r.steps.length,0);
  }
});
test('CG3 dirty checkout fails before testing',t=>{
  const f=fixture(t);writeFileSync(join(f.root,'untracked.txt'),'fixture');const r=f.run();
  assert.equal(r.pass,false);assert.equal(r.failedReason,'checkout-not-clean');assert.equal(r.steps.length,0);
});
test('CG4 failure stops later phases but checks checkout',t=>{
  const r=fixture(t,{failure:true}).run();assert.equal(r.pass,false);assert.equal(r.checkoutUnchanged,true);
  assert.equal(r.failedReason,'test-stage-failed');assert.deepEqual(r.steps.map(s=>s.pass),[true,false]);
});
test('CG5 tracked mutation after test blocks pass',t=>{
  const r=fixture(t,{mutate:true}).run();assert.equal(r.pass,false);assert.equal(r.checkoutUnchanged,false);assert.equal(r.failedReason,'checkout-not-clean');
});
test('CG6 missing local prerequisites do not install dependencies',t=>{
  const f=fixture(t);rmSync(join(f.root,'node_modules'),{recursive:true});const r=f.run();
  assert.equal(r.pass,false);assert.equal(r.failedReason,'dependencies-not-installed');assert.equal(r.steps.length,0);
});
test('CG7 real npm runs intended scripts without lifecycle hooks or installs',t=>{
  const f=fixture(t);
  const git=(...args)=>execFileSync('git',args,{cwd:f.root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  writeFileSync(join(f.root,'package.json'),JSON.stringify({name:'forgia-gate-fixture',version:'1.0.0',private:true,scripts:{
    precheck:'node hook.cjs',postcheck:'node hook.cjs',pretest:'node hook.cjs',posttest:'node hook.cjs',
    check:'node verify.cjs check',test:'npm run test:unit && npm run test:integration',
    'pretest:unit':'node hook.cjs','posttest:integration':'node hook.cjs',
    'test:unit':'node verify.cjs unit','test:integration':'node verify.cjs integration'}}));
  writeFileSync(join(f.root,'hook.cjs'),"require('node:fs').writeFileSync('package-lock.json','hook ran');process.exit(1);\n");
  writeFileSync(join(f.root,'verify.cjs'),"const a=require('node:assert/strict');a.equal(process.env.npm_config_offline,'true');a.equal(process.env.npm_config_ignore_scripts,'true');console.log('verified-'+process.argv[2]);\n");
  git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','real npm fixture');
  const r=f.run({candidate:git('rev-parse','HEAD'),npmCli:undefined});
  assert.equal(r.pass,true,JSON.stringify(r));assert.equal(r.checkoutUnchanged,true);
  assert.match(readFileSync(join(r.logDirectory,'typecheck.log'),'utf8'),/verified-check/);
  const log=readFileSync(join(r.logDirectory,'unit-and-integration.log'),'utf8');
  assert.match(log,/verified-unit/);assert.match(log,/verified-integration/);
});
