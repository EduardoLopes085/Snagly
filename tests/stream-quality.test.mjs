import assert from 'node:assert/strict';
import {test} from 'node:test';
import {STREAM_HEIGHTS,sabrVideoChoices,selectSabrVideo} from '../src/stream-quality.ts';
import {validStreamSpec} from '../src/stream-types.ts';

const format=(itag,height,fps=30,codec='avc1.640028',container='mp4')=>({itag,height,width:height*16/9,fps,mimeType:`video/${container}; codecs="${codec}"`,qualityLabel:height+'p'});
const formats=[format(1,144),format(2,240),format(3,360),format(4,480),format(5,720),format(6,1080),
  format(7,1080,60),format(8,1440,60,'vp9','webm'),format(9,2160,60,'av01.0.13M.08')];

test('SABR offers available resolutions from 144p to 4K with distinct 30 and 60 fps choices',()=>{
  const choices=sabrVideoChoices(formats);
  assert.deepEqual([...new Set(choices.map(f=>f.height))],STREAM_HEIGHTS);
  assert.equal(choices.filter(f=>f.height===1080).length,2);
  assert.equal(choices.at(-1).label,'2160p · 60 fps · 4K');
  assert.equal(selectSabrVideo(formats,2160).itag,9);
  assert.equal(selectSabrVideo(formats,1080).itag,7);
  assert.equal(selectSabrVideo(formats,1080,6).fps,30);
  assert.equal(selectSabrVideo(formats,1440,8).codec,'vp9');
});

test('SABR exact quality never silently falls back or upscales and prefers H.264 at equal quality',()=>{
  const choices=sabrVideoChoices([...formats,format(10,1080,60,'vp09.00.40.08','webm'),format(11,1080,60,'av01.0.08M.08')]);
  assert.equal(choices.find(f=>f.height===1080&&f.fps===60).itag,7);
  assert.equal(selectSabrVideo(formats,720,9),undefined);
  assert.equal(selectSabrVideo(formats,2160,999),undefined);
  assert.equal(selectSabrVideo([format(1,360)],144),undefined);
  assert.equal(selectSabrVideo([format(1,360)],720).height,360);
  // YouTube's quality label is the nominal resolution for portrait video.
  assert.equal(selectSabrVideo([{...format(1,144),height:256,width:144}],144).height,144);
});

test('SABR excludes protected, HDR, unsupported and malformed video choices',()=>{
  assert.deepEqual(sabrVideoChoices([
    null,{},format(1,4320),format(2,2160,120),format(3,720,30,'hvc1.1.6.L120'),
    {...format(4,720),drmFamilies:['widevine']},{...format(5,720),qualityLabel:'720p HDR'},
    {...format(6,720),colorInfo:{transferCharacteristics:'COLOR_TRANSFER_CHARACTERISTICS_SMPTEST2084'}},
    {...format(7,720),fps:NaN},{...format(8,720),itag:-1},
  ]),[]);
});

test('stream jobs validate the exact advertised quality across context boundaries',()=>{
  const spec={kind:'sabr',scope:'YouTube',filename:'video.mp4',maxHeight:2160,videoItag:9,
    sabr:{videoId:'aqz-KE-bpKQ',url:'https://rr1.googlevideo.com/videoplayback?sabr=1',ustreamerConfig:'AQ==',formats}};
  assert.equal(validStreamSpec(spec),true);
  for(const height of STREAM_HEIGHTS)assert.equal(validStreamSpec({...spec,maxHeight:height,videoItag:undefined}),true);
  for(const change of [{videoItag:999},{videoItag:'9'},{maxHeight:1080},{audio:{bitrate:128,sampleRate:44100}},{kind:'hls',url:'https://rr1.googlevideo.com/playlist.m3u8'}])assert.equal(validStreamSpec({...spec,...change}),false);
});
