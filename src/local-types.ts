export type LocalDownloadRequest={id:string;videoId:string;height:number;fps:number;sourceTab:number;transport?:'file'|'stream';audio?:{bitrate:number;sampleRate:number}};
export function validLocalRequest(r:LocalDownloadRequest){
  return !!r&&/^[\da-f-]{36}$/.test(r.id)&&/^[\w-]{11}$/.test(r.videoId)&&[144,240,360,480,720,1080,1440,2160].includes(r.height)&&Number.isInteger(r.fps)&&r.fps>0&&r.fps<=60&&Number.isInteger(r.sourceTab)&&r.sourceTab>=0&&
    (r.transport===undefined||r.transport==='file'||r.transport==='stream')&&(!r.audio||[128,192,320].includes(r.audio.bitrate)&&[44100,48000].includes(r.audio.sampleRate));
}
export function validDirectYouTubeUrl(value:unknown){
  if(typeof value!=='string'||value.length>32768)return false;
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&/^(?:[a-z0-9-]+\.)*googlevideo\.com$/.test(u.hostname)&&u.pathname==='/videoplayback';}catch{return false;}
}
export function validLocalUrl(value:unknown,filename:string){
  if(typeof value!=='string'||value.length>256)return false;
  try{const url=new URL(value);return url.protocol==='http:'&&url.hostname==='127.0.0.1'&&Number(url.port)>0&&!url.username&&!url.password&&!url.search&&!url.hash&&new RegExp('^/[a-f0-9]{64}/'+filename.replace(/\./g,'\\.')+'$').test(url.pathname);}catch{return false;}
}
