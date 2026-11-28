import assert from 'node:assert/strict';
import {test} from 'node:test';
import {openRouterCatalog} from '../server/openRouterCatalog.ts';
import {validateModel,resolveModelRegistry} from '../server/modelRegistry.ts';
const model=(id:string,pricing:unknown={prompt:'0',completion:'0'})=>({id,pricing,architecture:{output_modalities:['text']},supported_parameters:['response_format']});
const fixture=(entries:unknown[])=>async(url:string,init?:RequestInit)=>{
 assert.equal(url,'https://openrouter.ai/api/v1/models');assert.equal(init?.redirect,'error');assert.equal(init?.headers,undefined);
 return new Response(JSON.stringify({data:entries}));
};
test('ORC1 rejects upper-case free suffix incompatible with runtime',async()=>{
 const result=await openRouterCatalog(fixture([model('vendor/model:FREE'),model('Vendor/Model:free')]));
 assert.deepEqual(result.map(m=>m.id),['Vendor/Model:free']);
});
test('ORC2 enforces same 150-character model limit as registry',async()=>{
 const valid='v/'+'a'.repeat(143)+':free',invalid='v/'+'a'.repeat(144)+':free';
 assert.equal(valid.length,150);assert.equal(invalid.length,151);
 const result=await openRouterCatalog(fixture([model(valid),model(invalid)]));assert.deepEqual(result.map(m=>m.id),[valid]);
});
test('ORC3 every advertised free model resolves as a selectable registry profile',async()=>{
 const result=await openRouterCatalog(fixture([model('qwen/qwen-2.5:free'),model('Vendor/Model:free'),model('vendor/bad:FREE'),model('vendor/paid:free',{prompt:'0',completion:'0.1'}),model('vendor/duplicate:free'),model('vendor/duplicate:free')]));
 assert.equal(result.length,2);
 for(const entry of result){validateModel('openrouter',entry.id);assert.equal(resolveModelRegistry([{id:'openrouter',model:'vendor/default:free',prefix:'OPENROUTER'}],JSON.stringify({openrouter:{active:'test',profiles:[{id:'test',model:entry.id}]}}))[0].model,entry.id);}
});
test('ORC4 duplicate, paid, missing and noncanonical prices fail closed',async()=>{
 const result=await openRouterCatalog(fixture([model('v/a:free'),model('v/a:free'),model('v/b:free',{prompt:'0',completion:'0',request:'1'}),model('v/c:free',{prompt:0}),model('v/d:free',{prompt:'',completion:0}),model('v/e:free',{prompt:'0',completion:'0',image:'0.0'}),model('v/f:free',{prompt:0,completion:null})]));
 assert.deepEqual(result.map(m=>m.id),['v/e:free']);
});
