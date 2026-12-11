import {MAX_STREAM_BYTES,type StreamSpec} from './stream-types.ts';
import {selectSabrVideo} from './stream-quality.ts';

export function estimateStreamBytes(spec:StreamSpec){
  const plan=spec.sabr;if(!plan)return undefined;
  const choice=selectSabrVideo(plan.formats,spec.maxHeight,spec.videoItag);
  const video=spec.audio?undefined:plan.formats.find(format=>format.itag===choice?.itag);
  const audios=plan.formats.filter(format=>typeof format.mimeType==='string'&&format.mimeType.startsWith('audio/mp4')&&(!format.audioChannels||Number(format.audioChannels)<=2));
  const size=(format:Record<string,unknown>|undefined)=>{
    if(!format)return 0;
    const bytes=Number(format.contentLength);if(Number.isFinite(bytes)&&bytes>0)return bytes;
    const bitrate=Number(format.averageBitrate??format.bitrate),duration=Number(format.approxDurationMs);
    return Number.isFinite(bitrate)&&bitrate>0&&Number.isFinite(duration)&&duration>0?bitrate*duration/8000:0;
  };
  const audio=Math.max(0,...audios.map(size));const bytes=size(video)+audio;
  return bytes>0?Math.ceil(bytes*1.05):undefined;
}

export function checkStreamBudget(spec:StreamSpec,storage?:{quota?:number;usage?:number}){
  const expected=estimateStreamBytes(spec);
  const maximum=spec.audio?64*1024*1024:MAX_STREAM_BYTES;
  if(expected&&expected>maximum)throw new Error(spec.audio?'O áudio estimado excede o limite de 64 MB.':'O arquivo estimado excede o limite de 16 GB.');
  if(storage&&Number.isFinite(storage.quota)&&Number.isFinite(storage.usage)){
    const free=storage.quota!-storage.usage!;
    const temporary=(expected??0)*(spec.kind==='sabr'?2:1);
    if(free<temporary+16*1024*1024)throw new Error('O navegador não tem espaço temporário suficiente para preparar este arquivo.');
  }
  return expected;
}
