import assert from 'node:assert/strict';
import {test} from 'node:test';
import {describeSabrError,StreamFailure} from '../src/stream-errors.ts';
import {streamFetch} from '../src/stream-network.ts';
import {setImmediate} from 'node:timers/promises';

test('SABR failures retain actionable categories instead of blaming playback for every error',()=>{
  const cases=[['Stream protection attestation rejected','session'],['Streaming data reload requested but no handler was found','reload'],
    ['Server returned 403 Forbidden','access'],['Server returned 429 Too Many Requests','rate-limit'],['Server returned 503 Unavailable','network'],
    ['Stream stalled 3 times. Aborting','network'],['SABR Error: sabr.no_audio_selected - 2','format'],['unexpected protobuf','protocol']];
  for(const [message,code]of cases){const error=describeSabrError(new Error(message));assert.equal(error.code,code);assert.doesNotMatch(error.message,/Reproduza/);}
  const own=new StreamFailure('reload','Não foi possível renovar a sessão.');assert.equal(describeSabrError(own),own);
  assert.equal(describeSabrError(new Error('Stream stalled 3 times')).detail,'no-segments');
  assert.equal(describeSabrError(new Error('Server returned 503 Unavailable')).detail,'upstream-http');
  assert.equal(describeSabrError(new Error('O transporte SABR foi interrompido.')).detail,'bridge-interrupted');
});

test('SABR user errors never expose server exception text or signed URLs',()=>{
  const secret='https://rr1.googlevideo.com/videoplayback?token=do-not-expose';
  for(const message of ['failed to fetch '+secret,'reload failed '+secret,'SABR Error: '+secret,secret])assert.ok(!describeSabrError(new Error(message)).message.includes(secret));
});

test('SABR delivers expired HTTP status to its renewal handler and cancels unread error bodies',async()=>{
  let cancelled=0;
  const fetcher=async()=>new Response(new ReadableStream({cancel(){cancelled++;}}),{status:403});
  const get=streamFetch('YouTube',new AbortController().signal,()=>{},fetcher,true);
  const response=await get('https://rr1.googlevideo.com/videoplayback?expire=1');
  assert.equal(response.status,403);assert.equal(cancelled,1);assert.equal(response.body,null);
  const normal=streamFetch('YouTube',new AbortController().signal,()=>{},fetcher);
  await assert.rejects(()=>normal('https://rr1.googlevideo.com/videoplayback'),/servidor recusou/);
  assert.equal(cancelled,2);
});

test('streaming timeout measures inactivity rather than total duration of a healthy response',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let server;let requestSignal;
  const get=streamFetch('YouTube',new AbortController().signal,()=>{},async(_url,options)=>{
    requestSignal=options.signal;
    return new Response(new ReadableStream({start(c){server=c;c.enqueue(new Uint8Array(64));requestSignal.addEventListener('abort',()=>c.error(requestSignal.reason),{once:true});}}));
  },true);
  const response=await get('https://rr1.googlevideo.com/videoplayback');
  const reader=response.body.getReader();await reader.read();
  for(let i=0;i<3;i++){
    const next=reader.read();await setImmediate();t.mock.timers.tick(59000);
    assert.equal(requestSignal.aborted,false);server.enqueue(new Uint8Array(64));assert.equal((await next).value.length,64);
  }
  // More than 60 seconds elapsed in total, but every chunk arrived in time.
  const stalled=assert.rejects(reader.read(),error=>error.code==='network'&&error.detail==='request-timeout');
  await setImmediate();t.mock.timers.tick(60001);await stalled;assert.equal(requestSignal.aborted,true);
});
