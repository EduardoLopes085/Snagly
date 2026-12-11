import assert from 'node:assert/strict';
import {test} from 'node:test';
import {interleavePackets} from '../src/stream-packets.ts';
import {checkStreamBudget} from '../src/stream-budget.ts';

test('muxing keeps at most one pending packet per track instead of running audio ahead',async()=>{
  let produced=0,consumed=0,peak=0;
  const track=async function*(step){for(let timestamp=0;timestamp<10;timestamp+=step){produced++;peak=Math.max(peak,produced-consumed);yield {timestamp};}};
  let previous=-1;
  for await(const {packet}of interleavePackets([track(0.1),track(1)])){
    assert.ok(packet.timestamp>=previous);previous=packet.timestamp;consumed++;
  }
  assert.equal(produced,consumed);assert.ok(peak<=2);
});

test('muxing releases both packet iterators when the consumer cancels',async()=>{
  let closed=0;
  const track=async function*(){try{for(let timestamp=0;timestamp<100;timestamp++)yield {timestamp};}finally{closed++;}};
  for await(const _ of interleavePackets([track(),track()]))break;
  assert.equal(closed,2);
});

test('muxing signals an ended track immediately so the remaining track cannot accumulate in the muxer',async()=>{
  let videoProduced=0,audioEndedAt;
  const audio=async function*(){yield {timestamp:0};};
  const video=async function*(){for(let timestamp=0;timestamp<100;timestamp++){videoProduced++;yield {timestamp};}};
  for await(const _ of interleavePackets([audio(),video()],index=>{if(index===0)audioEndedAt=videoProduced;})){}
  assert.ok(audioEndedAt<=2);assert.equal(videoProduced,100);
});

const spec={kind:'sabr',scope:'YouTube',maxHeight:2160,filename:'video.mp4',videoItag:315,sabr:{formats:[
  {itag:315,height:2160,qualityLabel:'2160p60',fps:60,mimeType:'video/webm; codecs="vp9"',contentLength:String(2*1024**3)},
  {itag:140,mimeType:'audio/mp4; codecs="mp4a.40.2"',bitrate:128000,approxDurationMs:'1200000'},
]}};
test('large 4K downloads can exceed 1 GiB with adequate disk quota and reject insufficient space early',()=>{
  assert.ok(checkStreamBudget(spec,{quota:8*1024**3,usage:0})>2*1024**3);
  assert.throws(()=>checkStreamBudget(spec,{quota:1024**3,usage:0}),/espaço temporário/);
  assert.throws(()=>checkStreamBudget(spec,{quota:3*1024**3,usage:0}),/espaço temporário/); // Include independent SABR input buffers and the output.
  const excessive=structuredClone(spec);excessive.sabr.formats[0].contentLength=String(17*1024**3);
  assert.throws(()=>checkStreamBudget(excessive),/16 GB/);
  assert.throws(()=>checkStreamBudget({...spec,audio:{bitrate:128,sampleRate:44100},sabr:{formats:[{mimeType:'audio/mp4',contentLength:String(70*1024**2)}]}}),/64 MB/);
});
