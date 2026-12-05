export const STREAM_HEIGHTS = [144,240,360,480,720,1080,1440,2160] as const;

export type SabrVideoChoice = {
  itag:number;height:number;fps?:number;codec:'avc'|'vp9'|'av1';label:string;
};

// Shared by the selector and worker so a requested quality cannot silently
// become another resolution, frame rate or codec during download.
export function sabrVideoChoices(formats:Record<string,unknown>[]):SabrVideoChoice[] {
  const choices:SabrVideoChoice[]=[];
  for(const raw of formats.slice(0,100)){
    if(!raw||typeof raw!=='object'||!Number.isInteger(raw.itag)||Number(raw.itag)<=0||
      raw.drmFamilies&&(!Array.isArray(raw.drmFamilies)||raw.drmFamilies.length)||raw.drmTrackType)continue;
    const mime=typeof raw.mimeType==='string'?raw.mimeType:'';
    if(!/^video\/(?:mp4|webm)\s*;/.test(mime))continue;
    const codec=/\bavc[13]\./.test(mime)?'avc':/\bvp(?:09|9)(?:\.|["\s,])/.test(mime)?'vp9':/\bav01\./.test(mime)?'av1':undefined;
    if(!codec)continue;
    const quality=typeof raw.qualityLabel==='string'?raw.qualityLabel:'';
    const color=raw.colorInfo as {transferCharacteristics?:unknown}|undefined;
    if(/HDR/i.test(quality)||typeof color?.transferCharacteristics==='string'&&/SMPTEST2084|ARIB_STD_B67/.test(color.transferCharacteristics))continue;
    const labelHeight=Number(/^(\d+)p/.exec(quality)?.[1]);
    const height=labelHeight||Number(raw.height);
    if(!STREAM_HEIGHTS.includes(height as typeof STREAM_HEIGHTS[number]))continue;
    const fps=typeof raw.fps==='number'&&Number.isFinite(raw.fps)&&raw.fps>0&&raw.fps<=60?raw.fps:undefined;
    if(raw.fps!==undefined&&!fps)continue;
    const label=height+'p'+(fps?' · '+Number(fps.toFixed(2))+' fps':'')+(height===2160?' · 4K':'');
    choices.push({itag:Number(raw.itag),height,fps,codec,label});
  }
  const rank={avc:0,vp9:1,av1:2};
  choices.sort((a,b)=>a.height-b.height||(a.fps??0)-(b.fps??0)||rank[a.codec]-rank[b.codec]||a.itag-b.itag);
  // Prefer H.264 where quality and frame rate match; keep VP9/AV1 when needed
  // for higher resolutions or 60 fps. MP4 can hold all three without encoding.
  return choices.filter((choice,index,list)=>index===list.findIndex(other=>other.height===choice.height&&other.fps===choice.fps));
}

export function selectSabrVideo(formats:Record<string,unknown>[],maxHeight:number,itag?:number) {
  const choices=sabrVideoChoices(formats).filter(choice=>choice.height<=maxHeight);
  if(itag!==undefined)return choices.find(choice=>choice.itag===itag&&choice.height===maxHeight);
  return choices.sort((a,b)=>b.height-a.height||(b.fps??0)-(a.fps??0))[0];
}
