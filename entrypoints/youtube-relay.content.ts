import {browser} from 'wxt/browser';
import {SABR_CHUNK_BYTES} from '../src/sabr-transport';

export default defineContentScript({
  matches:['https://www.youtube.com/*','https://youtube.com/*','https://m.youtube.com/*'],
  runAt:'document_start',
  main(){
    browser.runtime.onConnect.addListener(port=>{
      if(port.name!=='snagly-sabr-page'||port.sender?.id!==browser.runtime.id)return;
      let nonce:string|undefined;
      let channel:MessagePort|undefined;
      let waiting=false;
      let headers=false;
      let stopped=false;
      const stop=()=>{if(stopped)return;stopped=true;window.removeEventListener('message',attach);window.removeEventListener('pagehide',hide);channel?.postMessage({type:'cancel'});channel?.close();};
      const fail=()=>{if(stopped)return;port.postMessage({type:'error'});stop();};
      const hide=()=>fail();
      const attach=(event:MessageEvent)=>{
        if(stopped||event.source!==window||event.origin!==location.origin||event.data?.type!=='snagly-sabr-channel'||event.data.nonce!==nonce||event.ports.length!==1||channel)return;
        const attached=event.ports[0]!;channel=attached;window.removeEventListener('message',attach);
        attached.onmessage=({data})=>{
          if(stopped)return;
          if(data?.type==='headers'&&!headers&&Number.isInteger(data.status)&&data.status>=200&&data.status<600&&typeof data.contentType==='string'&&data.contentType.length<=128){headers=true;port.postMessage(data);}
          else if(data?.type==='chunk'&&headers&&waiting&&data.bytes instanceof ArrayBuffer&&data.bytes.byteLength<=SABR_CHUNK_BYTES){
            waiting=false;
            const bytes=new Uint8Array(data.bytes);const strings:string[]=[];
            for(let i=0;i<bytes.length;i+=8192)strings.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
            port.postMessage({type:'chunk',body:btoa(strings.join(''))});
          }else if(data?.type==='end'){port.postMessage({type:'end'});stop();}
          else fail();
        };
        attached.postMessage({type:'ready'});
      };
      port.onMessage.addListener(message=>{
        if(stopped)return;
        if(message?.type==='prepare'&&!nonce&&/^[\da-f-]{36}$/.test(message.nonce)){
          nonce=message.nonce;window.addEventListener('message',attach);port.postMessage({type:'ready'});
        }else if(message?.type==='read'&&headers&&channel&&!waiting){waiting=true;channel.postMessage({type:'read'});}
        else fail();
      });
      port.onDisconnect.addListener(stop);
      window.addEventListener('pagehide',hide,{once:true});
    });
  },
});
