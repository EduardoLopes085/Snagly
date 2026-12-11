export function youtubeVideoId(href: string): string | undefined {
  let url: URL;
  try { url = new URL(href); } catch { return; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
  const host = url.hostname;
  if (!['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(host)) return;
  const id = host === 'youtu.be' ? url.pathname.slice(1)
    : url.pathname === '/watch' ? url.searchParams.get('v')
    : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}

// MAIN world. Read only a bounded player response belonging to the chosen video.
// No player source code is fetched or evaluated.
export function youtubeContext(preferred: string | null, token: string | null) {
  const pageUrl = location.href;
  if (!['youtube.com','www.youtube.com','m.youtube.com'].includes(location.hostname)) return;
  const parse = (href: string) => {
    try {
      const url = new URL(href, pageUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.port ||
          !['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(url.hostname)) return;
      const id = url.hostname === 'youtu.be' ? url.pathname.slice(1)
        : url.pathname === '/watch' ? url.searchParams.get('v')
        : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
      return id && /^[\w-]{11}$/.test(id) ? id : undefined;
    } catch { return; }
  };
  const marked = token && /^[\da-f-]{36}$/.test(token)
    ? document.querySelector('[data-snagly-context="'+token+'"]') : null;
  const card = marked?.closest('ytd-rich-item-renderer,ytd-video-renderer,ytd-compact-video-renderer,yt-lockup-view-model,ytd-reel-item-renderer');
  const link = marked?.closest<HTMLAnchorElement>('a[href]') ?? card?.querySelector<HTMLAnchorElement>('a[href*="/watch?"],a[href*="/shorts/"]');
  const id = (link && parse(link.href)) || (preferred && parse(preferred)) || parse(pageUrl);
  if (!id || (token && !marked)) return {pageUrl,id:undefined,protectedMedia:false};
  type Fields = Record<string, any>;
  const players = [...document.querySelectorAll<HTMLElement>('#movie_player,ytd-player #container > div,.html5-video-player')].slice(0, 8);
  for (const player of players) {
    const get = Reflect.get(player, 'getPlayerResponse');
    if (typeof get !== 'function') continue;
    let response: Fields;
    try { response = get.call(player); } catch { continue; }
    if (response?.videoDetails?.videoId !== id) continue;
    const video = player.querySelector('video');
    const protectedMedia = !!video?.mediaKeys;
    if (protectedMedia) return {pageUrl,id,protectedMedia};
    const streaming = response.streamingData;
    let remaining = 1_500_000;
    const formats = (value: unknown) => Array.isArray(value) ? value.slice(0,100).map((format: Fields) => {
      const result: Fields = {};
      if (!format || typeof format !== 'object') return result;
      for (const key of ['itag','url','mimeType','width','height','qualityLabel','quality','audioQuality','audioBitrate','contentLength','approxDurationMs','drmFamilies','drmTrackType','signatureCipher','cipher','type','lastModified','bitrate','averageBitrate','xtags','audioChannels','targetDurationSec','fps','colorInfo']) {
        const value = format[key];
        if (typeof value === 'string' && value.length <= 16384 && value.length <= remaining) {
          result[key] = value;
          remaining -= value.length;
        } else if (typeof value === 'number' || typeof value === 'boolean') result[key] = value;
        if (key === 'drmFamilies' && Array.isArray(value) && value.length) result[key] = ['protected'];
        if (key === 'colorInfo' && value && typeof value === 'object' && typeof value.transferCharacteristics === 'string') result[key] = {transferCharacteristics:value.transferCharacteristics.slice(0,64)};
      }
      return result;
    }) : [];
    return {pageUrl,id,protectedMedia,response:{
      playabilityStatus:{status:typeof response.playabilityStatus?.status === 'string' ? response.playabilityStatus.status.slice(0,32) : undefined},
      videoDetails:{videoId:id,title:String(response.videoDetails.title ?? '').slice(0,200),isLiveContent:response.videoDetails.isLiveContent === true},
      streamingData:{formats:formats(streaming?.formats),adaptiveFormats:formats(streaming?.adaptiveFormats),
        serverAbrStreamingUrl:typeof streaming?.serverAbrStreamingUrl === 'string' && streaming.serverAbrStreamingUrl.length<=16384 ? streaming.serverAbrStreamingUrl : undefined,
        hlsManifestUrl:typeof streaming?.hlsManifestUrl === 'string' && streaming.hlsManifestUrl.length<=16384 ? streaming.hlsManifestUrl : undefined},
      playerConfig:{mediaCommonConfig:{mediaUstreamerRequestConfig:{videoPlaybackUstreamerConfig:
        typeof response.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig==='string'
          ? response.playerConfig.mediaCommonConfig.mediaUstreamerRequestConfig.videoPlaybackUstreamerConfig.slice(0,131072):undefined}}},
    }};
  }
  return {pageUrl,id,protectedMedia:false};
}

// Observe one request made by the selected player while the user plays it.
// Restore all hooks after success, navigation, or a short timeout.
export async function youtubeSabrPlayback(pageUrl:string,videoId:string,expectedUrl:string,cancelToken?:string,waitMs=0) {
  if(location.href!==pageUrl||!/^[\w-]{11}$/.test(videoId)||!['www.youtube.com','youtube.com','m.youtube.com'].includes(location.hostname))return;
  let expected:URL;
  try{expected=new URL(expectedUrl);}catch{return;}
  if(expected.protocol!=='https:'||!/(?:^|\.)googlevideo\.com$/.test(expected.hostname)||!expected.searchParams.get('id'))return;
  const player=[...document.querySelectorAll<HTMLElement>('.html5-video-player,#movie_player')].find(p=>{
    try{return Reflect.get(p,'getPlayerResponse')?.call(p)?.videoDetails?.videoId===videoId;}catch{return false;}
  });
  if(!player||player.querySelector('video')?.mediaKeys)return;
  const matches=(raw:string)=>{
    try{const u=new URL(raw,location.href);return u.protocol==='https:'&&/(?:^|\.)googlevideo\.com$/.test(u.hostname)&&u.pathname==='/videoplayback'&&u.searchParams.get('id')===expected.searchParams.get('id')&&u.searchParams.has('sabr');}catch{return false;}
  };
  const cached=Reflect.get(window,Symbol.for('snagly.sabr.requests.v1'));
  if(Array.isArray(cached))for(const entry of cached.slice(0,2)){
    if((entry?.videoId===videoId||entry?.videoId===undefined)&&typeof entry?.url==='string'&&matches(entry.url)&&
        entry.body instanceof Uint8Array&&entry.body.byteLength>0&&entry.body.byteLength<=131072&&
        Number.isFinite(entry.time)&&Date.now()-entry.time>=0&&Date.now()-entry.time<30*60*1000){
      return {url:entry.url,request:Array.from(entry.body as Uint8Array)};
    }
  }
  if(!waitMs)return;
  return new Promise<{url:string;request:number[]}|undefined>(resolve=>{
    const originalFetch=window.fetch;
    const originalOpen=XMLHttpRequest.prototype.open;
    const originalSend=XMLHttpRequest.prototype.send;
    const requests=new WeakMap<XMLHttpRequest,string>();
    const readers=new Set<ReadableStreamDefaultReader<Uint8Array>>();
    let done=false;
    let timer:ReturnType<typeof setTimeout>;
    let navigation:ReturnType<typeof setInterval>;
    const finish=(result?:{url:string;request:number[]})=>{
      if(done)return;done=true;clearTimeout(timer);clearInterval(navigation);
      for(const reader of readers)void reader.cancel().catch(()=>{});readers.clear();
      window.removeEventListener('pagehide',cancel);
      if(cancelToken)document.removeEventListener('snagly-cancel-'+cancelToken,cancel);
      if(window.fetch===wrappedFetch)window.fetch=originalFetch;
      if(XMLHttpRequest.prototype.open===wrappedOpen)XMLHttpRequest.prototype.open=originalOpen;
      if(XMLHttpRequest.prototype.send===wrappedSend)XMLHttpRequest.prototype.send=originalSend;
      resolve(location.href===pageUrl?result:undefined);
    };
    const cancel=()=>finish();
    const capture=async(url:string,body:unknown)=>{
      if(done||!matches(url))return;
      let bytes:Uint8Array|undefined;
      if(body instanceof ArrayBuffer&&body.byteLength<=131072)bytes=new Uint8Array(body);
      else if(ArrayBuffer.isView(body)&&body.byteLength<=131072)bytes=new Uint8Array(body.buffer,body.byteOffset,body.byteLength);
      else if(body instanceof Blob&&body.size<=131072)bytes=new Uint8Array(await body.arrayBuffer());
      if(bytes?.length)finish({url,request:Array.from(bytes)});
    };
    const captureRequest=async(request:Request)=>{
      const reader=request.clone().body?.getReader();if(!reader)return;
      readers.add(reader);
      const chunks:Uint8Array[]=[];let size=0;
      const timeout=setTimeout(()=>{void reader.cancel().catch(()=>{});},5000);
      try{
        while(true){const{value,done:ended}=await reader.read();if(ended)break;size+=value.byteLength;if(size>131072)return;chunks.push(value);}
        const buffer=new Uint8Array(size);let offset=0;for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.length;}
        await capture(request.url,buffer);
      }finally{clearTimeout(timeout);readers.delete(reader);void reader.cancel().catch(()=>{});}
    };
    const wrappedFetch:typeof fetch=function(input,init){
      const url=input instanceof Request?input.url:String(input);
      if(matches(url)){
        if(init?.body)void capture(url,init.body).catch(()=>{});
        else if(input instanceof Request)void captureRequest(input).catch(()=>{});
      }
      return originalFetch.call(window,input,init);
    };
    const wrappedOpen:typeof originalOpen=function(this:XMLHttpRequest,method:string,url:string|URL,async:boolean=true,username?:string|null,password?:string|null){requests.set(this,String(url));return originalOpen.call(this,method,url,async,username,password);};
    const wrappedSend:typeof originalSend=function(this:XMLHttpRequest,body){const url=requests.get(this);if(url)void capture(url,body).catch(()=>{});return originalSend.call(this,body);};
    try {
      window.fetch=wrappedFetch;XMLHttpRequest.prototype.open=wrappedOpen;XMLHttpRequest.prototype.send=wrappedSend;
      window.addEventListener('pagehide',cancel,{once:true});
      if(cancelToken&&/^[\da-f-]{36}$/.test(cancelToken))document.addEventListener('snagly-cancel-'+cancelToken,cancel,{once:true});
      timer=setTimeout(()=>finish(),Math.min(12000,Math.max(1,waitMs)));
      navigation=setInterval(()=>{if(location.href!==pageUrl)finish();},250);
    } catch {finish();}
  });
}

// Fixed same-origin transport for youtubei.js. Never accept an arbitrary URL.
export async function youtubePlayerRequest(pageUrl: string, videoId: string, body: string,cancelToken?:string) {
  if (location.href !== pageUrl || !['youtube.com','www.youtube.com','m.youtube.com'].includes(location.hostname) ||
      !/^[\w-]{11}$/.test(videoId) || typeof body !== 'string' || body.length > 64000 || cancelToken!==undefined&&!/^[\da-f-]{36}$/.test(cancelToken)) return;
  let payload;
  try { payload = JSON.parse(body); } catch { return; }
  if (payload.videoId !== videoId || payload.context?.client?.clientName !== 'WEB') return;
  // Keep the browser's real client and visitor context inside the YouTube page.
  // Cookies and account credentials are never read or returned to the extension.
  const cfg = Reflect.get(globalThis,'ytcfg');
  if (cfg && typeof cfg.get === 'function') {
    const context = cfg.get('INNERTUBE_CONTEXT');
    const client = context?.client;
    if (client?.clientName === 'WEB') {
      for (const key of ['clientName','clientVersion','visitorData','hl','gl','userAgent','browserName','browserVersion','osName','osVersion','platform','timeZone','clientFormFactor','deviceMake','deviceModel']) {
        if (typeof client[key] === 'string' && client[key].length <= 1024) payload.context.client[key] = client[key];
      }
      if (context.user?.enableSafetyMode === true) payload.context.user = {...payload.context.user,enableSafetyMode:true};
    }
    const timestamp = cfg.get('STS');
    if (Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp < 1_000_000) {
      payload.playbackContext ??= {};
      payload.playbackContext.contentPlaybackContext ??= {};
      payload.playbackContext.contentPlaybackContext.signatureTimestamp = timestamp;
    }
  }
  body = JSON.stringify(payload);
  if (body.length > 64000) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  const abort=()=>controller.abort();
  globalThis.addEventListener?.('pagehide',abort,{once:true});
  if(cancelToken)globalThis.document?.addEventListener('snagly-cancel-'+cancelToken,abort,{once:true});
  try {
    const headers: Record<string,string> = {'Content-Type':'application/json','X-Youtube-Client-Name':'1'};
    const client = payload.context.client;
    if (typeof client.clientVersion === 'string' && /^[\w.-]{1,100}$/.test(client.clientVersion)) headers['X-Youtube-Client-Version'] = client.clientVersion;
    if (typeof client.visitorData === 'string' && /^[\w%=-]{1,1024}$/.test(client.visitorData)) headers['X-Goog-Visitor-Id'] = client.visitorData;
    const response = await fetch('/youtubei/v1/player?prettyPrint=false',{
      method:'POST',credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer',
      headers,body,signal:controller.signal,
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json') || !response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) return;
      text += decoder.decode(value,{stream:true});
    }
    if (location.href !== pageUrl) return;
    return text + decoder.decode();
  } catch { return; }
  finally { clearTimeout(timer); controller.abort();globalThis.removeEventListener?.('pagehide',abort);if(cancelToken)globalThis.document?.removeEventListener('snagly-cancel-'+cancelToken,abort); }
}

// This function is serialized into the page. The binary response never becomes
// one large string: a credit from the worker releases at most 64 KiB at a time.
export async function youtubeSabrStream(request:{id:string;source:{pageUrl:string};videoId:string;expectedUrl:string;url:string;body:number[]},nonce:string){
  const {source,videoId,expectedUrl,url,body,id}=request;
  if(location.href!==source?.pageUrl||!/^[\w-]{11}$/.test(videoId)||!/^[\da-f-]{36}$/.test(id)||!/^[\da-f-]{36}$/.test(nonce)||
    !['www.youtube.com','youtube.com','m.youtube.com'].includes(location.hostname)||!Array.isArray(body)||body.length>131072||!body.every(n=>Number.isInteger(n)&&n>=0&&n<=255))return false;
  let destination:URL,expected:URL;
  try{destination=new URL(url);expected=new URL(expectedUrl);}catch{return false;}
  if(destination.protocol!=='https:'||destination.port||destination.username||destination.password||!/(?:^|\.)googlevideo\.com$/.test(destination.hostname)||destination.pathname!=='/videoplayback'||!destination.searchParams.get('id')||destination.searchParams.get('id')!==expected.searchParams.get('id'))return false;
  const matches=()=>location.href===source.pageUrl&&[...document.querySelectorAll<HTMLElement>('#movie_player,.html5-video-player')].slice(0,8).some(player=>{
    try{return Reflect.get(player,'getPlayerResponse')?.call(player)?.videoDetails?.videoId===videoId&&!player.querySelector('video')?.mediaKeys;}catch{return false;}
  });
  if(!matches())return false;
  const pair=new MessageChannel();const port=pair.port1;
  const controller=new AbortController();
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  let credit:(()=>void)|undefined;
  let timer:ReturnType<typeof setTimeout>;
  const abort=()=>{controller.abort();credit?.();};
  const touch=()=>{clearTimeout(timer);timer=setTimeout(abort,45000);};
  const wait=()=>new Promise<void>(resolve=>{credit=resolve;});
  let ready=wait();
  port.onmessage=({data})=>{if(data?.type==='cancel')abort();else if(data?.type==='ready'||data?.type==='read'){touch();const resolve=credit;credit=undefined;resolve?.();}};
  window.addEventListener('pagehide',abort,{once:true});
  document.addEventListener('snagly-cancel-'+id,abort,{once:true});
  touch();window.postMessage({type:'snagly-sabr-channel',nonce},location.origin,[pair.port2]);
  try{
    await ready;controller.signal.throwIfAborted();
    const nativeFetch=Reflect.get(window,Symbol.for('snagly.sabr.nativeFetch.v1'));
    const response=await (typeof nativeFetch==='function'?nativeFetch:fetch).call(window,destination.href,{method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/x-protobuf','Accept':'application/vnd.yt-ump'},body:new Uint8Array(body),signal:controller.signal});
    if(!matches())throw new Error('Publication changed');
    ready=wait();port.postMessage({type:'headers',status:response.status,contentType:(response.headers.get('content-type')??'application/octet-stream').slice(0,128)});
    if(!response.ok||!response.body){await response.body?.cancel();await ready;port.postMessage({type:'end'});return true;}
    reader=response.body.getReader();
    let identityChecked=Date.now();
    let pending:Uint8Array|undefined;let offset=0;let total=0;
    while(true){
      await ready;controller.signal.throwIfAborted();
      if(location.href!==source.pageUrl||Date.now()-identityChecked>2000&&!matches())throw new Error('Publication changed');
      if(Date.now()-identityChecked>2000)identityChecked=Date.now();
      if(!pending||offset===pending.length){const part=await reader!.read();if(part.done){port.postMessage({type:'end'});return true;}pending=part.value;offset=0;total+=pending.length;if(total>64*1024*1024)throw new Error('SABR response too large');}
      const bytes=pending.slice(offset,offset+64*1024);offset+=bytes.length;
      ready=wait();port.postMessage({type:'chunk',bytes:bytes.buffer},[bytes.buffer]);
    }
  }catch{port.postMessage({type:'error'});return false;}
  finally{clearTimeout(timer!);controller.abort();void reader?.cancel().catch(()=>{});port.close();window.removeEventListener('pagehide',abort);document.removeEventListener('snagly-cancel-'+id,abort);}
}
