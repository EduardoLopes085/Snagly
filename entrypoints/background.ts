import { browser } from 'wxt/browser';
import {validStreamSpec} from '../src/stream-types';
import type {createStreamHost} from '../src/stream-host';
import {youtubeSabrStream,youtubeSabrPlayback,youtubePlayerRequest} from '../src/youtube-target';
import type {SabrRelay} from '../src/stream-types';
import {confirmNativeDownload} from '../src/native-download';
import {lastDownload,writeDownload} from '../src/download-session';
import {createLocalDownloader} from '../src/local-download';
import {observeNetworkMedia} from '../src/network-observer';

const patterns = ['https://*.x.com/*','https://*.twitter.com/*','https://*.instagram.com/*','https://*.facebook.com/*','https://www.youtube.com/*','https://youtube.com/*','https://m.youtube.com/*'];

export default defineBackground(() => {
  const local=createLocalDownloader();
  const networkMedia=observeNetworkMedia();
  browser.runtime.onConnect.addListener(port=>{
    if(port.name!=='snagly-sabr-stream'||port.sender?.id!==browser.runtime.id||
      port.sender?.url!==browser.runtime.getURL('/stream.html'))return;
    let page:ReturnType<typeof browser.tabs.connect>|undefined;
    let started=false;let closed=false;let timer:ReturnType<typeof setTimeout>;
    const close=()=>{if(closed)return;closed=true;clearTimeout(timer);page?.disconnect();port.disconnect();};
    const fail=()=>{if(closed)return;port.postMessage({type:'error'});close();};
    const touch=()=>{clearTimeout(timer);timer=setTimeout(fail,60000);};
    port.onDisconnect.addListener(close);touch();
    port.onMessage.addListener(message=>{
      if(closed)return;touch();
      if(message?.type==='start'&&!started){
        started=true;const r=message.request as SabrRelay;
        if(!r?.source||!Number.isInteger(r.source.tabId)||r.source.tabId<0||!validStreamSpec({kind:'sabr',scope:'YouTube',maxHeight:360,filename:'video.mp4',source:r.source,sabr:{videoId:r.videoId,url:r.expectedUrl,ustreamerConfig:'AQ==',formats:[{}],request:r.body}})||!/^[\da-f-]{36}$/.test(r.id)||typeof r.url!=='string'||r.url.length>16384){fail();return;}
        const nonce=crypto.randomUUID();
        try{page=browser.tabs.connect(r.source.tabId,{name:'snagly-sabr-page',frameId:0});}catch{fail();return;}
        page.onDisconnect.addListener(fail);
        page.onMessage.addListener(reply=>{
          if(closed)return;touch();
          if(reply?.type==='ready'){
            void browser.scripting.executeScript({target:{tabId:r.source.tabId},world:'MAIN',func:youtubeSabrStream,args:[r,nonce]}).then(results=>{if(results[0]?.result===false)fail();},fail);
          }else if(['headers','chunk','end','error'].includes(reply?.type)){
            port.postMessage(reply);if(reply.type==='end'||reply.type==='error')close();
          }else fail();
        });
        page.postMessage({type:'prepare',nonce});
      }else if(message?.type==='read'&&page)page.postMessage({type:'read'});
      else fail();
    });
  });
  let firefoxHost:ReturnType<typeof createStreamHost>|undefined;
  let creating:Promise<void>|undefined;
  const cancelledJobs=new Set<string>();
  const readContext=async(r:SabrRelay)=>{
    if(!r?.source||!Number.isInteger(r.source.tabId)||r.source.tabId<0||typeof r.source.pageUrl!=='string'||typeof r.expectedUrl!=='string')return;
    const [result]=await browser.scripting.executeScript({target:{tabId:r.source.tabId},world:'MAIN',func:youtubeSabrPlayback,args:[r.source.pageUrl,r.videoId,r.expectedUrl]});
    return result?.result?.request;
  };
  const reloadSession=async(r:SabrRelay,token?:string)=>{
    if(!r?.source||!validStreamSpec({kind:'sabr',scope:'YouTube',maxHeight:360,filename:'video.mp4',source:r.source,sabr:{videoId:r.videoId,url:r.expectedUrl,ustreamerConfig:'AQ==',formats:[{}]}})||token!==undefined&&(typeof token!=='string'||token.length>16384))return;
    const {lookupYouTube}=await import('../src/youtube');
    const result=await lookupYouTube(r.videoId,async body=>{
      const [reply]=await browser.scripting.executeScript({target:{tabId:r.source.tabId},world:'MAIN',func:youtubePlayerRequest,args:[r.source.pageUrl,r.videoId,body,r.id]});
      return reply?.result;
    },token);
    return result.sabr;
  };
  const beginNative=async(url:string,filename:string,jobId:string)=>{
    if(!url.startsWith('blob:'+browser.runtime.getURL('/'))||!/^[\w.-]{1,160}\.(mp4|mp3)$/.test(filename))throw new Error('Arquivo de streaming inválido.');
    const id=await browser.downloads.download({url,filename,conflictAction:'uniquify'});
    await writeDownload(record=>record?.id===jobId?{...record,phase:'saving',downloadId:id,text:'Arquivo encaminhado ao navegador.',updated:Date.now()}:record);
    const [item]=await browser.downloads.search({id});
    if(!item||item.state==='interrupted')throw new Error('O navegador recusou o arquivo de streaming.');
    if(item.state==='complete'&&item.fileSize>0)await writeDownload(record=>record?.id===jobId?{...record,phase:'complete',text:'Download concluído no navegador.',updated:Date.now()}:record);
    return {id,terminal:item.state==='complete'};
  };
  const confirmNative=(id:number)=>confirmNativeDownload(id,async id=>(await browser.downloads.search({id}))[0]);
  const host=async()=>{
    if(import.meta.env.BROWSER==='firefox'){
      if(!firefoxHost){const {createStreamHost}=await import('../src/stream-host');firefoxHost=createStreamHost({nativeDownload:beginNative,confirmNative,directRelay:true,context:readContext,reload:reloadSession,event:event=>{void rememberEvent(event);void browser.runtime.sendMessage(event).catch(()=>{});}});}
      return;
    }
    if(await browser.offscreen.hasDocument())return;
    creating??=browser.offscreen.createDocument({url:'stream.html',reasons:['BLOBS','WORKERS'],justification:'Montar streaming em arquivos temporários e entregar o arquivo ao navegador.'}).finally(()=>{creating=undefined;});
    await creating;
  };
  browser.downloads.onChanged.addListener(delta=>{
    if(delta.state?.current!=='complete'&&delta.state?.current!=='interrupted')return;
    const state=delta.state.current;
    void local.terminal(delta.id,state,delta.error?.current).then(handled=>{
      if(!handled)void writeDownload(record=>record?.downloadId===delta.id&&!['error','cancelled','complete'].includes(record.phase)?{...record,phase:state==='complete'?'complete':'error',text:state==='complete'?'Download concluído no navegador.':'O navegador interrompeu o download. Consulte seus downloads e tente novamente.',updated:Date.now()}:record);
    });
    if(firefoxHost){void firefoxHost.terminal(delta.id,state);return;}
    if(import.meta.env.BROWSER!=='firefox')void browser.runtime.sendMessage({to:'snagly-stream-host',type:'terminal',downloadId:delta.id,state}).catch(()=>{});
  });
  const rememberEvent=(event:{jobId:string;phase:string;text?:string;downloadId?:number;code?:string;detail?:string})=>writeDownload(record=>{
    if(record?.id!==event.jobId)return record;
    if(record.phase==='complete'&&event.phase!=='error')return record;
    return {...record,phase:event.phase==='progress'?record.phase:['started','complete','error','cancelled'].includes(event.phase)?event.phase as 'started'|'complete'|'error'|'cancelled':record.phase,
      text:(event.text??record.text).slice(0,300),updated:Date.now(),downloadId:event.downloadId??record.downloadId,code:event.code,detail:event.detail};
  });
  browser.runtime.onMessage.addListener((message,sender)=>{
    if(sender.id!==browser.runtime.id)return;
    const fromPopup=sender.url?.split('?')[0]===browser.runtime.getURL('/popup.html');
    if(fromPopup&&message?.type==='snagly-network-media')return networkMedia(message.request);
    if(fromPopup&&message?.type==='snagly-local-start')return local.start(message.request);
    if(fromPopup&&message?.type==='snagly-local-cancel'&&typeof message.id==='string')return local.cancel(message.id).then(()=>({ok:true}));
    if(fromPopup&&message?.type==='snagly-native-status'&&Number.isInteger(message.id))return browser.downloads.search({id:message.id}).then(items=>items[0]?{id:items[0].id,state:items[0].state,bytesReceived:items[0].bytesReceived,fileSize:items[0].fileSize}:null);
    if(fromPopup&&message?.type==='snagly-open-downloads')return browser.tabs.create({url:import.meta.env.BROWSER==='firefox'?'about:downloads':'chrome://downloads/'}).then(()=>({ok:true}));
    if(fromPopup&&message?.type==='snagly-stream-status')return(async()=>{
      const native=local.status();if(native)return native;
      const active=firefoxHost?firefoxHost.status():import.meta.env.BROWSER!=='firefox'&&await browser.offscreen.hasDocument()?await browser.runtime.sendMessage({to:'snagly-stream-host',type:'status'}).catch(()=>null):null;
      if(active)return active;
      const record=await lastDownload();if(!record)return null;
      if(record.phase==='preparing'){
        const interrupted={...record,phase:'error' as const,text:'A preparação foi interrompida antes de iniciar o download no navegador.',updated:Date.now()};
        await writeDownload(()=>interrupted);return interrupted;
      }
      return record;
    })();
    if(fromPopup&&message?.type==='snagly-stream-start')return(async()=>{
      if(!/^[\da-f-]{36}$/.test(message.id)||!validStreamSpec(message.spec))throw new Error('Trabalho de streaming inválido.');
      await writeDownload(()=>({id:message.id,filename:message.spec.filename,source:message.spec.source?{tabId:message.spec.source.tabId}:undefined,phase:'preparing',text:'Preparando o arquivo em segundo plano…',updated:Date.now()}));
      await host();
      if(cancelledJobs.delete(message.id)){
        if(firefoxHost)await firefoxHost.cancel(message.id);
        else await browser.runtime.sendMessage({to:'snagly-stream-host',type:'cancel',id:message.id}).catch(()=>{});
        throw new Error('Download cancelado.');
      }
      if(firefoxHost)await firefoxHost.start(message.id,message.spec);
      else await browser.runtime.sendMessage({to:'snagly-stream-host',type:'start',id:message.id,spec:message.spec});
      return {ok:true};
    })();
    if(fromPopup&&message?.type==='snagly-stream-cancel')return(async()=>{
      if(!/^[\da-f-]{36}$/.test(message.id))return;
      cancelledJobs.add(message.id);
      if(cancelledJobs.size>100)cancelledJobs.delete(cancelledJobs.values().next().value!);
      if(firefoxHost)await firefoxHost.cancel(message.id);
      else await browser.runtime.sendMessage({to:'snagly-stream-host',type:'cancel',id:message.id}).catch(()=>{});
      return {ok:true};
    })();
    const fromHost=sender.url===browser.runtime.getURL('/stream.html');
    if(fromHost&&message?.type==='snagly-stream-event'){void rememberEvent(message);return;}
    if(fromHost&&message?.type==='snagly-sabr-context')return readContext(message.request);
    if(fromHost&&message?.type==='snagly-sabr-reload')return reloadSession(message.request,message.token);
    if(fromHost&&message?.type==='snagly-stream-ready')return beginNative(message.url,message.filename,message.jobId);
    if(fromHost&&message?.type==='snagly-stream-confirm'&&Number.isInteger(message.id))return confirmNative(message.id);
    if(fromHost&&message?.type==='snagly-stream-idle'&&import.meta.env.BROWSER!=='firefox')return browser.offscreen.closeDocument().then(()=>({ok:true}));
  });
  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== 'snagly-download') return;
    const popupUrl = browser.runtime.getURL('/popup.html');
    if (sender.id !== browser.runtime.id ||
        sender.url?.split('?')[0] !== popupUrl ||
        typeof message.url !== 'string' ||
        typeof message.filename !== 'string') return;
    return (async () => {
      const id = await browser.downloads.download({
        url: message.url,
        filename: message.filename,
        conflictAction: 'uniquify',
      });
      const [download] = await browser.downloads.search({ id });
      if (!download || download.state === 'interrupted') {
        throw new Error('O navegador não conseguiu iniciar o download.');
      }
      return { id };
    })();
  });
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({id:'snagly-download',title:'Baixar com Snagly',contexts:['page','video','link','image'],documentUrlPatterns:patterns});
  });
  browser.contextMenus.onClicked.addListener(async (info,tab) => {
    if(info.menuItemId !== 'snagly-download' || tab?.id === undefined) return;
    const params = new URLSearchParams({tab:String(tab.id)});
    const [context] = await browser.scripting.executeScript({
      target:{tabId:tab.id},
      func:() => ({
        pageUrl:location.href,
        token:document.querySelector('[data-snagly-context]')?.getAttribute('data-snagly-context'),
      }),
    }).catch(() => []);
    const selected = info.linkUrl ?? context?.result?.pageUrl ?? info.pageUrl;
    if(selected) params.set('post',selected);
    const token = context?.result?.token;
    if(token && /^[\da-f-]{36}$/.test(token)) params.set('target',token);
    await browser.windows.create({url:browser.runtime.getURL('/popup.html')+'?'+params,type:'popup',width:960,height:680});
  });
});
