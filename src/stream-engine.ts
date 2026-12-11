import {Input,UrlSource,HLS_FORMATS,MP4,WEBM,ReadableStreamSource,Output,Mp4OutputFormat,StreamTarget,EncodedPacketSink,EncodedVideoPacketSource,EncodedAudioPacketSource,type InputVideoTrack,type InputAudioTrack} from 'mediabunny';
import {streamFetch} from './stream-network.ts';
import {MAX_STREAM_BYTES,MAX_STREAM_SECONDS,validStreamSpec,type StreamSpec,type SabrPlan} from './stream-types.ts';
import {mergeNativeSabr} from './sabr-context';
import {selectSabrVideo} from './stream-quality';
import {interleavePackets} from './stream-packets';
import {checkStreamBudget} from './stream-budget';
import {describeSabrError,StreamFailure} from './stream-errors';
import {diskSpool} from './stream-spool';

export async function runStream(spec:StreamSpec,id:string,signal:AbortSignal,report:(text:string)=>void,sabrTransport?:typeof fetch,refreshContext?:()=>Promise<number[]|undefined>,reloadSession?:(token?:string)=>Promise<SabrPlan|undefined>) {
  if(!validStreamSpec(spec)||!/^[\da-f-]{36}$/.test(id))throw new Error('Trabalho de streaming inválido.');
  const expected=checkStreamBudget(spec,await navigator.storage.estimate().catch(()=>undefined));
  const root=await navigator.storage.getDirectory();
  const jobs=await root.getDirectoryHandle('snagly-streams',{create:true});
  const directory=await jobs.getDirectoryHandle(id,{create:true});
  const file=await directory.getFileHandle(spec.audio?'source.m4a':'output.mp4',{create:true});
  const writable=await file.createWritable();
  let last=0;
  const fetcher=streamFetch(spec.scope,signal,bytes=>{
    if(Date.now()-last>500){last=Date.now();report('Preparando arquivo… '+(bytes/1048576).toFixed(1)+' MB'+(expected?' · cerca de '+Math.min(99,Math.floor(bytes/expected*100))+'%':''));}
  },spec.kind==='sabr'&&sabrTransport?sabrTransport:fetch,spec.kind==='sabr');
  const inputs:Input[]=[];
  const spools:Awaited<ReturnType<typeof diskSpool>>[]=[];
  let sabr:{abort:()=>Promise<unknown>}|undefined;
  let sabrFailure:Error|undefined;
  let output:Output|undefined;
  try {
    let video:InputVideoTrack|null=null;
    let audio:InputAudioTrack|null=null;
    if(spec.kind==='hls') {
      const input=new Input({source:new UrlSource(spec.url!,{fetchFn:fetcher,maxCacheSize:2*1024*1024,parallelism:2,getRetryDelay:n=>n<2?0.3:null}),formats:HLS_FORMATS});
      inputs.push(input);
      const tracks=await input.getVideoTracks();
      const heights=await Promise.all(tracks.map(async track=>({track,height:await track.getDisplayHeight()})));
      heights.sort((a,b)=>b.height-a.height);
      video=heights.find(item=>item.height<=spec.maxHeight)?.track??null;
      audio=video?await video.getPrimaryPairableAudioTrack():await input.getPrimaryAudioTrack();
      if(spec.audio)video=null;
    } else {
      const {SabrStream}=await import('googlevideo/sabr-stream');
      const {buildSabrFormat,Logger,LogLevel}=await import('googlevideo/utils');
      const {VideoPlaybackAbrRequest}=await import('googlevideo/protos');
      Logger.getInstance().setLogLevels(LogLevel.NONE);
      const plan=spec.sabr!;
      let nativeBytes=plan.request?new Uint8Array(plan.request):undefined;
      let native=nativeBytes?VideoPlaybackAbrRequest.decode(nativeBytes):undefined;
      let refreshed=0;
      let refreshing:Promise<void>|undefined;
      const refresh=async(force=false)=>{
        if(refreshing)return refreshing;
        if(!refreshContext||!force&&Date.now()-refreshed<3000)return;
        refreshed=Date.now();
        refreshing=(async()=>{
          const bytes=await refreshContext();
          if(bytes?.length){const next=VideoPlaybackAbrRequest.decode(new Uint8Array(bytes));if(next.streamerContext){native=next;nativeBytes=new Uint8Array(bytes);}}
        })().finally(()=>{refreshing=undefined;});
        return refreshing;
      };
      let token:string|undefined;
      const proof=native?.streamerContext?.poToken;
      if(proof?.length)token=btoa(Array.from(proof,b=>String.fromCharCode(b)).join(''));
      const nativeConfig=native?.videoPlaybackUstreamerConfig;
      const ustreamerConfig=nativeConfig?.length?btoa(Array.from(nativeConfig,b=>String.fromCharCode(b)).join('')):plan.ustreamerConfig;
      const sabrFetch:typeof fetch=async(input,init)=>{
        await refresh();
        if(native?.streamerContext&&init?.body instanceof Uint8Array){
          const generated=VideoPlaybackAbrRequest.decode(init.body);
          const context=generated.streamerContext;
          const original=native.streamerContext;
          const contexts=new Map([...original.sabrContexts,...(context?.sabrContexts??[])].map(item=>[item.type,item]));
          generated.streamerContext={...original,...context,
            poToken:original.poToken??context?.poToken,playbackCookie:context?.playbackCookie??original.playbackCookie,
            sabrContexts:[...contexts.values()],unsentSabrContexts:[...new Set([...original.unsentSabrContexts,...(context?.unsentSabrContexts??[])])]};
          const encoded=VideoPlaybackAbrRequest.encode(generated).finish();
          return fetcher(input,{...init,body:new Uint8Array(mergeNativeSabr(encoded,nativeBytes!)).buffer});
        }
        return fetcher(input,init);
      };
      const formats=plan.formats.map(raw=>buildSabrFormat(raw as never));
      let renewals=0;
      const stream=new SabrStream({videoId:plan.videoId,serverAbrStreamingUrl:plan.url,videoPlaybackUstreamerConfig:ustreamerConfig,
        formats,poToken:token,clientInfo:native?.streamerContext?.clientInfo??{clientName:1},fetchFunction:sabrFetch,videoHighWaterMark:1024*1024,audioHighWaterMark:512*1024,
        callbacks:{
          ...(refreshContext?{onMintPoToken:async()=>{await refresh(true);const proof=native?.streamerContext?.poToken;if(!proof?.length)throw new StreamFailure('session','O YouTube ainda não disponibilizou uma sessão válida para este vídeo. Atualize a página e tente novamente.');return proof;}}:{}),
          ...(reloadSession?{onReloadPlayerResponse:async(context?:{reloadPlaybackParams?:{token?:string}})=>{
            signal.throwIfAborted();
            if(++renewals>2)throw new StreamFailure('reload','O YouTube pediu renovações repetidas da sessão. Atualize a página e tente novamente.');
            report('Renovando a sessão do vídeo…');
            const next=await reloadSession(context?.reloadPlaybackParams?.token);
            signal.throwIfAborted();
            if(next?.videoId!==plan.videoId||!validStreamSpec({...spec,sabr:next}))throw new StreamFailure('reload','Não foi possível renovar a sessão do vídeo. Atualize a página e tente novamente.');
            plan.url=next.url;plan.ustreamerConfig=next.ustreamerConfig;plan.formats=next.formats;
            await refresh(true);
            report('Sessão renovada. Continuando o download…');
            return {serverAbrStreamingUrl:next.url,videoPlaybackUstreamerConfig:next.ustreamerConfig};
          }}:{}),
        }});
      sabr=stream;
      let rejected=0;
      stream.on('streamProtectionStatusUpdate',status=>{
        if(status.status===1)rejected=0;
        if(status.status===3&&(!refreshContext||++rejected>=3)){
          sabrFailure=new Error('O YouTube recusou a sessão deste download SABR. Atualize a página e tente novamente.');
          for(const input of inputs)input.dispose();void stream.abort().catch(()=>{});
        }
      });
      stream.on('error',error=>{sabrFailure??=describeSabrError(error);for(const input of inputs)input.dispose();});
      const choice=selectSabrVideo(plan.formats,spec.maxHeight,spec.videoItag);
      const chosen=choice&&formats.find(format=>format.itag===choice.itag);
      if(!spec.audio&&!chosen)throw new Error('A qualidade de vídeo escolhida não está disponível. Busque a mídia novamente.');
      const selected=stream.start({isPostLiveDvr:false,maxRetries:2,stallDetectionMs:10000,
        enabledTrackTypes:spec.audio?1:0,videoFormat:chosen,
        audioFormat:list=>list.filter(f=>f.hasAudio&&!f.hasVideo&&f.mimeType?.startsWith('audio/mp4')&&(!f.numChannels||f.numChannels<=2)).sort((a,b)=>Number(b.isOriginal)-Number(a.isOriginal)||b.bitrate-a.bitrate)[0],
        audioPreferences:{container:'mp4',preferredAudioCodec:'aac'}});
      const inputFor=async(source:ReadableStream<ArrayBufferView>,name:string)=>{
        const normalized=source.pipeThrough(new TransformStream<ArrayBufferView,Uint8Array>({transform:(view,c)=>c.enqueue(new Uint8Array(view.buffer,view.byteOffset,view.byteLength))}));
        const spool=await diskSpool(normalized,directory,name,signal);spools.push(spool);
        const input=new Input({formats:[MP4,WEBM],source:new ReadableStreamSource(spool.stream,{maxCacheSize:4*1024*1024,handleUnhandledError:()=>{}})});
        inputs.push(input);return input;
      };
      const [videoInput,audioInput]=await Promise.all([!spec.audio?inputFor(selected.videoStream,'video-buffer'):undefined,inputFor(selected.audioStream,'audio-buffer')]);
      [video,audio]=await Promise.all([videoInput?.getPrimaryVideoTrack()??null,audioInput.getPrimaryAudioTrack()]);
      if(sabrFailure)throw sabrFailure;
    }
    signal.throwIfAborted();
    if(!audio||(!video&&!spec.audio))throw new Error('O streaming não forneceu as faixas de áudio e vídeo necessárias.');
    const sink=new WritableStream({write:async(chunk:{position:number;data:Uint8Array<ArrayBuffer>})=>{
      signal.throwIfAborted();
      if(chunk.position+chunk.data.byteLength>(spec.audio?64*1024*1024:MAX_STREAM_BYTES))throw new Error(spec.audio?'O áudio excedeu o limite de 64 MB.':'O arquivo excedeu o limite de 16 GB.');
      await writable.write({type:'write',position:chunk.position,data:chunk.data});
    }});
    output=new Output({format:new Mp4OutputFormat({fastStart:'fragmented',minimumFragmentDuration:2}),target:new StreamTarget(sink,{chunked:true,chunkSize:1024*1024})});
    const audioCodec=await audio.getCodec();
    if(audioCodec!=='aac')throw new Error('A faixa de áudio não é compatível com MP4/AAC nesta versão.');
    const a=new EncodedAudioPacketSource(audioCodec);
    const aConfig=await audio.getDecoderConfig();
    output.addAudioTrack(a);
    let v:EncodedVideoPacketSource|undefined;
    let vConfig:VideoDecoderConfig|null=null;
    if(video){const codec=await video.getCodec();if(codec!=='avc'&&codec!=='vp9'&&codec!=='av1')throw new Error('A faixa de vídeo não é compatível com MP4 nesta versão.');v=new EncodedVideoPacketSource(codec);vConfig=await video.getDecoderConfig();output.addVideoTrack(v);}
    const abort=()=>{for(const input of inputs)input.dispose();void sabr?.abort().catch(()=>{});};
    signal.addEventListener('abort',abort,{once:true});
    await output.start();
    const tracks=[{track:audio,source:a,config:aConfig,count:0},...(video&&v?[{track:video,source:v,config:vConfig,count:0}]:[])];
    try {
      for await(const {index,packet} of interleavePackets(tracks.map(item=>new EncodedPacketSink(item.track).packets()),index=>tracks[index]!.source.close())) {
        signal.throwIfAborted();
        if(!Number.isFinite(packet.timestamp)||packet.timestamp>(spec.audio?600:MAX_STREAM_SECONDS))throw new Error(spec.audio?'O áudio excedeu o limite de dez minutos.':'Streaming limitado a duas horas por arquivo.');
        const item=tracks[index]!;
        await item.source.add(packet,item.count===0&&item.config?{decoderConfig:item.config} as never:undefined);item.count++;
      }
      for(const item of tracks)if(!item.count)throw new Error('O streaming terminou sem mídia utilizável.');
    }
    finally {signal.removeEventListener('abort',abort);}
    report('Finalizando o arquivo…');
    await output.finalize();
    await writable.close();
    return spec.audio?'source.m4a':'output.mp4';
  } catch(error) {
    for(const input of inputs)input.dispose();
    await sabr?.abort().catch(()=>{});
    await output?.cancel().catch(()=>{});
    await writable.abort().catch(()=>{});
    throw sabrFailure??error;
  } finally {for(const input of inputs)input.dispose();for(const spool of spools)spool.dispose();await sabr?.abort().catch(()=>{});}
}
