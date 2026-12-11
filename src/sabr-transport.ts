import {browser} from 'wxt/browser';
import type {SabrRelay} from './stream-types';
import {youtubeSabrStream} from './youtube-target';

export const SABR_CHUNK_BYTES=64*1024;
export type SabrChunkMessage={type:'headers';status:number;contentType:string}|{type:'chunk';body:string}|{type:'end'}|{type:'error'};

// Runtime ports carry bounded JSON messages. Only this small block is converted
// to base64; transfer ownership of its decoded buffer directly to the worker.
export function openSabrTransport(request:SabrRelay,emit:(message:Record<string,unknown>,transfer?:Transferable[])=>void,direct=false){
  const port=direct?browser.tabs.connect(request.source.tabId,{name:'snagly-sabr-page',frameId:0}):browser.runtime.connect({name:'snagly-sabr-stream'});
  let closed=false;
  const close=()=>{if(closed)return;closed=true;port.disconnect();};
  port.onMessage.addListener((message:SabrChunkMessage)=>{
    if(closed)return;
    if(direct&&(message as {type:string})?.type==='ready'){
      void browser.scripting.executeScript({target:{tabId:request.source.tabId},world:'MAIN',func:youtubeSabrStream,args:[request,nonce]}).then(results=>{if(results[0]?.result===false&&!closed){emit({type:'error'});close();}},()=>{if(!closed){emit({type:'error'});close();}});return;
    }
    if(message?.type==='chunk'){
      if(typeof message.body!=='string'||message.body.length>Math.ceil(SABR_CHUNK_BYTES/3)*4){emit({type:'error'});close();return;}
      try{const raw=atob(message.body);const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);emit({type:'chunk',bytes:bytes.buffer},[bytes.buffer]);}
      catch{emit({type:'error'});close();}
    }else if(message?.type==='headers'&&Number.isInteger(message.status)&&message.status>=200&&message.status<600&&typeof message.contentType==='string'&&message.contentType.length<=128){emit(message);}
    else if(message?.type==='end'||message?.type==='error'){emit(message);close();}
    else {emit({type:'error'});close();}
  });
  port.onDisconnect.addListener(()=>{if(!closed){closed=true;emit({type:'error'});}});
  const nonce=crypto.randomUUID();
  port.postMessage(direct?{type:'prepare',nonce}:{type:'start',request});
  return {read:()=>{if(!closed)port.postMessage({type:'read'});},close};
}
