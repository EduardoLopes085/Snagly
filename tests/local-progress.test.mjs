import assert from 'node:assert/strict';
import {test} from 'node:test';
import {describeLocalProgress} from '../src/local-progress.ts';
import {validDirectYouTubeUrl,validLocalRequest} from '../src/local-types.ts';
test('progress distinguishes transfer, estimates and processing without declaring a finished download',()=>{
  const info=describeLocalProgress({stage:'downloading',bytes:1048576,total:2097152,estimated:true,speed:1048576});
  assert.match(info.text,/aprox\. 2 MiB/);assert.match(info.text,/1 MiB\/s/);
  assert.equal(describeLocalProgress({stage:'processing'}).stage,'processing');
  assert.equal(describeLocalProgress({stage:'downloading',bytes:NaN}),undefined);
  assert.equal(describeLocalProgress({stage:'selected',height:4320}),undefined);
  assert.equal(describeLocalProgress({stage:'unknown',bytes:1}),undefined);
});
test('direct handoff accepts only the YouTube video endpoint and known transport choices',()=>{
  assert.ok(validDirectYouTubeUrl('https://rr1.googlevideo.com/videoplayback?token=keep'));
  for(const url of ['https://evil.googlevideo.com.evil/a','http://rr1.googlevideo.com/videoplayback','https://rr1.googlevideo.com/private','https://user@rr1.googlevideo.com/videoplayback'])assert.equal(validDirectYouTubeUrl(url),false);
  assert.equal(validLocalRequest({id:'12345678-1234-1234-1234-123456789abc',videoId:'aqz-KE-bpKQ',height:720,fps:60,sourceTab:1,transport:'shell'}),false);
});
