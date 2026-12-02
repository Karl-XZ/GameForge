import test from 'node:test';
import assert from 'node:assert/strict';
import {generationEvents} from '../src/lib/generationStream';

function body(parts:string[]) {
  return new ReadableStream<Uint8Array>({start(controller){for(const part of parts)controller.enqueue(new TextEncoder().encode(part));controller.close();}});
}
async function collect(stream:ReadableStream<Uint8Array>) {
  const events=[];for await(const event of generationEvents(stream))events.push(event);return events;
}
test('generation accepts fragmented events and a terminal line without a newline',async()=>{
  const events=await collect(body(['{"type":"lo','g","message":"进行中"}\n{"type":"result","result":{"ok":true,"gameId":"a"}}']));
  assert.equal(events.length,2);assert.equal(events[1].result.gameId,'a');
});
test('generation EOF without a successful result is reported as a failure',async()=>{
  await assert.rejects(()=>collect(body(['{"type":"log","message":"waiting"}\n'])),/before.*result/i);
});
test('generation rejects malformed, fatal and unsuccessful terminal events',async()=>{
  for(const line of ['{bad','{"type":"fatal","error":"quota"}','{"type":"result","result":{"ok":false}}'])await assert.rejects(()=>collect(body([line])));
});
test('generation cancels the reader after its first successful terminal event',async()=>{
  let cancelled=false;
  const stream=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new TextEncoder().encode('{"type":"result","result":{"ok":true,"gameId":"a"}}\n{"type":"result","result":{"ok":true,"gameId":"b"}}\n'));},cancel(){cancelled=true;}});
  assert.equal((await collect(stream)).length,1);assert(cancelled);assert(!stream.locked);
});
