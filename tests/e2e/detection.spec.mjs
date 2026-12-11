import { test as base, expect, chromium } from "@playwright/test";
import { resolve, join,sep } from "node:path";
import {tmpdir} from 'node:os';
import { resolveMediaTarget } from "../../src/target.ts";
import {
  mountedMetaVariants,
  validatedInstagramVariants,
} from "../../src/instagram-player.ts";
import { mountedXVariants, validatedXVariants } from "../../src/x-player.ts";
import { scanSocialPost } from "../../src/social.ts";
import { createServer } from "node:http";
import { readFile,writeFile,cp,mkdtemp,rm } from "node:fs/promises";
import {VideoPlaybackAbrRequest,ReloadPlaybackContext} from 'googlevideo/protos';
import {Input,BufferSource,MP4,MP3,EncodedPacketSink} from 'mediabunny';
import {youtubeSabrPlayback} from '../../src/youtube-target.ts';
import {streamFixtureServer,qualityFixture,skewedSabrFixture} from './tls-fixture.mjs';
import {CompositeBuffer,UmpWriter} from 'googlevideo/ump';

const token = "a1111111-1111-4111-8111-111111111111";
const selectedToken = "b2222222-2222-4222-8222-222222222222";
const extension = resolve(".output/chrome-mv3");
const test = base.extend({
  context: async ({locale}, use, info) => {
    let installed=extension;
    let temporary;
    let mediaServer;
    if(info.title.includes('streaming')){
      temporary=await mkdtemp(join(tmpdir(),'snagly-extension-'));
      await cp(extension,temporary,{recursive:true});
      const path=join(temporary,'manifest.json');
      const manifest=JSON.parse(await readFile(path,'utf8'));
      // Install the test build with media access pregranted; no browser UI prompt
      // is available in headless CI. Production permissions stay optional.
      manifest.host_permissions=[...(manifest.host_permissions??[]),'https://video.twimg.com/*','https://*.googlevideo.com/*'];
      await writeFile(path,JSON.stringify(manifest));installed=temporary;
      mediaServer=await streamFixtureServer();
    }
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      executablePath: process.env.SNAGLY_CHROMIUM_PATH,
      headless: true,
      locale,
      args: [
        `--disable-extensions-except=${installed}`,
        `--load-extension=${installed}`,
        "--enable-unsafe-extension-debugging",
        ...(mediaServer?['--ignore-certificate-errors','--host-resolver-rules=MAP video.twimg.com 127.0.0.1:'+mediaServer.port+',MAP *.googlevideo.com 127.0.0.1:'+mediaServer.port]:[]),
      ],
    });
    await context.tracing.start({ screenshots: true, snapshots: true });
    try {
      await use(context);
    } finally {
      await context.tracing.stop(
        info.status !== info.expectedStatus
          ? { path: info.outputPath("trace.zip") }
          : {},
      );
      await context.close();
      await mediaServer?.close();
      if(temporary&&resolve(temporary).startsWith(resolve(tmpdir())+sep))await rm(temporary,{recursive:true,force:true});
    }
  },
});

async function checkNativeStreaming(context,popup,audioOnly=false,expectedVideo={codec:'avc'}) {
  const worker=context.serviceWorkers()[0];
  // Closing after browser acceptance is expected. A DOM read can race that
  // closure; verify the download and its contents through the worker below.
  await expect.poll(()=>popup.isClosed(),{timeout:15000}).toBe(true);
  await expect.poll(()=>worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('complete');
  const saved=await worker.evaluate(async()=> (await chrome.downloads.search({}))[0]);
  expect(saved.url).toMatch(/^blob:chrome-extension:/);
  const bytes=await readFile(saved.filename);
  const input=new Input({formats:audioOnly?[MP3]:[MP4],source:new BufferSource(bytes)});
  try{
    const video=await input.getPrimaryVideoTrack();const audio=await input.getPrimaryAudioTrack();
    if(audioOnly)expect(video).toBeNull();else{
      expect(await video.getCodec()).toBe(expectedVideo.codec);
      if(expectedVideo.height)expect(await video.getDisplayHeight()).toBe(expectedVideo.height);
      if(expectedVideo.width)expect(await video.getDisplayWidth()).toBe(expectedVideo.width);
      if(expectedVideo.fps)expect((await video.computePacketStats()).averagePacketRate).toBeCloseTo(expectedVideo.fps,0);
      expect((await new EncodedPacketSink(video).getFirstPacket()).data.byteLength).toBeGreaterThan(0);
    }
    expect(await audio.getCodec()).toBe(audioOnly?'mp3':'aac');
    expect((await new EncodedPacketSink(audio).getFirstPacket()).data.byteLength).toBeGreaterThan(0);
  }finally{input.dispose();}
  await expect.poll(()=>worker.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    try{const dir=await root.getDirectoryHandle('snagly-streams');let count=0;for await(const _ of dir.values())count++;return count;}catch{return 0;}
  })).toBe(0);
  await expect.poll(()=>worker.evaluate(()=>chrome.offscreen.hasDocument())).toBe(false);
}

test('HLS streaming produces a complete MP4 and removes temporary files after native download',async({context,page})=>{
  const playlist=await readFile(new URL('./fixtures/hls/vod.m3u8',import.meta.url),'utf8');
  const segment=await readFile(new URL('./fixtures/hls/segment-0.ts.bin',import.meta.url));
  const manifest='https://video.twimg.com/fixture/vod.m3u8';
  await fixture(page,'https://x.com/author/status/123','<article><a href="/author/status/123"><time>post</time></a><video width="200" height="100" src="'+manifest+'"></video></article>');
  await context.route('https://video.twimg.com/fixture/**',route=>route.fulfill({contentType:route.request().url().endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t',body:route.request().url().endsWith('.m3u8')?playlist:segment}));
  const popup=await openPopup(context,page);
  await expect(popup.locator('[data-streaming="hls"]')).toHaveCount(1);
  await popup.locator('#media select').first().selectOption('720');
  await checkNativeStreaming(context,popup);
});

for(const quality of [
  {name:'joins independent audio and video tracks into a native MP4 download',id:'fixture',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc'},
  {name:'preserves 4K 60 fps from WebM VP9 in the downloaded MP4',id:'vp9',itag:315,height:2160,width:3840,fps:60,mimeType:'video/webm; codecs="vp9"',codec:'vp9',file:'video-4k60-vp9.webm'},
  {name:'preserves 1440p 60 fps AV1 in the downloaded MP4',id:'av1',itag:400,height:1440,width:2560,fps:60,mimeType:'video/mp4; codecs="av01.0.12M.08"',codec:'av1',file:'video-1440p60-av1.mp4'},
  {name:'streams a response larger than the former 8 MiB relay limit with a paused player',id:'large',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc',padding:true},
  {name:'renews an expired CDN URL and completes the download',id:'expired',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc',expired:true},
  {name:'handles a server player-reload request without recreating the media inputs',id:'reload',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc',reload:true},
  {name:'bounds repeated server renewal requests and leaves a visible error',id:'repeat',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc',reload:true,repeat:true,failure:'renova'},
  {name:'reports rate limiting without claiming that the video must be playing',id:'rate',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc',http:429,failure:'limitou temporariamente'},
  {name:'reports a transient server failure after bounded automatic retries',id:'network',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc',http:503,failure:'conexão'},
  {name:'drains video segments when the first audio arrives after 24 MiB of video',id:'skewed',itag:134,height:360,width:32,mimeType:'video/mp4; codecs="avc1.64000a"',codec:'avc',skewed:true},
]){
test('SABR streaming '+quality.name,async({context,page})=>{
  const id='aqz-KE-bpKQ';
  const url='https://rr1---sn-test.googlevideo.com/videoplayback?id='+quality.id+'&sabr=1'+(quality.expired?'&expire=1':'');
  let ump=quality.file?await qualityFixture(quality.file,quality.itag,quality.mimeType):await readFile(new URL('./fixtures/hls/sabr.ump',import.meta.url));
  if(quality.skewed)ump=await skewedSabrFixture();
  if(quality.padding){const buffer=new CompositeBuffer();new UmpWriter(buffer).write(0,new Uint8Array(9*1024*1024));ump=Buffer.concat([...buffer.chunks,ump]);}
  const response={playabilityStatus:{status:'OK'},videoDetails:{videoId:id,title:'Synthetic SABR'},streamingData:{serverAbrStreamingUrl:url,adaptiveFormats:[
    {itag:quality.itag,lastModified:'1',mimeType:quality.mimeType,height:quality.height,width:quality.width,fps:quality.fps,qualityLabel:quality.height+'p',bitrate:100000,approxDurationMs:'500'},
    {itag:140,lastModified:'1',mimeType:'audio/mp4; codecs="mp4a.40.2"',audioQuality:'AUDIO_QUALITY_MEDIUM',bitrate:128000,approxDurationMs:'500'},
  ]},playerConfig:{mediaCommonConfig:{mediaUstreamerRequestConfig:{videoPlaybackUstreamerConfig:'AQ=='}}}};
  await fixture(page,'https://www.youtube.com/watch?v='+id,'<div id="movie_player" class="html5-video-player"><video width="200" height="100"></video></div>');
  await page.locator('#movie_player').evaluate((node,response)=>{node.getPlayerResponse=()=>response;},response);
  let renewals=0;
  await context.route('**/youtubei/v1/player*',route=>{
    renewals++;const payload=route.request().postDataJSON();expect(payload.videoId).toBe(id);
    if(quality.reload)expect(payload.playbackContext.reloadPlaybackContext.reloadPlaybackParams.token).toBe('reload-token');
    const refreshed=structuredClone(response);refreshed.streamingData.serverAbrStreamingUrl='https://rr1---sn-test.googlevideo.com/videoplayback?id=renewed&sabr=1';
    return route.fulfill({contentType:'application/json',body:JSON.stringify(refreshed)});
  });
  await context.route('https://*.googlevideo.com/**',route=>{
    const requested=new URL(route.request().url());let body=ump;let status=200;
    if(quality.expired&&requested.searchParams.has('expire'))status=403;
    if(requested.searchParams.has('rn')){
      if(quality.http)status=quality.http;
      if(quality.reload&&(quality.repeat||requested.searchParams.get('id')===quality.id)){
        const buffer=new CompositeBuffer();new UmpWriter(buffer).write(46,ReloadPlaybackContext.encode({reloadPlaybackParams:{token:'reload-token'}}).finish());body=Buffer.concat(buffer.chunks);
      }
    }
    return route.fulfill({status,contentType:'application/vnd.yt-ump',headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'*'},body:route.request().method()==='OPTIONS'||status!==200?'':body});
  });
  const body=VideoPlaybackAbrRequest.encode({initializationFormatIds:[],bufferedRanges:[],selectedAudioFormatIds:[],selectedVideoFormatIds:[],selectedCaptionFormatIds:[],ssapPlaybackInfos:[],field1000:[],videoPlaybackUstreamerConfig:new Uint8Array([1]),streamerContext:{clientInfo:{clientName:1,clientVersion:'test'},poToken:new Uint8Array([1,2,3]),sabrContexts:[],unsentSabrContexts:[]}}).finish();
  await page.evaluate(async({url,body})=>{await fetch(new Request(url,{method:'POST',body:new Uint8Array(body)}));},{url,body:Array.from(body)});
  await page.waitForFunction(()=>Reflect.get(window,Symbol.for('snagly.sabr.requests.v1'))?.length>0);
  // A paused player and a context older than the former two-minute expiry must
  // still work. No play() call or new playback request follows this point.
  await page.evaluate(()=>{for(const entry of Reflect.get(window,Symbol.for('snagly.sabr.requests.v1')))entry.time=Date.now()-10*60*1000;});
  expect(await page.locator('video').evaluate(video=>video.paused)).toBe(true);
  const popup=await openPopup(context,page);
  await expect(popup.locator('[data-streaming="sabr"]')).toHaveCount(1);
  await expect(popup.locator('#media select').first()).toContainText(quality.height+'p');
  if(quality.fps)await expect(popup.locator('#media select').first()).toContainText('60 fps');
  await popup.locator('#media select').first().selectOption(String(quality.itag));
  if(quality.failure){
    await expect(popup.locator('#diagnostic-text')).toContainText('"stage": "download"');
    await expect(popup.locator('.feedback')).toContainText(new RegExp(quality.failure,'i'));
    const diagnostic=JSON.parse(await popup.locator('#diagnostic-text').textContent());
    expect(diagnostic.stage).toBe('download');
    if(quality.http===503)expect(diagnostic.detail).toBe('upstream-http');
    expect(JSON.stringify(diagnostic)).not.toMatch(/https:|reload-token|requestId/);
    expect(popup.isClosed()).toBe(false);
    const worker=context.serviceWorkers()[0];
    await expect.poll(()=>worker.evaluate(()=>chrome.offscreen.hasDocument())).toBe(false);
    expect(await worker.evaluate(async()=> (await chrome.downloads.search({})).length)).toBe(0);
    if(quality.repeat)expect(renewals).toBe(2);
    return;
  }
  await checkNativeStreaming(context,popup,false,quality.fps?quality:{codec:'avc'});
  if(quality.reload||quality.expired)expect(renewals).toBe(1);
});
}

test('HLS streaming survives closing the window and reconnects progress and cancellation on reopen',async({context,page})=>{
  const manifest='https://video.twimg.com/fixture/slow.m3u8';
  await fixture(page,'https://x.com/author/status/123','<article><a href="/author/status/123"><time>post</time></a><video width="200" height="100" src="'+manifest+'"></video></article>');
  let popup=await openPopup(context,page);
  await popup.locator('[data-streaming="hls"] select').first().selectOption('720');
  const worker=context.serviceWorkers()[0];
  const directories=()=>worker.evaluate(async()=>{const root=await navigator.storage.getDirectory();try{const dir=await root.getDirectoryHandle('snagly-streams');let count=0;for await(const _ of dir.values())count++;return count;}catch{return 0;}});
  await expect.poll(directories).toBe(1);
  await popup.close();
  expect(await worker.evaluate(()=>chrome.offscreen.hasDocument())).toBe(true);
  popup=await openPopup(context,page);
  await expect(popup.getByRole('button',{name:'Cancelar',exact:true})).toBeVisible();
  await expect(popup.locator('[data-streaming="hls"] select').first()).toBeDisabled();
  await popup.getByRole('button',{name:'Cancelar',exact:true}).click();
  await expect.poll(directories).toBe(0);
  await expect.poll(()=>worker.evaluate(()=>chrome.offscreen.hasDocument())).toBe(false);
});

for(const audioOnly of[false,true]){
  test(`HLS streaming ${audioOnly?'converts locally to MP3':'reads a master playlist with fragmented MP4 segments'}`,async({context,page})=>{
    const manifest='https://video.twimg.com/fixture/master.m3u8';
    await fixture(page,'https://x.com/author/status/123','<article><a href="/author/status/123"><time>post</time></a><video width="200" height="100" src="'+manifest+'"></video></article>');
    const popup=await openPopup(context,page);
    await expect(popup.locator('[data-streaming="hls"]')).toHaveCount(1);
    await popup.locator('#media select').nth(audioOnly?1:0).selectOption(audioOnly?'128-44100':'720');
    await checkNativeStreaming(context,popup,audioOnly);
  });
}

test('SABR streaming restores temporary request hooks after cancellation',async({page})=>{
  const id='aqz-KE-bpKQ',url='https://rr1.googlevideo.com/videoplayback?id=media&sabr=1';
  await fixture(page,'https://www.youtube.com/watch?v='+id,'<div id="movie_player"><video></video></div>');
  await page.locator('#movie_player').evaluate((node,id)=>{node.getPlayerResponse=()=>({videoDetails:{videoId:id}});},id);
  await page.evaluate(()=>{window.beforeFetch=window.fetch;window.beforeOpen=XMLHttpRequest.prototype.open;window.beforeSend=XMLHttpRequest.prototype.send;});
  await page.evaluate(`void (window.pendingSabrCapture=(${youtubeSabrPlayback.toString()})(location.href,${JSON.stringify(id)},${JSON.stringify(url)},${JSON.stringify(token)},12000))`);
  const result=await page.evaluate(async token=>{
    document.dispatchEvent(new Event('snagly-cancel-'+token));
    const value=await window.pendingSabrCapture;
    return {empty:value===undefined,fetch:window.fetch===window.beforeFetch,open:XMLHttpRequest.prototype.open===window.beforeOpen,send:XMLHttpRequest.prototype.send===window.beforeSend};
  },token);
  expect(result).toEqual({empty:true,fetch:true,open:true,send:true});
});

for(const kind of ['encrypted','slow']){
  test(`HLS streaming cleans up after ${kind==='slow'?'cancellation':'a protected playlist error'}`,async({context,page})=>{
    const manifest='https://video.twimg.com/fixture/'+kind+'.m3u8';
    await fixture(page,'https://x.com/author/status/123','<article><a href="/author/status/123"><time>post</time></a><video width="200" height="100" src="'+manifest+'"></video></article>');
    const popup=await openPopup(context,page);
    await expect(popup.locator('[data-streaming="hls"]')).toHaveCount(1);
    await popup.locator('#media select').first().selectOption('720');
    const worker=context.serviceWorkers()[0];
    if(kind==='slow'){
      await expect.poll(()=>worker.evaluate(()=>chrome.offscreen.hasDocument())).toBe(true);
      await popup.getByRole('button',{name:'Cancelar',exact:true}).click();
      await expect(popup.locator('.feedback')).toContainText('cancelado');
    }else await expect(popup.locator('.feedback')).toContainText('criptografado');
    await expect.poll(()=>worker.evaluate(()=>chrome.offscreen.hasDocument())).toBe(false);
    expect(await worker.evaluate(async()=> (await chrome.downloads.search({})).length)).toBe(0);
    expect(await worker.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      try{const dir=await root.getDirectoryHandle('snagly-streams');let count=0;for await(const _ of dir.values())count++;return count;}catch{return 0;}
    })).toBe(0);
  });
}

for (const permalink of [false, true]) {
  for (const clicked of [false, true]) {
    test(`X resolves a quoted video, permalink=${permalink}, clicked=${clicked}`, async ({context,page}) => {
      const clip = 'https://video.twimg.com/amplify_video/456/vid/avc1/640x360/quote.mp4';
      const media = url => ({video_info:{variants:[{content_type:'video/mp4',url}]}});
      const data = {rest_id:'123',quoted_status_result:{result:{rest_id:'234',legacy:{extended_entities:{media:[media(clip)]}}}}};
      const html = '<article><a href="/outer/status/123"><time>outer</time></a><div role="link">' +
        (permalink ? '<a href="/quoted/status/234"><time>quoted</time></a>' : '') +
        '<div><video id="target" width="200" height="100" poster="https://pbs.twimg.com/amplify_video_thumb/456/img/a.jpg"></video><button id="overlay">play</button></div>' +
        '</div></article><article><a href="/reply/status/999"><time>reply</time></a><video width="200" height="100"></video></article>' +
        '<script type="application/json">' + JSON.stringify([data,{rest_id:'999',legacy:{extended_entities:{media:[media(clip.replace('/456/','/789/'))]}}}]) + '</script>';
      await fixture(page,'https://x.com/outer/status/123',html);
      let clickedToken;
      if (clicked) {
        await page.locator('#overlay').dispatchEvent('contextmenu');
        clickedToken = await page.locator('#overlay').getAttribute('data-snagly-context');
      }
      const popup = await openPopup(context,page);
      if (clicked) await popup.goto(popup.url()+'&target='+clickedToken);
      await expect(popup.locator('#media li')).toHaveCount(1);
      await expect(popup.locator('#media video')).toHaveAttribute('src',clip);
    });
  }
}

test('X reads nested quote props without scanning unrelated replies', async ({page}) => {
  const url = 'https://video.twimg.com/amplify_video/456/vid/640x360/quote.mp4';
  await fixture(page,'https://x.com/outer/status/123','<article><a href="/outer/status/123"><time>outer</time></a><video id="target" width="200" height="100" poster="https://pbs.twimg.com/amplify_video_thumb/456/img/a.jpg"></video></article>');
  await page.locator('#target').evaluate((node,{url,token}) => {
    node.setAttribute('data-snagly-context',token);
    const props = {tweet:{quoted_status_result:{result:{legacy:{extended_entities:{media:[{video_info:{variants:[{url}]}}]}}}}}};
    props.tweet.replies = [{video_info:{variants:[{url:url.replace('/456/','/789/')}]}}];
    node.__reactProps$test = props;
  },{url,token});
  await scan(page);
  const raw = await page.evaluate(`(${mountedXVariants.toString()})("123",location.href,"${selectedToken}")`);
  expect(validatedXVariants(raw)).toEqual([{url,quality:'360p'}]);
});

test('X finds cached quote media using only the selected poster identity', async ({page}) => {
  const url = 'https://video.twimg.com/amplify_video/456/vid/640x360/quote.mp4';
  await fixture(page,'https://x.com/outer/status/123','<article><a href="/outer/status/123"><time>outer</time></a><video id="target" width="200" height="100" poster="https://pbs.twimg.com/amplify_video_thumb/456/img/a.jpg"></video></article><script type="application/json">'+JSON.stringify({rest_id:'234',legacy:{extended_entities:{media:[{video_info:{variants:[{content_type:'video/mp4',url}]}}]}}})+'</script>');
  const result = await scan(page,null,null);
  const sources = await page.evaluate(`(${scanSocialPost.toString()})({site:"X",id:"123"},location.href,null,"${result.selectionToken}")`);
  expect(sources).toEqual([{url,quality:'360p'}]);
});

const platforms = [
  {
    site: "X",
    origin: "https://x.com",
    paths: ["/home", "/messages/1", "/author/status/123"],
    link: "/author/status/123",
    other: "/another/status/321",
    url: "https://video.twimg.com/ext_tw_video/456/vid/640x360/clip.mp4",
  },
  {
    site: "Instagram",
    origin: "https://www.instagram.com",
    paths: ["/", "/direct/t/1/", "/reel/Target/"],
    link: "/reel/Target/",
    other: "/reel/Other/",
    url: "https://scontent.cdninstagram.com/clip.mp4?sig=test",
  },
  {
    site: "Facebook",
    origin: "https://www.facebook.com",
    paths: ["/", "/messages/t/1", "/watch/?v=123"],
    link: "/watch/?v=123",
    other: "/watch/?v=321",
    url: "https://video.fbcdn.net/clip.mp4?sig=test",
  },
];

async function scan(page, preferred = null, context = token) {
  return page.evaluate(
    `(${resolveMediaTarget.toString()})(${JSON.stringify(preferred)},${JSON.stringify(context)},${JSON.stringify(selectedToken)})`,
  );
}

async function fixture(page, url, html) {
  await page.context().route("**/*", (route) => {
    if (!route.request().url().startsWith("https://")) return route.continue();
    if (route.request().isNavigationRequest())
      return route.fulfill({ contentType: "text/html", body: html });
    return route.abort();
  });
  await page.goto(url);
}

function articles(platform) {
  return `<article><a href="${platform.other}"><time>other</time></a><video id="other" width="200" height="100"></video></article>
    <article><a href="${platform.link}"><time>target</time></a><div>
    <video id="target" width="200" height="100"></video><button id="overlay">play</button></div></article>`;
}

const youtubeId = 'aqz-KE-bpKQ';
const youtubeClip = 'https://rr1---sn-test.googlevideo.com/videoplayback?id=media&itag=18';
function youtubeResponse(id = youtubeId) {
  return {playabilityStatus:{status:'OK'},videoDetails:{videoId:id,title:'Example YouTube video'},streamingData:{formats:[
    {itag:18,url:youtubeClip,mimeType:'video/mp4',width:640,height:360,qualityLabel:'360p',audioQuality:'AUDIO_QUALITY_LOW'},
  ]}};
}

for (const path of ['/watch?v='+youtubeId,'/shorts/'+youtubeId]) {
  test(`YouTube offers the current player MP4 at ${path} without a network lookup`,async ({context,page}) => {
    await fixture(page,'https://www.youtube.com'+path,'<div id="movie_player"><video width="200" height="100"></video></div>');
    await page.locator('#movie_player').evaluate((node,response) => {node.getPlayerResponse = () => response;},youtubeResponse());
    let requests=0;
    await context.route('**/youtubei/v1/player*',route => {requests++;return route.abort();});
    const errors=[];
    context.on('page',p => p.on('pageerror',error => errors.push(error.message)));
    const popup = await openPopup(context,page);
    await expect(popup.locator('#media li')).toHaveCount(1);
    await expect(popup.locator('#media h2')).toHaveText('Example YouTube video');
    await expect(popup.locator('#media video')).toHaveAttribute('src',youtubeClip);
    await expect(popup.locator('#media select').first()).toContainText('360p');
    expect(requests).toBe(0);
    expect(errors).toEqual([]);
  });
}

test('YouTube uses youtubei.js and a bounded same-origin request when no local source exists',async ({context,page}) => {
  await fixture(page,'https://www.youtube.com/watch?v='+youtubeId,'<div id="movie_player"><video width="200" height="100"></video></div>');
  let requests=0;
  await context.route('**/youtubei/v1/player*',route => {
    requests++;
    const payload=route.request().postDataJSON();
    expect(payload.videoId).toBe(youtubeId);
    expect(payload.context.client.clientName).toBe('WEB');
    expect(route.request().headers().cookie).toBeUndefined();
    return route.fulfill({contentType:'application/json',body:JSON.stringify(youtubeResponse())});
  });
  const popup = await openPopup(context,page);
  await expect(popup.locator('#media video')).toHaveAttribute('src',youtubeClip);
  expect(requests).toBe(1);
});

test('YouTube keeps a clicked feed link isolated from the player of another video',async ({context,page}) => {
  await fixture(page,'https://www.youtube.com/','<ytd-rich-item-renderer><a id="link" href="/watch?v='+youtubeId+'">target</a></ytd-rich-item-renderer><div id="movie_player"><video width="200" height="100"></video></div>');
  await page.locator('#movie_player').evaluate((node,response) => {node.getPlayerResponse=()=>response;},youtubeResponse('differentId'));
  await page.locator('#link').dispatchEvent('contextmenu');
  const clicked = await page.locator('#link').getAttribute('data-snagly-context');
  await context.route('**/youtubei/v1/player*',route => {
    expect(route.request().postDataJSON().videoId).toBe(youtubeId);
    return route.fulfill({contentType:'application/json',body:JSON.stringify(youtubeResponse())});
  });
  const popup = await openPopup(context,page);
  await popup.goto(popup.url()+'&target='+clicked);
  await expect(popup.locator('#media video')).toHaveAttribute('src',youtubeClip);
});

test('YouTube disables MP4 for separate tracks while keeping MP3 available',async ({context,page}) => {
  const response=youtubeResponse();
  response.streamingData.formats=[];
  response.streamingData.adaptiveFormats=[
    {itag:137,url:youtubeClip.replace('itag=18','itag=137'),mimeType:'video/mp4',height:1080,qualityLabel:'1080p'},
    {itag:140,url:youtubeClip.replace('itag=18','itag=140'),mimeType:'audio/mp4',audioQuality:'AUDIO_QUALITY_MEDIUM'},
  ];
  await fixture(page,'https://www.youtube.com/watch?v='+youtubeId,'<div id="movie_player"><video width="200" height="100"></video></div>');
  await page.locator('#movie_player').evaluate((node,response) => {node.getPlayerResponse=()=>response;},response);
  await context.route('**/youtubei/v1/player*',route => route.fulfill({contentType:'application/json',body:JSON.stringify(response)}));
  const popup=await openPopup(context,page);
  await expect(popup.locator('#media select').first()).toBeDisabled();
  await expect(popup.locator('#media select').nth(1)).toBeEnabled();
  await expect(popup.locator('#status')).toContainText('faixas separadas');
  await expect(popup.locator('#media video')).not.toHaveAttribute('src');
});

test('YouTube ignores stale responses after SPA navigation',async ({context,page}) => {
  await fixture(page,'https://www.youtube.com/watch?v='+youtubeId,'<div id="movie_player"><video width="200" height="100"></video></div>');
  await context.route('**/youtubei/v1/player*',async route => {
    await page.evaluate(() => history.pushState({},'','/watch?v=differentId'));
    await route.fulfill({contentType:'application/json',body:JSON.stringify(youtubeResponse())});
  });
  const popup=await openPopup(context,page);
  await expect(popup.locator('#status')).toContainText(/changed|mudou/);
  await expect(popup.locator('#media li')).toHaveCount(0);
});

for(const locale of ['en-US','pt-BR'])test.describe('Protected player / '+locale,()=>{
test.use({locale});
test('YouTube does not query or offer downloads for a protected selected player',async ({context,page}) => {
  await fixture(page,'https://www.youtube.com/watch?v='+youtubeId,'<div id="movie_player"><video width="200" height="100"></video></div>');
  await page.locator('#movie_player').evaluate((node,response) => {
    node.getPlayerResponse=()=>response;
    Object.defineProperty(node.querySelector('video'),'mediaKeys',{value:{}});
  },youtubeResponse());
  let requests=0;
  await context.route('**/youtubei/v1/player*',route => {requests++;return route.abort();});
  const popup=await openPopup(context,page);
  await expect(popup.locator('#status')).toContainText(/protected|proteg/i);
  expect(requests).toBe(0);
  await expect(popup.locator('#media li')).toHaveCount(0);
});
});

test('YouTube queries as the actual browser with its existing same-origin session',async ({context,page}) => {
  await fixture(page,'https://www.youtube.com/watch?v='+youtubeId,'<div id="movie_player"><video width="200" height="100"></video></div>');
  await context.addCookies([{name:'youtube-test-session',value:'local-fixture',url:'https://www.youtube.com',secure:true,httpOnly:true}]);
  await page.evaluate(()=>{window.ytcfg={get:key=>key==='INNERTUBE_CONTEXT'?{
    client:{clientName:'WEB',clientVersion:'2.20261203.00.00',visitorData:'existing-browser-context'},
  }:undefined};});
  let requests=0;
  await context.route('**/youtubei/v1/player*',route=>{
    requests++;
    const request=route.request();
    const payload=request.postDataJSON();
    const valid=payload.context.client.clientName==='WEB' && payload.context.client.visitorData==='existing-browser-context' &&
      request.headers()['x-youtube-client-name']==='1' && request.headers().cookie?.includes('youtube-test-session=local-fixture');
    return route.fulfill({contentType:'application/json',body:JSON.stringify(valid?youtubeResponse():{playabilityStatus:{status:'LOGIN_REQUIRED'}})});
  });
  const popup=await openPopup(context,page);
  await expect(popup.locator('#media video')).toHaveAttribute('src',youtubeClip);
  expect(requests).toBe(1);
});

test('YouTube never reports an alternative client rejection as a restriction on a playable SABR video',async ({context,page}) => {
  await fixture(page,'https://www.youtube.com/watch?v='+youtubeId,'<div id="movie_player"><video width="200" height="100"></video></div>');
  const response=youtubeResponse();
  response.streamingData.formats=[];
  response.streamingData.adaptiveFormats=[{itag:137,mimeType:'video/mp4',qualityLabel:'1080p'}];
  response.streamingData.serverAbrStreamingUrl='https://rr1---sn-test.googlevideo.com/videoplayback?sabr=1';
  await page.locator('#movie_player').evaluate((node,response)=>{node.getPlayerResponse=()=>response;},response);
  await context.route('**/youtubei/v1/player*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({playabilityStatus:{status:'LOGIN_REQUIRED'}})}));
  const popup=await openPopup(context,page);
  await expect(popup.locator('#status')).toContainText('SABR');
  await expect(popup.locator('#status')).not.toContainText('restringiu');
  await expect(popup.locator('#diagnostic-text')).toContainText('"pagePlayable": true');
  await expect(popup.locator('#media li')).toHaveCount(0);
});

test('YouTube preserves real page access restrictions without querying another client',async ({context,page}) => {
  await fixture(page,'https://www.youtube.com/watch?v='+youtubeId,'<div id="movie_player"><video width="200" height="100"></video></div>');
  const response=youtubeResponse();
  response.playabilityStatus.status='LOGIN_REQUIRED';
  response.streamingData.formats=[];
  await page.locator('#movie_player').evaluate((node,response)=>{node.getPlayerResponse=()=>response;},response);
  let requests=0;
  await context.route('**/youtubei/v1/player*',route=>{requests++;return route.abort();});
  const popup=await openPopup(context,page);
  await expect(popup.locator('#status')).toContainText('restringiu');
  expect(requests).toBe(0);
  await expect(popup.locator('#media li')).toHaveCount(0);
});

for (const platform of platforms) {
  test(`${platform.site} associates shared media with its inner publication`, async ({page}) => {
    await fixture(page,platform.origin+platform.other,
      `<article><a href="${platform.other}"><time>outer</time></a><div role="link"><a href="${platform.link}"><time>shared</time></a><div><video id="target" width="200" height="100"></video><button id="overlay">play</button></div></div></article>`);
    const toolbar = await scan(page,null,null);
    expect(toolbar.ambiguous).toBe(false);
    expect(toolbar.post.id).toBe(platform.site === 'Instagram' ? 'Target' : '123');
    await page.locator('#overlay').evaluate((node,value) => node.setAttribute('data-snagly-context',value),token);
    const clicked = await scan(page);
    expect(clicked.post.id).toBe(toolbar.post.id);
    await expect(page.locator(`#target[data-snagly-selected="${selectedToken}"]`)).toHaveCount(1);
  });
  test(`${platform.site} reads a player whose React props are on its container`, async ({
    page,
  }) => {
    await fixture(
      page,
      platform.origin + platform.paths[0],
      articles(platform),
    );
    await page.locator("#target").evaluate(
      (node, { site, url, token }) => {
        node.setAttribute("data-snagly-context", token);
        const props =
          site === "X"
            ? { video: { variants: [{ src: url }] } }
            : { media: { video_versions: [{ url, height: 360 }] } };
        node.parentElement.__reactFiber$test = { memoizedProps: props };
      },
      { site: platform.site, url: platform.url, token },
    );
    await scan(page);
    const source =
      platform.site === "X"
        ? `(${mountedXVariants.toString()})(null,location.href,"${selectedToken}")`
        : `(${mountedMetaVariants.toString()})(location.href,null,"${selectedToken}",${JSON.stringify(platform.site)})`;
    const raw = await page.evaluate(source);
    const choices =
      platform.site === "X"
        ? validatedXVariants(raw)
        : validatedInstagramVariants(raw, platform.site);
    expect(choices.some((choice) => choice.url === platform.url)).toBe(true);
  });
  for (const path of platform.paths) {
    test(`${platform.site} selects the clicked player among adjacent media at ${path}`, async ({
      page,
    }) => {
      await fixture(page, platform.origin + path, articles(platform));
      await page
        .locator("#overlay")
        .evaluate(
          (node, value) => node.setAttribute("data-snagly-context", value),
          token,
        );
      // Unrelated protection must not suppress the selected publication.
      await page
        .locator("#other")
        .evaluate((node) =>
          Object.defineProperty(node, "mediaKeys", { value: {} }),
        );
      const result = await scan(page);
      expect(result.ambiguous).toBe(false);
      expect(result.protectedMedia).toBe(false);
      expect(result.post.id).toBe(
        platform.site === "Instagram" ? "Target" : "123",
      );
      await expect(
        page.locator(`#target[data-snagly-selected="${selectedToken}"]`),
      ).toHaveCount(1);
      const direct = await page.locator("#target").evaluate((node, url) => {
        node.src = URL.createObjectURL(new Blob(["player"]));
        node.__reactFiber$test = {
          return: { pendingProps: platformProps(url) },
        };
        function platformProps(url) {
          return {
            video: { variants: [{ src: url }] },
            media: { video_versions: [{ url, height: 360 }] },
            videoData: { browser_native_hd_url: url },
          };
        }
        return true;
      }, platform.url);
      expect(direct).toBe(true);
      const source =
        platform.site === "X"
          ? `(${mountedXVariants.toString()})("123",location.href,"${selectedToken}")`
          : `(${mountedMetaVariants.toString()})(location.href,${JSON.stringify(result.post.id)},"${selectedToken}",${JSON.stringify(platform.site)})`;
      const raw = await page.evaluate(source);
      const choices =
        platform.site === "X"
          ? validatedXVariants(raw)
          : validatedInstagramVariants(raw, platform.site);
      expect(choices.some((choice) => choice.url === platform.url)).toBe(true);
      expect(choices.every((choice) => choice.url === platform.url)).toBe(true);
    });
  }

  test(`${platform.site} asks for selection on an ambiguous feed`, async ({
    page,
  }) => {
    await fixture(
      page,
      platform.origin + platform.paths[0],
      articles(platform),
    );
    const result = await scan(page, null, null);
    expect(result.ambiguous).toBe(true);
    expect(result.urls).toEqual([]);
    expect(result.selectionToken).toBeNull();
  });

  test(`${platform.site} reads a clicked direct-message player without a public permalink`, async ({
    page,
  }) => {
    await fixture(
      page,
      platform.origin + platform.paths[1],
      '<div role="row"><video id="other" width="200" height="100"></video></div><div role="row"><video id="target" width="200" height="100"></video></div>',
    );
    await page
      .locator("#target")
      .evaluate(
        (node, value) => node.setAttribute("data-snagly-context", value),
        token,
      );
    const result = await scan(page);
    expect(result.post).toBeUndefined();
    expect(result.selectionToken).toBe(selectedToken);
    expect(result.ambiguous).toBe(false);
    await page.locator("#target").evaluate((node, url) => {
      node.__reactFiber$test = {
        return: {
          memoizedProps: {
            video: { variants: [{ src: url }] },
            media: { video_versions: [{ url, height: 360 }] },
          },
        },
      };
    }, platform.url);
    const playerSource =
      platform.site === "X"
        ? `(${mountedXVariants.toString()})(null,location.href,"${selectedToken}")`
        : `(${mountedMetaVariants.toString()})(location.href,null,"${selectedToken}",${JSON.stringify(platform.site)})`;
    const raw = await page.evaluate(playerSource);
    const choices =
      platform.site === "X"
        ? validatedXVariants(raw)
        : validatedInstagramVariants(raw, platform.site);
    expect(choices.some((choice) => choice.url === platform.url)).toBe(true);
    await page.locator("#target").evaluate((node) => node.remove());
    const stale = await scan(page);
    expect(stale.missing).toBe(true);
    expect(stale.urls).toEqual([]);
  });

  test(`${platform.site} popup uses the exact context-menu target and groups its resolutions`, async ({
    context,
    page,
  }) => {
    await fixture(
      page,
      platform.origin + platform.paths[0],
      articles(platform),
    );
    await page.locator("#target").evaluate(
      (node, { site, url }) => {
        node.src = URL.createObjectURL(new Blob(["player"]));
        const props =
          site === "X"
            ? {
                video: {
                  variants: [
                    { src: url },
                    { src: url + "?tag=1" },
                    { src: url.replace("640x360", "1280x720") },
                  ],
                },
              }
            : site === "Instagram"
              ? {
                  media: {
                    code: "Target",
                    video_versions: [
                      { url, height: 360 },
                      {
                        url: url.replace("clip.mp4", "large.mp4"),
                        height: 720,
                      },
                    ],
                  },
                }
              : {
                  videoData: {
                    video_id: "123",
                    browser_native_hd_url: url,
                    browser_native_sd_url: url.replace("clip.mp4", "small.mp4"),
                  },
                };
        node.__reactFiber$test = { return: { memoizedProps: props } };
      },
      { site: platform.site, url: platform.url },
    );
    await page.locator("#overlay").dispatchEvent("contextmenu");
    await expect(page.locator("#overlay")).toHaveAttribute(
      "data-snagly-context",
      /^[\da-f-]{36}$/,
    );
    const clickedToken = await page
      .locator("#overlay")
      .getAttribute("data-snagly-context");
    const popup = await openPopup(context, page);
    await popup.goto(popup.url() + "&target=" + clickedToken);
    await expect(popup.locator("#media li")).toHaveCount(1);
    await expect(popup.locator("#media video")).toHaveAttribute(
      "src",
      /video\.twimg\.com|cdninstagram\.com|fbcdn\.net/,
    );
    await expect(popup.locator("#media select").first()).toContainText(
      platform.site === "Facebook" ? "HD" : "360p",
    );
    await expect(
      popup.locator("#media select").first().locator("option"),
    ).toHaveCount(3);
  });
}

test("scopes protection to the selected player and rejects a protected selection", async ({
  page,
}) => {
  const platform = platforms[1];
  await fixture(page, platform.origin + "/", articles(platform));
  await page.locator("#target").evaluate((node, value) => {
    node.setAttribute("data-snagly-context", value);
    Object.defineProperty(node, "mediaKeys", { value: {} });
  }, token);
  const result = await scan(page);
  expect(result.protectedMedia).toBe(true);
  expect(result.urls).toEqual([]);
});

test("a non-media message never falls back to another visible DM player", async ({
  page,
}) => {
  await fixture(
    page,
    "https://www.facebook.com/messages/t/1",
    '<div role="row"><span id="message">text</span></div><div role="row"><video width="200" height="100"></video></div>',
  );
  await page
    .locator("#message")
    .evaluate(
      (node, value) => node.setAttribute("data-snagly-context", value),
      token,
    );
  const result = await scan(page);
  expect(result.playerInfo).toEqual([]);
  expect(result.urls).toEqual([]);
});

test("the only playing visible video wins when opening from the toolbar", async ({
  page,
}) => {
  const platform = platforms[1];
  await fixture(page, platform.origin + "/", articles(platform));
  await page
    .locator("#target")
    .evaluate((node) =>
      Object.defineProperty(node, "paused", { value: false }),
    );
  const result = await scan(page, null, null);
  expect(result.ambiguous).toBe(false);
  expect(result.post.id).toBe("Target");
});

test("does not let player props include adjacent Facebook messages", async ({
  page,
}) => {
  await fixture(
    page,
    "https://www.facebook.com/messages/t/1",
    '<div role="row"><video id="target" width="200" height="100"></video></div><video id="other"></video>',
  );
  await page.locator("#target").evaluate((node, value) => {
    node.setAttribute("data-snagly-context", value);
    const row = node.parentElement;
    node.__reactFiber$test = {
      return: {
        memoizedProps: {
          videoData: { sd_src: "https://video.fbcdn.net/target.mp4" },
        },
        return: {
          stateNode: row,
          memoizedProps: {},
          return: {
            memoizedProps: {
              videoData: { sd_src: "https://video.fbcdn.net/other.mp4" },
            },
          },
        },
      },
    };
  }, token);
  await scan(page);
  const raw = await page.evaluate(
    `(${mountedMetaVariants.toString()})(location.href,null,"${selectedToken}","Facebook")`,
  );
  expect(validatedInstagramVariants(raw, "Facebook")).toEqual([
    { url: "https://video.fbcdn.net/target.mp4", quality: "SD" },
  ]);
});

async function openPopup(context, page) {
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const id = new URL(worker.url()).host;
  const session = await context.browser().newBrowserCDPSession();
  const { targetInfos } = await session.send("Target.getTargets", {
    filter: [{ type: "tab" }],
  });
  const tab = targetInfos.find((target) => target.url === page.url());
  await session.send("Extensions.triggerAction", {
    id,
    targetId: tab.targetId,
  });
  await session.detach();
  await expect
    .poll(() =>
      context
        .pages()
        .some((candidate) =>
          candidate
            .url()
            .startsWith(`chrome-extension://${id}/popup.html?tab=`),
        ),
    )
    .toBe(true);
  const popup=context
    .pages()
    .find((candidate) =>
      candidate.url().startsWith(`chrome-extension://${id}/popup.html?tab=`),
    );
  if(['www.youtube.com','youtube.com','m.youtube.com'].includes(new URL(page.url()).hostname))await popup.goto(popup.url()+'&engine=browser');
  return popup;
}

test("Instagram discovers server-rendered media on the first SPA scan without F5", async ({
  context,
  page,
}) => {
  let requests = 0;
  await context.route("**/*", (route) => {
    if (!route.request().url().startsWith("https://")) return route.continue();
    if (route.request().resourceType() === "document")
      return route.fulfill({
        contentType: "text/html",
        body: '<video width="300" height="180"></video>',
      });
    if (route.request().url().includes("/p/Target/")) {
      requests++;
      return route.fulfill({
        contentType: "text/html",
        body:
          '<script type="application/json">' +
          JSON.stringify({
            code: "Target",
            video_versions: [
              {
                height: 720,
                url: "https://scontent.cdninstagram.com/target.mp4",
              },
            ],
          }) +
          "</script>",
      });
    }
    return route.abort();
  });
  await page.goto("https://www.instagram.com/explore/");
  await page.evaluate(() => history.pushState({}, "", "/reel/Target/"));
  const started = Date.now();
  const popup = await openPopup(context, page);
  await expect(popup.locator("#media li")).toHaveCount(1);
  expect(requests).toBe(1);
  await expect(popup.locator("#media select").first()).toContainText("720p");
  expect(Date.now() - started).toBeLessThan(3000);
  expect(
    await page.evaluate(
      () => performance.getEntriesByType("navigation").length,
    ),
  ).toBe(1);
});

test("a delayed Instagram player replacement is discovered without reloading the page", async ({
  context,
  page,
}) => {
  await context.route("**/*", (route) => {
    if (!route.request().url().startsWith("https://")) return route.continue();
    return route.fulfill({
      contentType: "text/html",
      body: route.request().isNavigationRequest()
        ? '<video id="player" width="300" height="180"></video>'
        : "",
    });
  });
  await page.goto("https://www.instagram.com/reel/Target/");
  const popup = await openPopup(context, page);
  await page.evaluate(() => {
    setTimeout(() => {
      const old = document.querySelector("video");
      const player = old.cloneNode();
      old.replaceWith(player);
      player.__reactFiber$test = {
        return: {
          pendingProps: {
            media: {
              video_versions: [
                {
                  url: "https://scontent.cdninstagram.com/target.mp4",
                  height: 720,
                },
              ],
            },
          },
        },
      };
    }, 700);
  });
  await expect(popup.locator("#media li")).toHaveCount(1);
  expect(
    await page.evaluate(
      () => performance.getEntriesByType("navigation").length,
    ),
  ).toBe(1);
});

test("navigation during a metadata request never renders the old media", async ({
  context,
  page,
}) => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  let requested = false;
  await context.route("**/*", async (route) => {
    if (!route.request().url().startsWith("https://")) return route.continue();
    if (route.request().isNavigationRequest())
      return route.fulfill({
        contentType: "text/html",
        body: '<video width="300" height="180"></video>',
      });
    if (route.request().url().includes("/p/Target/")) {
      requested = true;
      await pending;
      return route.fulfill({
        contentType: "text/html",
        body:
          '<script type="application/json">' +
          JSON.stringify({
            code: "Target",
            video_url: "https://scontent.cdninstagram.com/old.mp4",
          }) +
          "</script>",
      });
    }
    return route.abort();
  });
  await page.goto("https://www.instagram.com/reel/Target/");
  const popup = await openPopup(context, page);
  await expect.poll(() => requested).toBe(true);
  await page.evaluate(() => history.pushState({}, "", "/reel/Other/"));
  release();
  await expect(popup.locator("#refresh")).toBeEnabled();
  await expect(popup.locator("#status")).toContainText(
    /page changed|publicação mudou/i,
  );
  await expect(popup.locator("#media li")).toHaveCount(0);
});

test("a native MP4 download completes after the extension window closes", async ({
  context,
  page,
}) => {
  const media = await readFile(new URL("./fixtures/clip.mp4", import.meta.url));
  const server = createServer((request, response) => {
    if (request.url === "/clip.mp4") {
      response.writeHead(200, {
        "Content-Type": "video/mp4",
        "Content-Length": media.length,
      });
      response.end(media);
    } else {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end(
        '<video width="300" height="180" preload="none" src="/clip.mp4"></video>',
      );
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await page.goto("http://127.0.0.1:" + server.address().port);
    const popup = await openPopup(context, page);
    await expect(popup.locator("#media li")).toHaveCount(1);
    const worker = context.serviceWorkers()[0];
    await popup.locator("#media select").first().selectOption("0");
    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect
      .poll(() =>
        worker.evaluate(async () => {
          const items = await chrome.downloads.search({});
          return items[0]?.state;
        }),
      )
      .toBe("complete");
    const saved = await worker.evaluate(
      async () => (await chrome.downloads.search({}))[0],
    );
    expect(saved.url).toContain("/clip.mp4");
    expect(await readFile(saved.filename)).toEqual(media);
    expect(page.isClosed()).toBe(false);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Instagram metadata groups resolutions while keeping carousel items separate", async ({
  context,
  page,
}) => {
  const media = {
    code: "Target",
    carousel_media: [
      {
        pk: "first",
        video_versions: [
          {
            url: "https://scontent.cdninstagram.com/first-small.mp4",
            height: 360,
          },
          {
            url: "https://scontent.cdninstagram.com/first-large.mp4",
            height: 720,
          },
        ],
      },
      {
        pk: "second",
        video_versions: [
          {
            url: "https://scontent.cdninstagram.com/second-small.mp4",
            height: 480,
          },
          {
            url: "https://scontent.cdninstagram.com/second-large.mp4",
            height: 1080,
          },
        ],
      },
    ],
  };
  await fixture(
    page,
    "https://www.instagram.com/p/Target/",
    '<script type="application/json">' + JSON.stringify(media) + "</script>",
  );
  const popup = await openPopup(context, page);
  await expect(popup.locator("#media li")).toHaveCount(2);
  await expect(
    popup
      .locator("#media li")
      .nth(0)
      .locator("select")
      .first()
      .locator("option"),
  ).toHaveCount(3);
  await expect(
    popup
      .locator("#media li")
      .nth(1)
      .locator("select")
      .first()
      .locator("option"),
  ).toHaveCount(3);
  await expect(
    popup.locator("#media li").nth(0).locator("video"),
  ).toHaveAttribute("src", /first-/);
  await expect(
    popup.locator("#media li").nth(1).locator("video"),
  ).toHaveAttribute("src", /second-/);
});

test("X metadata keeps the clicked attachment when a tweet contains two videos", async ({
  context,
  page,
}) => {
  const clip = "https://video.twimg.com/ext_tw_video/456/vid/640x360/clip.mp4";
  const other =
    "https://video.twimg.com/ext_tw_video/789/vid/640x360/other.mp4";
  const tweet = {
    id_str: "123",
    extended_entities: {
      media: [
        {
          video_info: { variants: [{ content_type: "video/mp4", url: clip }] },
        },
        {
          video_info: { variants: [{ content_type: "video/mp4", url: other }] },
        },
      ],
    },
  };
  const html =
    '<article><a href="/author/status/123"><time>post</time></a><div>' +
    '<video id="target" width="200" height="100" poster="https://pbs.twimg.com/ext_tw_video_thumb/456/img/a.jpg"></video>' +
    '<button id="overlay">play</button></div>' +
    '<video width="200" height="100" poster="https://pbs.twimg.com/ext_tw_video_thumb/789/img/b.jpg"></video></article>' +
    '<script type="application/json">' +
    JSON.stringify(tweet) +
    "</script>";
  await fixture(page, "https://x.com/author/status/123", html);
  await page.locator("#overlay").dispatchEvent("contextmenu");
  const clickedToken = await page
    .locator("#overlay")
    .getAttribute("data-snagly-context");
  expect(clickedToken).toMatch(/^[\da-f-]{36}$/);
  const popup = await openPopup(context, page);
  await popup.goto(popup.url() + "&target=" + clickedToken);
  await expect(popup.locator("#media li")).toHaveCount(1);
  await expect(popup.locator("#media video")).toHaveAttribute("src", clip);
});
