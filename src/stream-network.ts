import {MAX_STREAM_BYTES,streamUrl,type StreamScope} from './stream-types.ts';
import {StreamFailure} from './stream-errors.ts';

export function checkHlsPlaylist(text:string) {
  if (text.length>1_000_000 || !text.trimStart().startsWith('#EXTM3U')) throw new Error('Playlist HLS inválida ou grande demais.');
  for(const line of text.split(/\r?\n/))if(/^\s*#EXT-X-(?:SESSION-)?KEY\s*:/.test(line)&&!/\bMETHOD\s*=\s*NONE(?:\s*,|\s*$)/.test(line))throw new Error('HLS criptografado ou protegido não é suportado.');
  if (/^\s*#EXTINF:/m.test(text) && !/^\s*#EXT-X-ENDLIST\s*$/m.test(text)) throw new Error('Esta versão salva HLS sob demanda. Transmissões ao vivo ainda não são suportadas.');
  if (/^\s*#EXT-X-(?:PART:|PRELOAD-HINT:)/m.test(text)) throw new Error('HLS de baixa latência ainda não é suportado.');
}

export function streamFetch(scope:StreamScope,signal:AbortSignal,progress:(bytes:number)=>void,fetcher:typeof fetch=fetch,sabr=false):typeof fetch {
  let bytes=0;
  let requests=0;
  return async(input,init) => {
    const raw=input instanceof Request?input.url:String(input);
    const url=streamUrl(raw,scope);
    if (!url || ++requests>20000) throw new Error('O streaming solicitou um endereço não permitido ou excedeu o limite de segmentos.');
    signal.throwIfAborted();
    const timeout=new AbortController();
    const waiting=async<T>(operation:()=>Promise<T>)=>{
      const timer=setTimeout(()=>timeout.abort(new StreamFailure('network','O servidor do vídeo ficou sem responder por muito tempo. Tente novamente.','request-timeout')),60000);
      try{return await operation();}catch(error){throw timeout.signal.aborted?timeout.signal.reason:error;}finally{clearTimeout(timer);}
    };
    const requestHeaders=new Headers(init?.headers??(input instanceof Request?input.headers:undefined));
    if(/\.m3u8(?:[?#]|$)/i.test(url))requestHeaders.delete('Range');
    const response=await waiting(()=>fetcher(url,{...init,headers:requestHeaders,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,timeout.signal,...(init?.signal?[init.signal]:[])])}));
    if(!response.ok&&sabr){await response.body?.cancel().catch(()=>{});return new Response(null,{status:response.status,headers:{'Content-Type':response.headers.get('content-type')??'application/octet-stream'}});}
    if (!response.ok || !response.body) {await response.body?.cancel().catch(()=>{});throw new Error('O servidor recusou um segmento do vídeo.');}
    const reader=response.body.getReader();
    const read=()=>waiting(()=>reader.read());
    const leading:Uint8Array<ArrayBuffer>[]=[];let leadingSize=0;let ended=false;
    try{while(leadingSize<64&&!ended){const chunk=await read();ended=chunk.done;if(!chunk.done){leading.push(chunk.value);leadingSize+=chunk.value.byteLength;}}}
    catch(error){await reader.cancel().catch(()=>{});throw error;}
    const prefix=new Uint8Array(Math.min(64,leadingSize));let offset=0;
    for(const chunk of leading){const count=Math.min(prefix.length-offset,chunk.length);prefix.set(chunk.subarray(0,count),offset);offset+=count;if(offset===prefix.length)break;}
    let responseBytes=0;
    const looksLikePlaylist=/^\uFEFF?\s*#EXTM3U/.test(new TextDecoder().decode(prefix));
    const body=new ReadableStream<Uint8Array<ArrayBuffer>>({
      async pull(controller) {
        try {
          signal.throwIfAborted();
          const chunk=leading.length?{done:false as const,value:leading.shift()!}:ended?{done:true as const}:await read();
          if(chunk.done){controller.close();return;}
          bytes+=chunk.value.byteLength;
          responseBytes+=chunk.value.byteLength;
          if(responseBytes>64*1024*1024)throw new Error('O segmento excedeu o limite de 64 MB.');
          if(bytes>MAX_STREAM_BYTES) throw new Error('O streaming excedeu o limite de 16 GB por download.');
          progress(bytes);
          controller.enqueue(chunk.value);
        } catch(error){await reader.cancel().catch(()=>{});controller.error(error);}
      },
      cancel:reason=>reader.cancel(reason),
    });
    const headers=new Headers(response.headers);
    const wrapped=new Response(body,{status:response.status,headers});
    if(looksLikePlaylist || /\.m3u8(?:[?#]|$)/i.test(url) || /(?:mpegurl|m3u8)/i.test(headers.get('content-type')??'')) {
      const chunks:Uint8Array<ArrayBuffer>[]=[];
      const r=wrapped.body!.getReader();let size=0;
      try {
        while(true){const {value,done}=await r.read();if(done)break;size+=value.byteLength;if(size>1_000_000)throw new Error('Playlist HLS grande demais.');chunks.push(value);}
      } finally {await r.cancel().catch(()=>{});}
      const text=await new Blob(chunks).text();
      checkHlsPlaylist(text);
      headers.delete('content-encoding');headers.delete('content-range');headers.set('content-length',String(new TextEncoder().encode(text).byteLength));
      return new Response(text,{status:200,headers});
    }
    return wrapped;
  };
}
