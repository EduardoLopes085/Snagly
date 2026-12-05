import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spoolStream} from '../src/stream-spool.ts';

function file(partial=false){
  let bytes=new Uint8Array(4*1024*1024),closed=0,recycled=0;
  return {
    read(target,{at}){const count=partial?Math.min(97,target.length):target.length;target.set(bytes.subarray(at,at+count));return count;},
    write(source,{at}){const count=partial?Math.min(113,source.length):source.length;if(at+count>bytes.length){const next=new Uint8Array(Math.max(bytes.length*2,at+count));next.set(bytes);bytes=next;}bytes.set(source.subarray(0,count),at);return count;},
    truncate(size){recycled++;bytes.fill(0,size);},close(){closed++;},get closed(){return closed;},get recycled(){return recycled;},
  };
}

test('disk buffering drains the producer even when the media consumer is waiting for another track',async()=>{
  const storage=file();let produced=0;
  const source=new ReadableStream({pull(c){if(produced===8){c.close();return;}c.enqueue(new Uint8Array(1024*1024).fill(++produced));}});
  const spool=spoolStream(source,storage,new AbortController().signal);
  await spool.done;assert.equal(produced,8);
  const reader=spool.stream.getReader();let offset=0;
  while(true){const {value,done}=await reader.read();if(done)break;assert.ok(value.length<=256*1024);assert.ok(value.every(byte=>byte===Math.floor(offset/(1024*1024))+1));offset+=value.length;}
  assert.equal(offset,8*1024*1024);assert.equal(storage.closed,1);
});

test('disk buffering handles partial disk reads and writes without losing bytes',async()=>{
  const storage=file(true);const expected=Uint8Array.from({length:300000},(_,i)=>i%251);
  const source=new ReadableStream({start(c){c.enqueue(expected);c.close();}});
  const spool=spoolStream(source,storage,new AbortController().signal);
  const actual=new Uint8Array(await new Response(spool.stream).arrayBuffer());
  assert.deepEqual(actual,expected);assert.equal(storage.closed,1);
});

test('cancelling disk buffering releases the upstream reader and the exclusive file handle',async()=>{
  const storage=file();let cancelled=false;const abort=new AbortController();
  const source=new ReadableStream({cancel(){cancelled=true;}});
  const spool=spoolStream(source,storage,abort.signal);const reader=spool.stream.getReader();
  const pending=reader.read();abort.abort();await assert.rejects(pending,{name:'AbortError'});
  await spool.done;spool.dispose();assert.equal(storage.closed,1);assert.equal(cancelled,true);
});

test('disk write errors propagate without being mislabeled as a network failure',async()=>{
  const storage=file();storage.write=()=>{throw new DOMException('Disk full','QuotaExceededError');};
  const source=new ReadableStream({start(c){c.enqueue(new Uint8Array([1]));c.close();}});
  const spool=spoolStream(source,storage,new AbortController().signal);
  await assert.rejects(()=>new Response(spool.stream).arrayBuffer(),{name:'QuotaExceededError'});
  await spool.done;assert.equal(storage.closed,1);
});

test('consumed disk buffers are recycled during a transfer without losing the following bytes',async()=>{
  let producer;const storage=file();
  const source=new ReadableStream({start(c){producer=c;}});
  const spool=spoolStream(source,storage,new AbortController().signal);const reader=spool.stream.getReader();
  for(let index=1;index<=18;index++){
    producer.enqueue(new Uint8Array(1024*1024).fill(index));
    let read=0;
    while(read<1024*1024){const {value}=await reader.read();assert.equal(value[0],index);assert.equal(value.at(-1),index);read+=value.length;}
  }
  producer.close();assert.equal((await reader.read()).done,true);await spool.done;
  assert.ok(storage.recycled>=1);assert.equal(storage.closed,1);
});
