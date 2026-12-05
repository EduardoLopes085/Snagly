import StreamWorker from './stream-worker?worker';
import {validStreamSpec,type StreamSpec,type StreamEvent,type SabrRelay,type SabrPlan} from './stream-types';
import {openSabrTransport} from './sabr-transport';

type HostOptions={nativeDownload:(url:string,filename:string,jobId:string)=>Promise<{id:number;terminal?:boolean}>;confirmNative:(id:number)=>Promise<{confirmed:boolean;terminal?:boolean}>;event:(event:StreamEvent)=>void;idle?:()=>void;directRelay?:boolean;context?:(request:SabrRelay)=>Promise<number[]|undefined>;reload?:(request:SabrRelay,token?:string)=>Promise<SabrPlan|undefined>};
type Job={id:string;spec:StreamSpec;worker:Worker;url?:string;downloadId?:number;cancelled:boolean;handedOff:boolean;controller:AbortController;relays:Map<string,ReturnType<typeof openSabrTransport>>;text:string};
export function createStreamHost(options:HostOptions) {
  const jobs=new Map<string,Job>();
  const earlyTerminal=new Map<number,'complete'|'interrupted'>();
  let cleanupPromise:Promise<void>|undefined;
  let preparing:string|undefined;
  let preparationCancelled=false;
  const directory=async()=> (await navigator.storage.getDirectory()).getDirectoryHandle('snagly-streams',{create:true});
  const remove=async(id:string)=>{
    for(let attempt=0;attempt<4;attempt++){
      try{await(await directory()).removeEntry(id,{recursive:true});return;}catch(error){if((error as DOMException).name==='NotFoundError')return;await new Promise(r=>setTimeout(r,150));}
    }
  };
  const cleanOrphans=()=>cleanupPromise??=(async()=>{
    const root=await directory();
    for await(const [name] of (root as FileSystemDirectoryHandle&{entries():AsyncIterable<[string,FileSystemHandle]>}).entries()) {
      if(/^[\da-f-]{36}$/.test(name))await remove(name);
    }
  })();
  const cleanup=async(job:Job)=>{
    job.cancelled=true;job.controller.abort();job.worker.terminate();
    for(const relay of job.relays.values())relay.close();job.relays.clear();
    if(job.url)URL.revokeObjectURL(job.url);
    await remove(job.id);jobs.delete(job.id);
    if(!jobs.size)options.idle?.();
  };
  const event=(job:Job,phase:StreamEvent['phase'],text?:string,downloadId?:number)=>{job.text=text??'';if(!job.cancelled)options.event({type:'snagly-stream-event',jobId:job.id,phase,text,downloadId});};
  return {
    status(){const job=[...jobs.values()][0];return job?{id:job.id,filename:job.spec.filename,source:job.spec.source,text:job.text,downloadId:job.downloadId,phase:job.handedOff?'started':job.downloadId!==undefined?'saving':'preparing'}:undefined;},
    async start(id:string,spec:StreamSpec) {
      if(!/^[\da-f-]{36}$/.test(id)||!validStreamSpec(spec))throw new Error('Trabalho de streaming inválido.');
      if(jobs.size||preparing)throw new Error('Aguarde o streaming atual terminar antes de iniciar outro.');
      preparing=id;preparationCancelled=false;
      try{await cleanOrphans();}
      finally{preparing=undefined;}
      if(preparationCancelled){if(!jobs.size)options.idle?.();return;}
      const worker=new StreamWorker();
      const job:Job={id,spec,worker,cancelled:false,handedOff:false,controller:new AbortController(),relays:new Map(),text:'Preparando o download…'};jobs.set(id,job);
      const fail=async(text:string,code?:string,detail?:string)=>{
        if(job.cancelled)return;
        const safeCode=typeof code==='string'&&/^[a-z-]{1,40}$/.test(code)?code:undefined;
        const safeDetail=typeof detail==='string'&&/^[a-z-]{1,40}$/.test(detail)?detail:undefined;
        options.event({type:'snagly-stream-event',jobId:job.id,phase:'error',text,code:safeCode,detail:safeDetail});await cleanup(job);
      };
      worker.onerror=()=>{void fail('O processamento do streaming falhou.');};
      worker.onmessage=async({data})=>{
        if(job.cancelled)return;
        if(data.type==='reload'&&spec.kind==='sabr'&&spec.source&&spec.sabr){
          let plan:SabrPlan|undefined;
          try{
            const next=await options.reload?.({id,source:spec.source,videoId:spec.sabr.videoId,expectedUrl:spec.sabr.url,url:spec.sabr.url,body:[]},data.token);
            if(next?.videoId===spec.sabr.videoId&&validStreamSpec({...spec,sabr:next})){plan=next;spec.sabr=next;}
          }catch{/* Return a safe renewal failure through the worker. */}
          if(!job.cancelled)worker.postMessage({type:'reload-reply',requestId:data.requestId,plan});return;
        }
        if(data.type==='context'&&spec.kind==='sabr'&&spec.source&&spec.sabr){
          let request:number[]|undefined;
          try{request=await options.context?.({id,source:spec.source,videoId:spec.sabr.videoId,expectedUrl:spec.sabr.url,url:spec.sabr.url,body:[]});}catch{/* Session refresh remains optional. */}
          if(!job.cancelled)worker.postMessage({type:'context-reply',requestId:data.requestId,request});return;
        }
        if(data.type==='fetch-read'){job.relays.get(data.requestId)?.read();return;}
        if(data.type==='fetch-cancel'){job.relays.get(data.requestId)?.close();job.relays.delete(data.requestId);return;}
        if(data.type==='fetch'&&spec.kind==='sabr'&&spec.source&&spec.sabr){
            if(job.relays.size>=2||typeof data.requestId!=='string'){await fail('O transporte SABR excedeu o limite de requisições.');return;}
            const transport=openSabrTransport({id,source:spec.source,videoId:spec.sabr.videoId,expectedUrl:spec.sabr.url,url:data.url,body:data.body},(message,transfer)=>{
              if(job.cancelled)return;
              worker.postMessage({...message,requestId:data.requestId,kind:message.type,type:'fetch-stream'},transfer??[]);
              if(message.type==='end'||message.type==='error')job.relays.delete(data.requestId);
            },options.directRelay);
            job.relays.set(data.requestId,transport);return;
        }
        if(data.type==='progress'){event(job,'progress',String(data.text).slice(0,200));return;}
        if(data.type==='error'){await fail(String(data.message).slice(0,300),data.code,data.detail);return;}
        if(data.type!=='ready')return;
        worker.terminate();
        for(const relay of job.relays.values())relay.close();job.relays.clear();
        try {
          if(!['output.mp4','source.m4a'].includes(data.file))throw new Error('Arquivo de streaming inválido.');
          const dir=await(await directory()).getDirectoryHandle(id);
          let file=await(await dir.getFileHandle(data.file)).getFile();
          if(spec.audio){
            event(job,'progress','Convertendo áudio…');
            const {encodeAudioBlob}=await import('./audio');
            const blob=await encodeAudioBlob(file,spec.audio.bitrate,spec.audio.sampleRate,text=>event(job,'progress',text),job.controller.signal);
            if(job.cancelled)return;
            const out=await(await dir.getFileHandle('output.mp3',{create:true})).createWritable();
            await blob.stream().pipeTo(out);file=await(await dir.getFileHandle('output.mp3')).getFile();
          }
          if(job.cancelled)return;
          if(!file.size)throw new Error('O arquivo final ficou vazio.');
          job.url=URL.createObjectURL(file);
          event(job,'progress','Entregando o arquivo ao gerenciador de downloads do navegador…');
          const result=await options.nativeDownload(job.url,spec.filename,job.id);
          job.downloadId=result.id;
          if(job.cancelled)return;
          const early=earlyTerminal.get(result.id);earlyTerminal.delete(result.id);
          if(early==='interrupted')throw new Error('O navegador interrompeu o download. Consulte os downloads do navegador e tente novamente.');
          const confirmation=early==='complete'||result.terminal?{confirmed:true,terminal:true}:await options.confirmNative(result.id);
          if(job.cancelled)return;
          if(!confirmation.confirmed){event(job,'progress','O arquivo foi encaminhado. O navegador ainda não confirmou a transferência; consulte seus downloads.',result.id);return;}
          job.handedOff=true;
          event(job,'started','Download entregue ao navegador.',result.id);
          if(confirmation.terminal)await cleanup(job);
        } catch(error){await fail(error instanceof Error?error.message:'Não foi possível entregar o arquivo ao navegador.');}
      };
      worker.postMessage({type:'start',id,spec});
    },
    async cancel(id:string) {
      if(preparing===id){preparationCancelled=true;return;}
      const job=jobs.get(id);
      if(!job){if(!jobs.size&&!preparing)options.idle?.();return;}
      if(job.downloadId!==undefined)return;
      event(job,'cancelled','Download cancelado.');await cleanup(job);
    },
    async terminal(downloadId:number,state:'complete'|'interrupted') {
      const job=[...jobs.values()].find(job=>job.downloadId===downloadId);
      if(job){
        event(job,state==='complete'?'complete':'error',state==='complete'?'Download concluído no navegador.':'O navegador interrompeu o download. Consulte seus downloads e tente novamente.',downloadId);
        await cleanup(job);
      }
      else if(jobs.size){earlyTerminal.set(downloadId,state);if(earlyTerminal.size>100)earlyTerminal.delete(earlyTerminal.keys().next().value!);}
    },
  };
}
