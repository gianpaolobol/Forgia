import {mkdirSync,lstatSync,openSync,closeSync,fsyncSync} from 'node:fs';
import {join} from 'node:path';
import {openJobLedger} from './jobLedger.ts';

function privatePath(path:string,directory=false,optional=false) {
  try {
    const stat=lstatSync(path);
    if (!(directory?stat.isDirectory():stat.isFile()) ||
        (process.platform!=='win32' && (stat.mode & 0o077))) throw Error('Archivio coda SQLite non privato.');
    return true;
  } catch(error) {
    if (optional && (error as NodeJS.ErrnoException).code==='ENOENT') return false;
    throw error;
  }
}

function persistMarker(directory:string,path:string) {
  const fd=openSync(path,'wx',0o600);
  try {fsyncSync(fd);} finally {closeSync(fd);}
  if(process.platform!=='win32') {
    const dir=openSync(directory,'r');
    try {fsyncSync(dir);} finally {closeSync(dir);}
  }
}

// Offline migration; all legacy writers must be stopped. The independent marker
// prevents reimporting an old queued job after isolated loss of jobs.sqlite.
// A normal restart also adopts a valid pre-marker database before dispatch.
export function prepareLocalLedger(directory:string,snapshot:string,initialize:boolean) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  privatePath(directory,true);
  const path=join(directory,'jobs.sqlite'),marker=join(directory,'jobs-required');
  const marked=privatePath(marker,false,true);
  const wal=privatePath(path+'-wal',false,true);
  const shm=privatePath(path+'-shm',false,true);
  if(initialize) {
    if(marked) throw Object.assign(Error('Migrazione coda già registrata: ripristino offline necessario.'),{code:'EEXIST'});
    if(wal||shm) throw Error('File coda ausiliari presenti: ripristino offline necessario.');
    closeSync(openSync(path,'wx',0o600));
  }
  privatePath(path);
  const ledger=openJobLedger(path);
  try {
    ledger.importLegacy(snapshot,!initialize);
    if(!marked) persistMarker(directory,marker);
    return ledger;
  } catch(error) {ledger.close();throw error;}
}
