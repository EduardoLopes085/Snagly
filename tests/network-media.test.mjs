import assert from 'node:assert/strict';
import {test} from 'node:test';
import {NetworkMediaIndex,classifyNetworkMedia} from '../src/network-media.ts';
const url=id=>`https://video.twimg.com/ext_tw_video/${id}/pu/vid/avc1/320x180/v.mp4?token=keep`;
const a='1234567890123',b='9876543210987';
test('network discovery preserves selected media, signed URLs, frame and document scope',()=>{
  const index=new NetworkMediaIndex();
  const entry={url:url(a),mime:'video/mp4',tabId:1,frameId:0,documentId:'current',origin:'https://x.com'};
  index.add(entry);index.add({...entry,url:url(b)});index.add(entry);
  const q={tabId:1,pageUrl:'https://x.com/user/status/111',frameId:0,documentId:'current',urls:[],mediaIds:[a]};
  assert.deepEqual(index.lookup(q).map(i=>i.url),[url(a)]);
  for(const changes of [{tabId:2},{frameId:1},{documentId:'old'},{mediaIds:[]},{pageUrl:'https://www.instagram.com/'}])assert.equal(index.lookup({...q,...changes}).length,0);
  index.add({...entry,url:'https://evil.test/v.mp4'});assert.equal(index.lookup(q).length,1);
  index.clear(1);assert.equal(index.lookup(q).length,0);
});
test('network metadata expires and never treats an adaptive segment as a complete MP4',()=>{
  let now=0;const index=new NetworkMediaIndex(()=>now);
  index.add({url:url(a),mime:'video/mp4',tabId:1,frameId:0,origin:'https://x.com'});
  const q={tabId:1,pageUrl:'https://x.com/',frameId:0,urls:[url(a)],mediaIds:[]};
  now=10*60*1000+1;assert.equal(index.lookup(q).length,0);
  assert.equal(classifyNetworkMedia('https://cdn.test/seg.m4s','video/mp4'),undefined);
  assert.equal(classifyNetworkMedia('https://cdn.test/no-extension','video/mp4'),undefined);
  assert.equal(classifyNetworkMedia('https://cdn.test/playlist','application/vnd.apple.mpegurl'),'hls');
  assert.equal(classifyNetworkMedia('https://cdn.test/video.mpd','application/dash+xml'),'dash');
});
