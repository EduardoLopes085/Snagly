import {browser} from 'wxt/browser';
import {NetworkMediaIndex,networkSelection,networkSite} from './network-media';

export function observeNetworkMedia(){
  const index=new NetworkMediaIndex();
  browser.webRequest.onHeadersReceived.addListener((details):undefined=>{
    if(details.statusCode<200||details.statusCode>=300)return;
    const origin=details.initiator??('originUrl' in details?String(details.originUrl):'');if(!networkSite(origin))return;
    const headers=details.responseHeaders??[];
    const get=(key:string)=>headers.find(h=>h.name.toLowerCase()===key)?.value??'';
    const mime=get('content-type').split(';')[0]!.trim().toLowerCase();
    const range=/^bytes \d+-\d+\/(\d+)$/.exec(get('content-range'));
    const size=Number(range?.[1]??get('content-length'));
    index.add({url:details.url,tabId:details.tabId,frameId:details.frameId,documentId:details.documentId,origin:new URL(origin).origin,mime,size:Number.isSafeInteger(size)&&size>0?size:undefined});
    return undefined;
  },{urls:['https://video.twimg.com/*','https://*.cdninstagram.com/*','https://*.fbcdn.net/*','https://*.googlevideo.com/*']},['responseHeaders']);
  browser.tabs.onRemoved.addListener(id=>index.clear(id));
  // Invalidate at the start of a real document navigation. tabs.onUpdated can
  // arrive after the new media headers, or describe a same-document SPA update.
  // Neither event should erase observations from the selected current document.
  browser.webRequest.onBeforeRequest.addListener((details):undefined=>{index.clear(details.tabId);return undefined;},{
    urls:['https://*.x.com/*','https://*.twitter.com/*','https://*.instagram.com/*','https://*.facebook.com/*','https://*.youtube.com/*'],
    types:['main_frame'],
  });
  browser.permissions.onRemoved.addListener(()=>{void browser.tabs.query({}).then(tabs=>tabs.forEach(t=>{if(t.id!==undefined)index.clear(t.id);}));});
  return async(request:{tabId:number;pageUrl:string;token:string})=>{
    if(!Number.isInteger(request?.tabId)||request.tabId<0||typeof request.pageUrl!=='string'||request.pageUrl.length>16384||!networkSite(request.pageUrl)||typeof request.token!=='string')return [];
    const [result]=await browser.scripting.executeScript({target:{tabId:request.tabId,frameIds:[0]},func:networkSelection,args:[request.token]}).catch(()=>[]);
    if(!result?.result||result.result.pageUrl!==request.pageUrl)return [];
    return index.lookup({tabId:request.tabId,frameId:0,documentId:result.documentId,...result.result});
  };
}
