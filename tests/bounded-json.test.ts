import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {boundedJson, discardResponse} from '../server/boundedJson.ts';
const encode = (s: string) => new TextEncoder().encode(s);
test('BJ1 exact UTF-8 byte boundary, split multibyte', async () => {
  const bytes = encode('{"s":"🍄"}');
  const r = new Response(new ReadableStream({start(c) { for (const b of bytes) c.enqueue(Uint8Array.of(b)); c.close(); }}));
  assert.deepEqual(await boundedJson(r, bytes.length), {s:'🍄'});
});
test('BJ2 overflow cancels before reading full stream', async () => {
  let cancelled = false, pulls = 0;
  const r = new Response(new ReadableStream({pull(c) { pulls++; c.enqueue(encode('1234')); },cancel() {cancelled = true;}}));
  await assert.rejects(boundedJson(r, 8), /troppo grande/);
  assert.equal(cancelled,true); assert.ok(pulls <= 4);
});
test('BJ3 malformed UTF-8 and JSON are rejected', async () => {
  await assert.rejects(boundedJson(new Response(Uint8Array.of(0xff)), 8));
  await assert.rejects(boundedJson(new Response('{'), 8));
});
test('BJ4 abort during stalled body cancels and rejects', async () => {
  let cancelled = false;
  const r = new Response(new ReadableStream({cancel() {cancelled = true;}}));
  const controller = new AbortController();
  const pending = boundedJson(r, 8, controller.signal);
  controller.abort();
  await assert.rejects(pending, {name:'AbortError'}); assert.equal(cancelled,true);
});
test('BJ5 pre-aborted and rejected HTTP bodies are cancelled', async () => {
  let cancellations = 0;
  const stream = () => new ReadableStream({cancel() {cancellations++;}});
  const controller = new AbortController(); controller.abort();
  await assert.rejects(boundedJson(new Response(stream()), 8, controller.signal), {name:'AbortError'});
  discardResponse(new Response(stream(),{status:429})); assert.equal(cancellations,2);
});
test('BJ6 real loopback HTTP with chunked response rejects overflow', async () => {
  const server = createServer((_req,res) => { res.writeHead(200,{'Content-Type':'application/json'}); res.write('1234'); res.end('56789'); });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  try { const address=server.address(); assert.ok(address && typeof address!=='string'); const r=await fetch(`http://127.0.0.1:${address.port}`); await assert.rejects(boundedJson(r,8), /troppo grande/); }
  finally { server.closeAllConnections(); await new Promise<void>(r=>server.close(()=>r())); }
});
