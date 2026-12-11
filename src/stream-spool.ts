type SyncFile={read:(buffer:Uint8Array,options:{at:number})=>number;write:(buffer:Uint8Array,options:{at:number})=>number;truncate:(size:number)=>void;close:()=>void};
const BLOCK=256*1024;
const RECYCLE=16*1024*1024;

// SABR can deliver many video segments before any audio (or vice versa). Drain
// each track independently to disk so the protocol never waits for the muxer
// while that muxer waits for the other track in the very same response.
export function spoolStream(source:ReadableStream<Uint8Array>,file:SyncFile,signal:AbortSignal){
  const reader=source.getReader();
  let written=0,read=0,ended=false,closed=false;
  let failure:unknown;
  let wake:(()=>void)|undefined;
  let controller!:ReadableStreamDefaultController<Uint8Array>;
  const notify=()=>{const resolve=wake;wake=undefined;resolve?.();};
  const dispose=()=>{
    if(closed)return;closed=true;signal.removeEventListener('abort',abort);notify();
    void reader.cancel().catch(()=>{});file.close();
  };
  const abort=()=>{failure=signal.reason??new DOMException('Aborted','AbortError');controller.error(failure);dispose();};
  const stream=new ReadableStream<Uint8Array>({
    start(c){controller=c;},
    async pull(c){
      try{
        while(read===written&&!ended&&!closed&&!failure)await new Promise<void>(resolve=>{wake=resolve;});
        if(failure)throw failure;
        if(closed)return;
        if(read===written&&ended){c.close();dispose();return;}
        const bytes=new Uint8Array(Math.min(BLOCK,written-read));
        let offset=0;
        while(offset<bytes.length){const count=file.read(bytes.subarray(offset),{at:read+offset});if(count<=0)throw new Error('O arquivo temporário de mídia não pôde ser lido.');offset+=count;}
        read+=bytes.length;
        if(read===written&&written>=RECYCLE&&!ended){file.truncate(0);read=0;written=0;}
        c.enqueue(bytes);
      }catch(error){c.error(error);dispose();}
    },
    cancel:dispose,
  });
  signal.addEventListener('abort',abort,{once:true});
  const done=(async()=>{
    try{
      signal.throwIfAborted();
      while(!closed){
        const part=await reader.read();if(part.done)break;
        if(closed)break;signal.throwIfAborted();
        let offset=0;
        while(offset<part.value.length){
          const count=file.write(part.value.subarray(offset,offset+BLOCK),{at:written});
          if(count<=0)throw new Error('O arquivo temporário de mídia não pôde ser gravado.');written+=count;offset+=count;
        }
        notify();
      }
    }catch(error){
      failure=error;if(!closed){controller.error(error);dispose();}
    }finally{ended=true;notify();try{reader.releaseLock();}catch{/* Cancel may still be completing. */}}
  })();
  return {stream,dispose,done};
}

export async function diskSpool(source:ReadableStream<Uint8Array>,directory:FileSystemDirectoryHandle,name:string,signal:AbortSignal){
  const handle=await directory.getFileHandle(name,{create:true});
  const opener=handle as FileSystemFileHandle&{createSyncAccessHandle?:()=>Promise<SyncFile>};
  if(typeof opener.createSyncAccessHandle!=='function')throw new Error('O navegador não oferece o armazenamento necessário para este streaming.');
  const file=await opener.createSyncAccessHandle();
  return spoolStream(source,file,signal);
}
