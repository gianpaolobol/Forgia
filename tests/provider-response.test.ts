import test from 'node:test';
import assert from 'node:assert/strict';
import {createProvider, ProviderError} from '../server/providers.ts';
import {QuotaDeferral} from '../server/quotaDeferral.ts';
import {openRouterKeyStatus} from '../server/openRouterCatalog.ts';
const config=(id:string,model:string)=>({id,model,apiKey:'synthetic',freePlanConfirmed:true,accountId:'a'.repeat(32)});
const profiles=[['local','qwen2.5:7b'],['llamacpp','fixture'],['groq','fixture'],['openrouter','example/model:free'],['cloudflare','@cf/meta/llama-3.1-8b-instruct']];
const valid=(id:string)=>id==='local'?{done:true,message:{content:'{}'}}:id==='cloudflare'?{success:true,result:{response:'{}'}}:{choices:[{message:{content:'{}'},finish_reason:'stop'}]};
const is502=(e:unknown)=>e instanceof ProviderError&&e.status===502&&!(e instanceof QuotaDeferral);
const complete=(id:string,model:string,value:unknown)=>createProvider(config(id,model),async()=>Response.json(value)).complete('fixture',AbortSignal.timeout(1000));
test('PR1 valid responses accepted on all five adapters',async()=>{
 for(const [id,model] of profiles)assert.equal(await complete(id,model,valid(id)),'{}');
});
test('PR2 null and non-object envelopes fail as typed 502',async()=>{
 for(const [id,model] of profiles)for(const value of [null,[],42,'text'])await assert.rejects(complete(id,model,value),is502);
});
test('PR3 explicit errors in HTTP 200 never yield content or replay',async()=>{
 for(const [id,model] of profiles)await assert.rejects(complete(id,model,{...valid(id),error:{code:429,message:'synthetic'}}),is502);
});
test('PR4 truncated local completion cannot apply a seemingly valid JSON',async()=>{
 await assert.rejects(complete('local','qwen2.5:7b',{...valid('local'),done_reason:'length'}),is502);
});
test('PR5 unsupported explicit finish reasons cannot apply content',async()=>{
 for(const [id,model] of profiles.filter(([id])=>['llamacpp','groq','openrouter'].includes(id)))for(const finish_reason of ['length','content_filter','tool_calls','error'])await assert.rejects(complete(id,model,{choices:[{message:{content:'{}'},finish_reason}]}),is502);
});
test('PR6 oversized streamed body cancels on every adapter',async()=>{
 for(const [id,model] of profiles){let cancelled=false;const provider=createProvider(config(id,model),async()=>new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array(600000));},cancel(){cancelled=true;}})));await assert.rejects(provider.complete('fixture',AbortSignal.timeout(1000)),is502);assert.equal(cancelled,true);}
});
test('PR7 only HTTP 429 defers, and cancels body',async()=>{
 for(const [id,model] of profiles){let cancelled=false;const provider=createProvider(config(id,model),async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:429,headers:{'Retry-After':'120'}}));await assert.rejects(provider.complete('fixture',AbortSignal.timeout(1000)),e=>e instanceof QuotaDeferral&&e.nextEligibleAt>=Date.now()+119000);assert.equal(cancelled,true);}
});
test('PR8 stalled response abort remains cancellation not retry-safe failure',async()=>{
 for(const [id,model] of profiles){let cancelled=false;const controller=new AbortController();const provider=createProvider(config(id,model),async()=>new Response(new ReadableStream({pull(){controller.abort();},cancel(){cancelled=true;}})));await assert.rejects(provider.complete('fixture',controller.signal),{name:'AbortError'});assert.equal(cancelled,true);}
});
test('PR9 catalog and key metadata refuse oversized bodies',async()=>{
 let cancels=0;const transport=async()=>new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array(1024*1024));},cancel(){cancels++;}}));const provider=createProvider(config('openrouter','example/model:free'),transport);await assert.rejects(provider.eligible(),e=>e instanceof ProviderError&&e.status===503);await assert.rejects(openRouterKeyStatus('synthetic',transport),/troppo grande/);assert.equal(cancels,2);
});
