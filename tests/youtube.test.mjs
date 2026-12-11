import assert from 'node:assert/strict';
import {test} from 'node:test';
import {youtubeVideoId, youtubePlayerRequest} from '../src/youtube-target.ts';
import {lookupYouTube,youtubeFormats,youtubeMediaUrl,mergeYouTubeResults} from '../src/youtube.ts';

const id = 'aqz-KE-bpKQ';
const video = 'https://rr1---sn-test.googlevideo.com/videoplayback?id=media&itag=18';
const audio = video.replace('itag=18','itag=140');
const format = (url=video) => ({itag:18,url,mimeType:'video/mp4; codecs="avc1.42001E, mp4a.40.2"',height:360,width:640,qualityLabel:'360p',audioQuality:'AUDIO_QUALITY_LOW'});
const response = (formats=[format()],adaptiveFormats=[]) => ({playabilityStatus:{status:'OK'},videoDetails:{videoId:id,title:'Example'},streamingData:{formats,adaptiveFormats}});

test('YouTube recognizes watch, Shorts, live, embed and short links without trusting foreign hosts',() => {
  for (const url of ['https://www.youtube.com/watch?v='+id+'&list=unrelated','https://m.youtube.com/shorts/'+id,'https://www.youtube.com/live/'+id,'https://www.youtube.com/embed/'+id,'https://youtu.be/'+id]) assert.equal(youtubeVideoId(url),id);
  for (const url of ['http://www.youtube.com/watch?v='+id,'https://youtube.com.evil.test/watch?v='+id,'https://user@youtube.com/watch?v='+id,'https://www.youtube.com/watch?v=wrong','https://www.youtube.com/']) assert.equal(youtubeVideoId(url),undefined);
});

test('YouTube offers only complete MP4 with audio and keeps a separate audio source for MP3',() => {
  const result = youtubeFormats(response([format(),format()], [
    {itag:137,url:video.replace('itag=18','itag=137'),mimeType:'video/mp4',height:1080,qualityLabel:'1080p'},
    {itag:140,url:audio,mimeType:'audio/mp4',audioQuality:'AUDIO_QUALITY_MEDIUM',bitrate:128000},
  ]),id);
  assert.equal(result.status,'ok');
  assert.equal(result.videos.length,1);
  assert.equal(result.videos[0].quality,'360p');
  assert.equal(result.audioUrl,audio);
});

test('YouTube rejects foreign origins, partial sources, unresolved challenges and DRM',() => {
  for (const url of [video.replace('.googlevideo.com','.googlevideo.com.evil.test'),video+'&range=0-100',video+'&n=unprocessed',video.replace('/videoplayback','/other'),video.replace('https:','http:')]) assert.equal(youtubeMediaUrl(url),undefined);
  for (const extra of [{signatureCipher:'pending'},{cipher:'pending'},{drmFamilies:['WIDEVINE']},{drmTrackType:'DRM_TRACK_TYPE_WIDEVINE'},{type:'FORMAT_STREAM_TYPE_OTF'}]) assert.equal(youtubeFormats(response([{...format(),...extra}]),id).videos.length,0);
  assert.equal(youtubeFormats(response(), 'differentId').videos.length,0);
  const live = response();live.videoDetails.isLiveContent=true;
  assert.equal(youtubeFormats(live,id).status,'live');
});

test('youtubei.js builds one browser player request without fetching or evaluating remote player scripts',async () => {
  let calls=0;
  const result = await lookupYouTube(id,async body => {
    calls++;
    const payload = JSON.parse(body);
    assert.equal(payload.videoId,id);
    assert.equal(payload.context.client.clientName,'WEB');
    assert.equal(payload.playbackContext.contentPlaybackContext.signatureTimestamp,undefined);
    return JSON.stringify(response());
  });
  assert.equal(calls,1);
  assert.equal(result.videos[0].url,video);
});

test('YouTube same-origin transport enforces identity, credentials, body limits and response size',async t => {
  const pageUrl = 'https://www.youtube.com/watch?v='+id;
  globalThis.location = new URL(pageUrl);
  t.after(() => {delete globalThis.location;});
  let calls=0;
  let oversized=false;
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls++;
    assert.equal(url,'/youtubei/v1/player?prettyPrint=false');
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.redirect,'error');
    return new Response(oversized?' '.repeat(2_000_001):JSON.stringify(response()),{headers:{'Content-Type':'application/json'}});
  });
  const body=JSON.stringify({videoId:id,context:{client:{clientName:'WEB'}}});
  assert.ok(await youtubePlayerRequest(pageUrl,id,body));
  assert.equal(await youtubePlayerRequest(pageUrl+'x',id,body),undefined);
  assert.equal(await youtubePlayerRequest(pageUrl,id,body.replace(id,'otherVideo1')),undefined);
  assert.equal(await youtubePlayerRequest(pageUrl,id,' '.repeat(64001)),undefined);
  assert.equal(calls,1);
  oversized=true;
  assert.equal(await youtubePlayerRequest(pageUrl,id,body),undefined);
});

test('YouTube separates real access restrictions from SABR, player transforms and client errors',() => {
  const sabr=response([],[{itag:137,mimeType:'video/mp4',qualityLabel:'1080p'}]);
  sabr.streamingData.serverAbrStreamingUrl='present';
  assert.equal(youtubeFormats(sabr,id).status,'adaptive-stream');
  assert.equal(youtubeFormats(response([format(video+'&n=pending')]),id).status,'player-challenge');
  assert.equal(youtubeFormats(response([{...format(),signatureCipher:'pending'}]),id).status,'player-challenge');
  assert.equal(youtubeFormats({playabilityStatus:{status:'ERROR'}},id).status,'client-error');
  assert.equal(youtubeFormats({playabilityStatus:{status:'UNPLAYABLE'}},id).status,'unavailable');
  assert.equal(youtubeFormats({playabilityStatus:{status:'LOGIN_REQUIRED'}},id).status,'restricted');
  const rejected=youtubeFormats({playabilityStatus:{status:'LOGIN_REQUIRED'}},id);
  assert.equal(mergeYouTubeResults(youtubeFormats(sabr,id),rejected).status,'adaptive-stream');
  assert.equal(mergeYouTubeResults(youtubeFormats(response([]),id),rejected).status,'unavailable');
  assert.equal(mergeYouTubeResults(rejected,youtubeFormats(response(),id)).status,'restricted');
});

test('YouTube transport reuses bounded browser context only on the same YouTube origin',async t => {
  const pageUrl='https://www.youtube.com/watch?v='+id;
  globalThis.location=new URL(pageUrl);
  const visitor='browser-visitor';
  globalThis.ytcfg={get:key => key==='STS'?21000:key==='INNERTUBE_CONTEXT'?{
    client:{clientName:'WEB',clientVersion:'2.20261203.00.00',visitorData:visitor,secretCookie:'must-not-copy'},
    user:{enableSafetyMode:true},
  }:undefined};
  t.after(()=>{delete globalThis.location;delete globalThis.ytcfg;});
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls++;
    assert.equal(url,'/youtubei/v1/player?prettyPrint=false');
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.headers['X-Youtube-Client-Name'],'1');
    assert.equal(options.headers['X-Youtube-Client-Version'],'2.20261203.00.00');
    assert.equal(options.headers['X-Goog-Visitor-Id'],visitor);
    const sent=JSON.parse(options.body);
    assert.equal(sent.context.client.visitorData,visitor);
    assert.equal(sent.context.client.secretCookie,undefined);
    assert.equal(sent.context.user.enableSafetyMode,true);
    assert.equal(sent.playbackContext.contentPlaybackContext.signatureTimestamp,21000);
    return Response.json(response());
  });
  const body=JSON.stringify({videoId:id,context:{client:{clientName:'WEB',visitorData:'random'}}});
  const result=await youtubePlayerRequest(pageUrl,id,body);
  assert.equal(JSON.parse(result).videoDetails.videoId,id);
  assert.equal(await youtubePlayerRequest(pageUrl,id,body.replace('WEB','ANDROID_VR')),undefined);
  assert.equal(calls,1);
});

test('YouTube renewal forwards the bounded reload context to the same WEB player endpoint',async()=>{
  let calls=0;
  await lookupYouTube(id,async body=>{
    calls++;const payload=JSON.parse(body);
    assert.equal(payload.videoId,id);
    assert.equal(payload.context.client.clientName,'WEB');
    assert.equal(payload.playbackContext.reloadPlaybackContext.reloadPlaybackParams.token,'reload-token');
    return JSON.stringify(response());
  },'reload-token');
  await assert.rejects(()=>lookupYouTube(id,async()=>{calls++;},'x'.repeat(16385)),/renovação/);
  assert.equal(calls,1);
});
