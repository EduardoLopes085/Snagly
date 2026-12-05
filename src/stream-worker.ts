import {runStream} from './stream-engine';
import type {StreamSpec,SabrPlan} from './stream-types';
import {StreamFailure} from './stream-errors';

let controller:AbortController|undefined;
type Pending={message:(data:any)=>void;fail:()=>void};
const pending=new Map<string,Pending>();
const contexts=new Map<string,(request?:number[])=>void>();
const reloads=new Map<string,(plan?:SabrPlan)=>void>();

self.onmessage=async({data}:{data:any})=>{
  if(data.type==='context-reply'){contexts.get(data.requestId)?.(data.request);return;}
  if(data.type==='reload-reply'){reloads.get(data.requestId)?.(data.plan);return;}
  if(data.type==='fetch-stream'){pending.get(data.requestId)?.message(data);return;}
  if(data.type==='cancel'){controller?.abort();return;}
  if(data.type!=='start'||controller)return;
  controller=new AbortController();
  const timeout=setTimeout(()=>controller?.abort(),2*60*60*1000);
  try {
    const relay:typeof fetch=async(input,init)=>{
      const requestId=crypto.randomUUID();
      const body=init?.body instanceof ArrayBuffer?new Uint8Array(init.body):init?.body instanceof Uint8Array?init.body:undefined;
      if(!body||body.length>131072)throw new Error('Trabalho SABR inválido.');
      const signal=AbortSignal.any([controller!.signal,...(init?.signal?[init.signal]:[])]);
      signal.throwIfAborted();
      return new Promise<Response>((resolve,reject)=>{
        let timer:ReturnType<typeof setTimeout>;
        let stream:ReadableStreamDefaultController<Uint8Array>|undefined;
        let waiting=false;let headers=false;let done=false;
        const cleanup=()=>{done=true;clearTimeout(timer);pending.delete(requestId);signal.removeEventListener('abort',fail);};
        const fail=()=>{if(done)return;cleanup();const error=new Error('O transporte SABR foi interrompido. Tente novamente.');stream?.error(error);reject(error);postMessage({type:'fetch-cancel',requestId});};
        const touch=()=>{clearTimeout(timer);timer=setTimeout(fail,60000);};
        pending.set(requestId,{fail,message:message=>{
          if(done)return;touch();
          if(message.kind==='headers'&&!headers&&Number.isInteger(message.status)&&message.status>=200&&message.status<600&&typeof message.contentType==='string'&&message.contentType.length<=128){
            headers=true;
            const readable=new ReadableStream<Uint8Array>({
              start(c){stream=c;},
              pull(){if(!done&&!waiting){waiting=true;postMessage({type:'fetch-read',requestId});}},
              cancel(){if(done)return;cleanup();postMessage({type:'fetch-cancel',requestId});},
            });
            resolve(new Response(readable,{status:message.status,headers:{'Content-Type':message.contentType}}));
          }else if(message.kind==='chunk'&&stream&&waiting&&message.bytes instanceof ArrayBuffer&&message.bytes.byteLength<=64*1024){waiting=false;stream.enqueue(new Uint8Array(message.bytes));}
          else if(message.kind==='end'&&stream){cleanup();stream.close();}
          else fail();
        }});
        signal.addEventListener('abort',fail,{once:true});touch();
        postMessage({type:'fetch',requestId,url:input instanceof Request?input.url:String(input),body:Array.from(body)});
      });
    };
    const refresh=()=>new Promise<number[]|undefined>(resolve=>{
      const requestId=crypto.randomUUID();const timer=setTimeout(()=>finish(),8000);
      const finish=(request?:number[])=>{clearTimeout(timer);contexts.delete(requestId);resolve(Array.isArray(request)&&request.length<=131072&&request.every(n=>Number.isInteger(n)&&n>=0&&n<=255)?request:undefined);};
      contexts.set(requestId,finish);postMessage({type:'context',requestId});
    });
    const reload=(token?:string)=>new Promise<SabrPlan|undefined>(resolve=>{
      const requestId=crypto.randomUUID();const timer=setTimeout(()=>finish(),20000);
      const finish=(plan?:SabrPlan)=>{clearTimeout(timer);reloads.delete(requestId);resolve(plan);};
      reloads.set(requestId,finish);postMessage({type:'reload',requestId,token});
    });
    const file=await runStream(data.spec as StreamSpec,data.id,controller.signal,text=>postMessage({type:'progress',text}),data.spec.source?relay:undefined,data.spec.source?refresh:undefined,data.spec.source?reload:undefined);
    postMessage({type:'ready',file});
  } catch(error) {
    const message=error instanceof Error&&error.name==='QuotaExceededError'?'O navegador não tem espaço temporário suficiente para preparar o arquivo.':error instanceof Error&&/^(?:O |A |Os |Esta |Este |Streaming|HLS|Playlist|Trabalho)/.test(error.message)?error.message:
      controller.signal.aborted?'Download cancelado.':'Não foi possível montar o streaming. Atualize a página e tente novamente.';
    postMessage({type:'error',message,code:error instanceof StreamFailure?error.code:undefined,detail:error instanceof StreamFailure?error.detail:undefined});
  } finally {clearTimeout(timeout);for(const request of [...pending.values()])request.fail();for(const finish of [...contexts.values()])finish();for(const finish of [...reloads.values()])finish();}
};
