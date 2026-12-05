import assert from 'node:assert/strict';
import {test} from 'node:test';
import {streamUrl,validStreamSpec} from '../src/stream-types.ts';
import {streamFetch,checkHlsPlaylist} from '../src/stream-network.ts';
import {mergeNativeSabr} from '../src/sabr-context.ts';
import {BinaryWriter,BinaryReader} from '@bufbuild/protobuf/wire';
const url='https://video.twimg.com/stream/vod.m3u8';
const vod='#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\npart.ts\n#EXT-X-ENDLIST\n';

test('streaming scopes reject foreign hosts, user info and non-HTTPS URLs',()=>{
  assert.equal(streamUrl(url,'X'),url);
  for(const raw of ['https://video.twimg.com.evil.test/a','https://localhost/a','https://user:pass@video.twimg.com/a','http://video.twimg.com/a','https://video.twimg.com:8080/a'])assert.equal(streamUrl(raw,'X'),undefined);
  assert.equal(streamUrl('https://scontent.cdninstagram.com/a','Facebook'),undefined);
  assert.equal(streamUrl('https://rr1.googlevideo.com/videoplayback','YouTube'),'https://rr1.googlevideo.com/videoplayback');
  assert.equal(validStreamSpec({kind:'hls',scope:'X',url,maxHeight:720,filename:'video.mp4'}),true);
  for(const extra of [{filename:'../video.mp4'},{maxHeight:9999},{scope:'untrusted'},{audio:{bitrate:1,sampleRate:1}}])assert.equal(validStreamSpec({kind:'hls',scope:'X',url,maxHeight:720,filename:'video.mp4',...extra}),false);
});

test('HLS rejects protected playlists and unbounded live streams before fetching segments or keys',()=>{
  assert.doesNotThrow(()=>checkHlsPlaylist(vod));
  assert.doesNotThrow(()=>checkHlsPlaylist(vod.replace('#EXTINF:','#EXT-X-KEY:METHOD=NONE\n#EXTINF:')));
  for(const line of ['#EXT-X-KEY:METHOD=AES-128,URI="key"','  #EXT-X-KEY:URI="key",METHOD=SAMPLE-AES','#EXT-X-SESSION-KEY:KEYFORMAT="widevine",METHOD=SAMPLE-AES'])assert.throws(()=>checkHlsPlaylist(vod+line),/criptografado/);
  assert.throws(()=>checkHlsPlaylist(vod.replace('#EXT-X-ENDLIST','')),/ao vivo/);
  assert.throws(()=>checkHlsPlaylist(vod+'#EXT-X-PART:URI="a"'),/baixa latência/);
});

test('streaming network fixes credentials and redirect policy, and validates each URL',async()=>{
  let calls=0;
  const get=streamFetch('X',new AbortController().signal,()=>{},async(request,options)=>{
    calls++;assert.equal(request,url);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');return new Response(vod,{headers:{'Content-Type':'application/vnd.apple.mpegurl'}});
  });
  await assert.rejects(()=>get('https://localhost/private'),/não permitido/);
  assert.equal(await(await get(url,{credentials:'include',redirect:'follow'})).text(),vod);
  assert.equal(calls,1);
});

test('HLS protection checks also cover opaque URLs and split network chunks',async()=>{
  const encrypted=new TextEncoder().encode(vod+'#EXT-X-KEY:METHOD=AES-128,URI="key"');
  const response=new Response(new ReadableStream({start(c){c.enqueue(encrypted.slice(0,2));c.enqueue(encrypted.slice(2));c.close();}}),{headers:{'Content-Type':'application/octet-stream'}});
  const get=streamFetch('X',new AbortController().signal,()=>{},async()=>response);
  await assert.rejects(()=>get('https://video.twimg.com/opaque'),/criptografado/);
});

test('streaming limits the size of one response and cancels its reader',async()=>{
  let cancelled=false;
  const chunk=new Uint8Array(1024*1024);
  const body=new ReadableStream({pull(c){c.enqueue(chunk);},cancel(){cancelled=true;}});
  const get=streamFetch('X',new AbortController().signal,()=>{},async()=>new Response(body));
  const response=await get('https://video.twimg.com/segment.bin');
  const reader=response.body.getReader();
  await assert.rejects(async()=>{while(!(await reader.read()).done){}},/64 MB/);
  assert.equal(cancelled,true);
});

test('streaming cancellation stops before network access',async()=>{
  const controller=new AbortController();controller.abort();let calls=0;
  const get=streamFetch('X',controller.signal,()=>{},async()=>{calls++;return new Response('');});
  await assert.rejects(()=>get(url),{name:'AbortError'});assert.equal(calls,0);
});

test('SABR preserves opaque native attestation fields while updating playback state',()=>{
  const nativeContext=new BinaryWriter().tag(1,2).bytes(new Uint8Array([1,2])).tag(2,2).bytes(new Uint8Array([3,4])).tag(50,2).string('opaque-native-field').finish();
  const newContext=new BinaryWriter().tag(1,2).bytes(new Uint8Array([9])).tag(3,2).bytes(new Uint8Array([5,6])).finish();
  const original=new BinaryWriter().tag(19,2).bytes(nativeContext).tag(3,2).bytes(new Uint8Array([1,2,3])).tag(51,0).uint32(99).finish();
  const generated=new BinaryWriter().tag(19,2).bytes(newContext).tag(17,2).bytes(new Uint8Array([7,8])).finish();
  const result=mergeNativeSabr(generated,original);
  const reader=new BinaryReader(result);let context;const fields=[];
  while(reader.pos<reader.len){const[n,w]=reader.tag();fields.push(n);if(n===19)context=reader.bytes();else reader.skip(w);}
  assert.deepEqual(fields,[19,17,51]); // No stale native buffered ranges.
  const nested=new BinaryReader(context);const values=new Map();
  while(nested.pos<nested.len){const[n,w]=nested.tag();values.set(n,w===2?nested.bytes():nested.skip(w));}
  assert.deepEqual([...values.get(1)],[1,2]);
  assert.deepEqual([...values.get(2)],[3,4]);
  assert.deepEqual([...values.get(3)],[5,6]);
  assert.equal(new TextDecoder().decode(values.get(50)),'opaque-native-field');
  assert.throws(()=>mergeNativeSabr(new Uint8Array(131073),original),/grande demais/);
});
