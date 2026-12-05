import {browser} from 'wxt/browser';
import {createStreamHost} from '../../src/stream-host';
const host=createStreamHost({
  context:request=>browser.runtime.sendMessage({type:'snagly-sabr-context',request}),
  reload:(request,token)=>browser.runtime.sendMessage({type:'snagly-sabr-reload',request,token}),
  nativeDownload:(url,filename,jobId)=>browser.runtime.sendMessage({type:'snagly-stream-ready',url,filename,jobId}),
  confirmNative:id=>browser.runtime.sendMessage({type:'snagly-stream-confirm',id}),
  event:event=>{void browser.runtime.sendMessage(event).catch(()=>{});},
  idle:()=>{void browser.runtime.sendMessage({type:'snagly-stream-idle'}).catch(()=>{});},
});
browser.runtime.onMessage.addListener((message,sender)=>{
  if(sender.id!==browser.runtime.id||message?.to!=='snagly-stream-host')return;
  if(message.type==='start')return host.start(message.id,message.spec).then(()=>({ok:true}));
  if(message.type==='cancel')return host.cancel(message.id).then(()=>({ok:true}));
  if(message.type==='terminal'&&['complete','interrupted'].includes(message.state))return host.terminal(message.downloadId,message.state).then(()=>({ok:true}));
  if(message.type==='status')return Promise.resolve(host.status()??null);
});
