import {closeSync,constants,fstatSync,fsyncSync,lstatSync,openSync,readSync,type Stats} from 'node:fs';
import {join} from 'node:path';
import {pilotGrant,pilotGrantActive,validatePilotAccounts} from './pilot.ts';

function entry(path:string) {
 try{return lstatSync(path);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
}
const sameEntry=(a:Stats,b:Stats)=>a.dev===b.dev&&a.ino===b.ino;
const sameSnapshot=(a:Stats,b:Stats)=>sameEntry(a,b)&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
// Local-only operator-managed snapshot. Never persist bearer tokens in jobs.
// The marker prevents accidentally restarting the same DB in trusted mode.
export function prepareDurableLocalAuth(directory:string,enabled:boolean) {
 const marker=join(directory,'auth-required'),accounts=join(directory,'accounts.json');
 const saved=entry(marker),accountEntry=entry(accounts);
 if(!enabled){if(saved||accountEntry)throw Error('Archivio autorizzazioni presente: mantenere opt-in o riconciliare offline.');return;}
 const privateFile=(s:Stats)=>s.isFile()&&(process.platform==='win32'||!(s.mode&0o077));
 const dir=lstatSync(directory);
 let markerIdentity:Stats|undefined=saved;
 function verifyStore(){
  const current=lstatSync(directory);
  if(!current.isDirectory()||(process.platform!=='win32'&&(current.mode&0o077))||!sameEntry(dir,current))throw Error('Directory autorizzazioni non privata o sostituita.');
  if(markerIdentity){
   const currentMarker=entry(marker);
   if(!currentMarker||!privateFile(currentMarker)||!sameEntry(markerIdentity,currentMarker))throw Error('Marker autorizzazioni non valido o sostituito.');
  }
 }
 function read():unknown {
  verifyStore();
  const s=entry(accounts);
  if(!s||!privateFile(s))throw Error('Archivio autorizzazioni non disponibile.');
  const fd=openSync(accounts,constants.O_RDONLY|(process.platform==='win32'?0:constants.O_NOFOLLOW|constants.O_NONBLOCK));
  try{
   const st=fstatSync(fd);
   if(!privateFile(st)||!sameSnapshot(s,st)||st.size<2||st.size>65536)throw Error('Archivio autorizzazioni non valido.');
   // Bound allocation even if a concurrent writer grows the file after fstat.
   const data=Buffer.alloc(65537);let length=0;
   while(length<data.length){const n=readSync(fd,data,length,data.length-length,null);if(n===0)break;length+=n;}
   const after=fstatSync(fd),current=entry(accounts);
   verifyStore();
   if(length!==st.size||length>65536||!current||!privateFile(current)||!privateFile(after)||!sameSnapshot(st,after)||!sameSnapshot(st,current))throw Error('Archivio autorizzazioni modificato durante la lettura.');
   return JSON.parse(data.subarray(0,length).toString('utf8'));
  }finally{closeSync(fd);}
 }
 validatePilotAccounts(read());
 if(!saved){
  const fd=openSync(marker,'wx',0o600);
  try{fsyncSync(fd);markerIdentity=fstatSync(fd);}finally{closeSync(fd);}
  if(process.platform!=='win32'){
   const directoryFd=openSync(directory,'r');
   try{fsyncSync(directoryFd);}finally{closeSync(directoryFd);}
  }
 }
 verifyStore();
 return {
  identity(header:string|undefined){return pilotGrant(header,read());},
  async active(session:string,grant:string){try{return pilotGrantActive(session,grant,read());}catch{return false;}},
 };
}
