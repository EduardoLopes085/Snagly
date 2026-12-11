export type NetworkSite='X'|'Instagram'|'Facebook'|'YouTube';
export type NetworkMedia={url:string;kind:'mp4'|'hls'|'dash';size?:number;tabId:number;frameId:number;documentId?:string;origin:string;seen:number};
export function networkSite(value:string):NetworkSite|undefined {
  try{const u=new URL(value);if(u.protocol!=='https:'||u.port||u.username||u.password)return;
    const h=u.hostname.replace(/^(?:www|m|mobile)\./,'');
    return h==='x.com'||h==='twitter.com'?'X':h==='instagram.com'?'Instagram':h==='facebook.com'?'Facebook':h==='youtube.com'?'YouTube':undefined;
  }catch{return;}
}
export function mediaDestination(value:string,site:NetworkSite){
  try{const u=new URL(value);if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||value.length>16384)return false;
    return site==='X'?u.hostname==='video.twimg.com':site==='YouTube'?/(?:^|\.)googlevideo\.com$/.test(u.hostname):/(?:^|\.)fbcdn\.net$/.test(u.hostname)||site==='Instagram'&&/(?:^|\.)cdninstagram\.com$/.test(u.hostname);
  }catch{return false;}
}
export function classifyNetworkMedia(url:string,mime:string):NetworkMedia['kind']|undefined {
  const path=new URL(url).pathname;
  if(/\.(?:m4s|ts|aac)(?:$)/i.test(path))return;
  if(/\.m3u8$/i.test(path)||/^(?:application|audio)\/(?:vnd\.apple\.mpegurl|x-mpegurl)$/i.test(mime))return 'hls';
  if(/\.mpd$/i.test(path)||mime==='application/dash+xml')return 'dash';
  // A video MIME alone can describe one adaptive segment. Require a complete
  // MP4 resource name before offering it as an ordinary file.
  if(/\.mp4$/i.test(path)&&(!mime||mime==='video/mp4'||mime==='application/octet-stream'))return 'mp4';
}
export class NetworkMediaIndex {
  private entries:NetworkMedia[]=[];
  private now:()=>number;
  constructor(now:()=>number=Date.now){this.now=now;}
  clear(tabId:number){this.entries=this.entries.filter(v=>v.tabId!==tabId);}
  add(value:Omit<NetworkMedia,'seen'|'kind'>&{mime:string}){
    const site=networkSite(value.origin);
    if(!site||!Number.isInteger(value.tabId)||value.tabId<0||!Number.isInteger(value.frameId)||value.frameId<0||!mediaDestination(value.url,site))return;
    const kind=classifyNetworkMedia(value.url,value.mime);if(!kind)return;
    this.prune();this.entries=this.entries.filter(v=>!(v.tabId===value.tabId&&v.frameId===value.frameId&&v.url===value.url));
    if(this.entries.filter(v=>v.tabId===value.tabId).length>=128){const oldest=this.entries.findIndex(v=>v.tabId===value.tabId);this.entries.splice(oldest,1);}
    const {mime,...entry}=value;
    this.entries.push({...entry,kind,seen:this.now()});if(this.entries.length>512)this.entries.shift();
  }
  lookup(query:{tabId:number;pageUrl:string;frameId:number;documentId?:string;urls:string[];mediaIds:string[]}){
    this.prune();const site=networkSite(query.pageUrl);if(!site)return [];
    const origin=new URL(query.pageUrl).origin;
    const urls=new Set(query.urls.filter(u=>mediaDestination(u,site)).slice(0,16));
    const ids=query.mediaIds.filter(id=>/^\d{6,24}$/.test(id)).slice(0,8);
    return this.entries.filter(v=>v.tabId===query.tabId&&v.frameId===query.frameId&&v.origin===origin&&(!query.documentId||!v.documentId||query.documentId===v.documentId)&&
      (urls.has(v.url)||site==='X'&&ids.some(id=>new RegExp('/(?:ext_tw_video|amplify_video)/'+id+'/').test(new URL(v.url).pathname))))
      .map(({url,kind,size})=>({url,kind,size}));
  }
  private prune(){const cutoff=this.now()-10*60*1000;this.entries=this.entries.filter(v=>v.seen>=cutoff);}
}
// executeScript serializes this function. Read only the previously selected
// element; never use all media or performance entries as a feed-wide fallback.
export function networkSelection(token:string){
  if(!/^[\da-f-]{36}$/.test(token))return;
  const element=document.querySelector<HTMLVideoElement>('[data-snagly-selected="'+token+'"]');
  if(!element||element.mediaKeys)return;
  const urls=[element.currentSrc,element.src,...[...element.querySelectorAll('source')].map(s=>s.src)].filter(u=>/^https:/.test(u)).slice(0,16);
  const id=/\/(?:ext_tw_video_thumb|amplify_video_thumb)\/(\d{6,24})\//.exec(element.poster??'')?.[1];
  return {pageUrl:location.href,urls,mediaIds:id?[id]:[]};
}
