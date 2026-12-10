import {STREAM_HEIGHTS,selectSabrVideo} from './stream-quality.ts';
import type {DownloadMetrics} from './download-metrics';
export type StreamScope = 'X'|'Instagram'|'Facebook'|'YouTube';
export type SabrPlan = {
  videoId:string;url:string;ustreamerConfig:string;formats:Record<string,unknown>[];
  request?:number[];
};
export type StreamSpec = {
  kind:'hls'|'sabr';scope:StreamScope;filename:string;maxHeight:number;
  url?:string;sabr?:SabrPlan;audio?:{bitrate:number;sampleRate:number};videoItag?:number;
  source?:{tabId:number;pageUrl:string};
};
export type SabrRelay={id:string;source:{tabId:number;pageUrl:string};videoId:string;expectedUrl:string;url:string;body:number[]};
export type StreamEvent = {type:'snagly-stream-event';jobId:string;phase:'progress'|'started'|'complete'|'error'|'cancelled';text?:string;downloadId?:number;code?:string;detail?:string;stage?:string;metrics?:DownloadMetrics};
export const MAX_STREAM_BYTES = 16*1024*1024*1024;
export const MAX_STREAM_SECONDS = 7200;

export function streamUrl(value: unknown, scope: StreamScope) {
  if (typeof value !== 'string' || value.length > 16384) return;
  let url: URL;
  try { url=new URL(value); } catch { return; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return;
  const host=url.hostname;
  const allowed=scope==='YouTube' ? /(?:^|\.)googlevideo\.com$/.test(host)
    : scope==='X' ? host==='video.twimg.com'
    : /(?:^|\.)fbcdn\.net$/.test(host) || (scope==='Instagram' && /(?:^|\.)cdninstagram\.com$/.test(host));
  return allowed ? url.href : undefined;
}

export function validStreamSpec(value: unknown): value is StreamSpec {
  if (!value || typeof value!=='object') return false;
  const v=value as StreamSpec;
  if (!['hls','sabr'].includes(v.kind) || !['X','Instagram','Facebook','YouTube'].includes(v.scope) ||
      !STREAM_HEIGHTS.includes(v.maxHeight as typeof STREAM_HEIGHTS[number]) || typeof v.filename!=='string' ||
      !/^[\w.-]{1,160}\.(?:mp4|mp3)$/.test(v.filename)) return false;
  if (v.audio && (![128,192,320].includes(v.audio.bitrate) || ![44100,48000].includes(v.audio.sampleRate))) return false;
  if(v.videoItag!==undefined&&(!Number.isInteger(v.videoItag)||v.audio||v.kind!=='sabr'||!Array.isArray(v.sabr?.formats)||!selectSabrVideo(v.sabr.formats,v.maxHeight,v.videoItag)))return false;
  if (v.kind==='hls') return !!streamUrl(v.url,v.scope);
  const s=v.sabr;
  if(v.kind==='sabr'&&v.source){
    if(!Number.isInteger(v.source.tabId)||v.source.tabId<0||typeof v.source.pageUrl!=='string'||v.source.pageUrl.length>16384)return false;
    try{const page=new URL(v.source.pageUrl);if(page.protocol!=='https:'||page.port||page.username||page.password||!['youtube.com','www.youtube.com','m.youtube.com'].includes(page.hostname))return false;}catch{return false;}
  }
  return v.scope==='YouTube' && !!s && /^[\w-]{11}$/.test(s.videoId) &&
    !!streamUrl(s.url,'YouTube') && new URL(s.url).pathname==='/videoplayback' &&
    typeof s.ustreamerConfig==='string' && /^[\w+/=-]{1,131072}$/.test(s.ustreamerConfig) &&
    Array.isArray(s.formats) && s.formats.length>0 && s.formats.length<=100 &&
    (!s.request || (Array.isArray(s.request) && s.request.length<=131072 && s.request.every(n=>Number.isInteger(n)&&n>=0&&n<=255)));
}
