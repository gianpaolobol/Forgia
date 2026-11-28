// Local pre-build gate. Does not install dependencies, build, call providers or publish.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync,existsSync,mkdtempSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,delimiter} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const rootDefault = fileURLToPath(new URL('../',import.meta.url));
const sha40 = /^[a-f0-9]{40}$/;
const hash = b => createHash('sha256').update(b).digest('hex');
const insist = (condition,reason) => {if(!condition) throw new Error(reason);};
function cleanEnv(dir) {
  const env = {};
  for (const key of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','ComSpec','COMSPEC','PATHEXT']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  const pathKey = Object.hasOwn(env,'Path') && !Object.hasOwn(env,'PATH')?'Path':'PATH';
  env[pathKey] = dirname(process.execPath)+delimiter+(env[pathKey]??'');
  const userconfig=join(dir,'npm-user.conf'),globalconfig=join(dir,'npm-global.conf');
  writeFileSync(userconfig,'',{mode:0o600});writeFileSync(globalconfig,'',{mode:0o600});
  return {...env,HOME:dir,USERPROFILE:dir,TMP:dir,TEMP:dir,TMPDIR:dir,CI:'1',
    npm_config_userconfig:userconfig,npm_config_globalconfig:globalconfig,
    npm_config_cache:join(dir,'npm-cache'),npm_config_offline:'true',npm_config_ignore_scripts:'true',
    npm_config_audit:'false',npm_config_fund:'false',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:userconfig};
}
function git(root,env,args) {
  const result=spawnSync('git',['--no-optional-locks','-C',root,'-c','core.fsmonitor=false',...args],
    {env,encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});
  insist(!result.error&&result.status===0,'git-check-failed');
  return result.stdout.trim();
}
function snapshot(root,env) {
  const sha=git(root,env,['rev-parse','HEAD']);
  insist(sha40.test(sha),'invalid-head');
  const dirty=git(root,env,['status','--porcelain=v1','--untracked-files=all']);
  insist(!dirty,'checkout-not-clean');
  const blob=git(root,env,['rev-parse','HEAD:package-lock.json']);
  insist(blob===git(root,env,['hash-object','--path=package-lock.json','package-lock.json']),'lockfile-not-tracked-version');
  return {sha,lockfileSha256:hash(readFileSync(join(root,'package-lock.json')))};
}
function npmDefault() {
  return [join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js'),
    resolve(dirname(process.execPath),'../lib/node_modules/npm/bin/npm-cli.js')].find(existsSync);
}
function execute(root,env,dir,stage,args) {
  const file=join(dir,stage+'.log'),fd=openSync(file,'wx',0o600);
  let r;
  try {r=spawnSync(process.execPath,args,{cwd:root,env,stdio:['ignore',fd,fd],windowsHide:true});}
  finally {closeSync(fd);}
  return {stage,exitCode:r.status,signal:r.signal??null,spawnError:!!r.error,log:stage+'.log',
    logSha256:hash(readFileSync(file)),pass:!r.error&&r.status===0};
}
// Test seams are not CLI parameters. Only the real process version is used by CLI.
export function runGate({candidate,root=rootDefault,npmCli=npmDefault(),nodeVersion=process.versions.node}={}) {
  const dir=mkdtempSync(join(tmpdir(),'forgia-cumulative-'));
  const report={schemaVersion:1,scope:'local-prebuild-synthetic-tests',candidateSha:candidate??null,
    nodeVersion,lockfileSha256:null,steps:[],checkoutUnchanged:false,pass:false,releaseAuthorized:false,
    independentReviewVerified:false,realProviderVerified:false,physicalDeviceVerified:false,logDirectory:dir};
  try {
    insist(typeof candidate==='string'&&sha40.test(candidate),'candidate-sha-required');
    insist(/^24\./.test(nodeVersion),'node24-required');
    const env=cleanEnv(dir);
    const before=snapshot(root,env);
    insist(before.sha===candidate,'candidate-sha-mismatch');
    report.lockfileSha256=before.lockfileSha256;
    insist(typeof npmCli==='string'&&existsSync(npmCli),'npm-cli-not-found');
    insist(existsSync(join(root,'node_modules','typescript','bin','tsc')),'dependencies-not-installed');
    const commands=[['gate-regression',['--test','scripts/cumulative-local-gate.test.mjs']],
      ['typecheck',[resolve(npmCli),'--offline','--ignore-scripts','run','check']],
      ['unit-and-integration',[resolve(npmCli),'--offline','--ignore-scripts','test']]];
    try {
      for(const [stage,args] of commands) {
        const result=execute(root,env,dir,stage,args);report.steps.push(result);
        if(!result.pass) break;
      }
    } finally {
      const after=snapshot(root,env);
      report.checkoutUnchanged=before.sha===after.sha&&before.lockfileSha256===after.lockfileSha256;
    }
    report.pass=report.checkoutUnchanged&&report.steps.length===commands.length&&report.steps.every(s=>s.pass);
    if(!report.pass)report.failedReason=report.checkoutUnchanged?'test-stage-failed':'checkout-changed';
  } catch(e) {
    // Only known error codes; never echo paths, child output or environment contents.
    report.failedReason=['candidate-sha-required','node24-required','git-check-failed','invalid-head',
      'checkout-not-clean','lockfile-not-tracked-version','candidate-sha-mismatch','npm-cli-not-found',
      'dependencies-not-installed'].includes(e?.message)?e.message:'local-gate-error';
  }
  return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  const candidate=args.length===2&&args[0]==='--candidate'?args[1]:undefined;
  const report=runGate({candidate});
  console.log(JSON.stringify(report,null,2));process.exitCode=report.pass?0:1;
}
