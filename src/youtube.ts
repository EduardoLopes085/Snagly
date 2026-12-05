import { Innertube, Misc } from 'youtubei.js/web';
import {streamUrl,validStreamSpec,type SabrPlan} from './stream-types.ts';

type Fields = Record<string, any>;
export type YouTubeChoice = {url:string;quality:string;filename:string;host:string;mediaKey:string};
export type YouTubeResult = {
  videos:YouTubeChoice[];audioUrl?:string;title:string;posters:string[];playable?:boolean;sabr?:SabrPlan;hlsUrl?:string;
  status:'ok'|'separate-tracks'|'restricted'|'live'|'unavailable'|'adaptive-stream'|'player-challenge'|'client-error';
};

export function youtubeMediaUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 16384) return;
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/(?:^|\.)googlevideo\.com$/.test(url.hostname) || url.pathname !== '/videoplayback' ||
      ['range','bytestart','byteend'].some(key => url.searchParams.has(key)) ||
      url.searchParams.get('source') === 'yt_live_broadcast') return;
  // 'n' needs a player transform. Never offer an unprocessed URL as a download.
  if (url.searchParams.has('n')) return;
  url.hash = '';
  return url.href;
}

export function youtubeFormats(value: unknown, videoId: string): YouTubeResult {
  const empty: YouTubeResult = {videos:[],title:'YouTube',posters:[],status:'unavailable'};
  if (!/^[\w-]{11}$/.test(videoId) || !value || typeof value !== 'object') return empty;
  const data = value as Fields;
  if (data.videoDetails?.videoId && data.videoDetails.videoId !== videoId) return empty;
  const playability = data.playabilityStatus?.status;
  if (['LOGIN_REQUIRED','AGE_CHECK_REQUIRED','CONTENT_CHECK_REQUIRED'].includes(playability)) return {...empty,status:'restricted'};
  if (playability === 'ERROR') return {...empty,status:'client-error'};
  if (data.videoDetails?.videoId !== videoId) return empty;
  const title = typeof data.videoDetails.title === 'string' ? data.videoDetails.title.slice(0,200) : 'YouTube';
  const base = {...empty,title,posters:['https://i.ytimg.com/vi/'+videoId+'/hqdefault.jpg'],playable:playability === 'OK'};
  if (data.videoDetails.isLiveContent === true) return {...base,status:'live'};
  if (playability !== 'OK') return base;
  const hlsUrl=streamUrl(data.streamingData?.hlsManifestUrl,'YouTube');
  let sabrPlan:SabrPlan|undefined;
  const config=data.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig;
  const sabrUrl=streamUrl(data.streamingData?.serverAbrStreamingUrl,'YouTube');
  if(sabrUrl&&typeof config==='string'&&Array.isArray(data.streamingData?.adaptiveFormats)) {
    const candidates=data.streamingData.adaptiveFormats.slice(0,100).filter((f:Fields)=>f&&typeof f==='object'&&!f.drmFamilies?.length&&!f.drmTrackType&&Number.isInteger(f.itag)&&typeof f.mimeType==='string'&&typeof f.lastModified==='string');
    const plan={videoId,url:sabrUrl,ustreamerConfig:config,formats:candidates} satisfies SabrPlan;
    if(validStreamSpec({kind:'sabr',scope:'YouTube',sabr:plan,filename:'video.mp4',maxHeight:720}))sabrPlan=plan;
  }
  const videos: YouTubeChoice[] = [];
  const audio: {url:string;bitrate:number}[] = [];
  const formats = [data.streamingData?.formats,data.streamingData?.adaptiveFormats]
    .flatMap(list => Array.isArray(list) ? list.slice(0,100) : []);
  let separate = false;
  let challenge = false;
  for (const raw of formats) {
    if (!raw || typeof raw !== 'object' || raw.drmTrackType ||
        raw.drmFamilies?.length || raw.type === 'FORMAT_STREAM_TYPE_OTF') continue;
    if (raw.signatureCipher || raw.cipher) { challenge = true; continue; }
    try {
      const candidate = new URL(raw.url);
      if (candidate.searchParams.has('n')) {
        candidate.searchParams.delete('n');
        if (youtubeMediaUrl(candidate.href)) challenge = true;
      }
    } catch { /* A format can omit its URL when the player uses SABR. */ }
    const url = youtubeMediaUrl(raw.url);
    if (!url || typeof raw.mimeType !== 'string') continue;
    // Use the library's format model; avoid its remote player evaluator entirely.
    let format: InstanceType<typeof Misc.Format>;
    try { format = new Misc.Format(raw); } catch { continue; }
    if (format.has_video && !format.has_audio) separate = true;
    if (format.has_audio && !format.has_video && /^audio\/mp4(?:;|$)/.test(format.mime_type)) {
      audio.push({url,bitrate:Number(raw.bitrate)||0});
    }
    if (!format.has_video || !format.has_audio || !/^video\/mp4(?:;|$)/.test(format.mime_type)) continue;
    const height = format.height;
    if (!Number.isInteger(height) || height! < 1 || height! > 16384 || videos.some(item => item.url === url)) continue;
    const fps=typeof raw.fps==='number'&&Number.isFinite(raw.fps)&&raw.fps>0&&raw.fps<=240?raw.fps:undefined;
    videos.push({url,quality:height+'p'+(fps?' · '+fps+' fps':''),filename:'YouTube-'+videoId+'.mp4',host:new URL(url).host,mediaKey:'YouTube:'+videoId});
  }
  const audioUrl = audio.sort((a,b) => b.bitrate-a.bitrate)[0]?.url ?? videos[0]?.url;
  const sabr = typeof data.streamingData?.serverAbrStreamingUrl === 'string' &&
    data.streamingData.serverAbrStreamingUrl.length > 0;
  return {...base,videos,audioUrl,sabr:sabrPlan,hlsUrl,status:videos.length ? 'ok' : separate || audioUrl ? 'separate-tracks'
    : sabr ? 'adaptive-stream' : challenge ? 'player-challenge' : 'unavailable'};
}

// An unsuccessful fallback must not contradict the playable page's metadata.
export function mergeYouTubeResults(local: YouTubeResult, fetched: YouTubeResult): YouTubeResult {
  if (local.status === 'restricted' || local.status === 'live' || local.videos.length) return local;
  if (fetched.videos.length) return fetched;
  if (local.audioUrl) return local;
  if (fetched.audioUrl) return fetched;
  if(local.sabr||local.hlsUrl)return local;
  if (local.playable && fetched.status === 'restricted') return local;
  if (['adaptive-stream','player-challenge','separate-tracks'].includes(local.status) &&
      ['restricted','client-error','unavailable'].includes(fetched.status)) return local;
  return fetched;
}

export async function lookupYouTube(videoId: string, transport: (body:string) => Promise<string | undefined>,reloadToken?:string) {
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error('Vídeo do YouTube inválido.');
  if(reloadToken!==undefined&&(typeof reloadToken!=='string'||reloadToken.length>16384))throw new Error('Contexto de renovação inválido.');
  const youtube = await Innertube.create({
    retrieve_player:false,generate_session_locally:true,retrieve_innertube_config:false,enable_session_cache:false,
    fetch: async (input,init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/youtubei/v1/player' ||
          typeof init?.body !== 'string') throw new Error('Consulta do YouTube não permitida.');
      const response = await transport(init.body);
      if (!response || response.length > 2_000_000) throw new Error('O YouTube não respondeu à consulta.');
      return new Response(response,{headers:{'Content-Type':'application/json'}});
    },
  });
  const response = await youtube.actions.execute('/player',{
    videoId,client:'WEB',racyCheckOk:true,contentCheckOk:true,
    playbackContext:{contentPlaybackContext:{vis:0,splay:false,lactMilliseconds:'-1'},...(reloadToken?{reloadPlaybackContext:{reloadPlaybackParams:{token:reloadToken}}}:{})},
  });
  return youtubeFormats(response.data,videoId);
}
