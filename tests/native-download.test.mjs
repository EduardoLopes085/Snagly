import assert from 'node:assert/strict';
import {test} from 'node:test';
import {nativeDownloadAccepted,confirmNativeDownload} from '../src/native-download.ts';
import {validLocalRequest,validLocalUrl} from '../src/local-types.ts';
import {validDownloadRecord} from '../src/download-record.ts';

test('native handoff requires real bytes or a nonempty completed file, not just a download ID',async()=>{
  assert.equal(nativeDownloadAccepted({id:1,state:'in_progress',bytesReceived:0}),false);
  assert.equal(nativeDownloadAccepted({id:1,state:'interrupted',bytesReceived:100}),false);
  assert.equal(nativeDownloadAccepted({id:1,state:'complete',fileSize:0}),false);
  assert.equal(nativeDownloadAccepted({id:1,state:'in_progress',bytesReceived:1}),true);
  let calls=0;
  const accepted=await confirmNativeDownload(1,async()=>({id:1,state:'in_progress',bytesReceived:++calls===3?100:0}),async()=>{},4);
  assert.equal(accepted.confirmed,true);assert.equal(calls,3);
  await assert.rejects(()=>confirmNativeDownload(1,async()=>({id:1,state:'interrupted'}),async()=>{}),/interrompeu/);
  assert.equal((await confirmNativeDownload(1,async()=>({id:1,state:'in_progress',bytesReceived:0}),async()=>{},2)).confirmed,false);
});

test('the local companion accepts only bounded YouTube IDs, qualities and a keyed loopback endpoint',()=>{
  const request={id:'12345678-1234-1234-1234-123456789abc',videoId:'aqz-KE-bpKQ',height:2160,fps:60,sourceTab:1};
  assert.equal(validLocalRequest(request),true);
  for(const change of [{videoId:'file:///secret'},{height:4320},{fps:120},{sourceTab:-1},{audio:{bitrate:1,sampleRate:1}}])assert.equal(validLocalRequest({...request,...change}),false);
  const filename='YouTube-aqz-KE-bpKQ.mp4';const path='/'+ 'a'.repeat(64)+'/'+filename;
  assert.equal(validLocalUrl('http://127.0.0.1:23456'+path,filename),true);
  for(const host of ['http://localhost:23456','http://192.168.1.1:23456','http://127.0.0.1.evil.test:23456','https://127.0.0.1:23456','http://user:pass@127.0.0.1:23456'])assert.equal(validLocalUrl(host+path,filename),false);
  assert.equal(validLocalUrl('http://127.0.0.1:23456'+path+'?url=https://evil.test',filename),false);
});

test('download summaries validate identifiers, states and filenames before restoring the UI',()=>{
  const record={id:'12345678-1234-1234-1234-123456789abc',filename:'YouTube-aqz-KE-bpKQ.mp4',source:{tabId:1},phase:'error',text:'Download interrompido.',updated:Date.now()};
  assert.equal(validDownloadRecord(record),true);
  for(const change of [{filename:'../secret.mp4'},{phase:'unknown'},{source:{tabId:-1}},{downloadId:-1},{text:'x'.repeat(301)}])assert.equal(validDownloadRecord({...record,...change}),false);
});
