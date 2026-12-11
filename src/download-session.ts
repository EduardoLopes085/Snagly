import {browser} from 'wxt/browser';
import {validDownloadRecord,type DownloadRecord} from './download-record';
const key='snaglyLastDownload';
let queue=Promise.resolve();
export async function lastDownload(){
  await queue;const value=(await browser.storage.session.get(key))[key];
  return validDownloadRecord(value)&&Date.now()-value.updated<2*60*60*1000?value:undefined;
}
export function writeDownload(change:(current:DownloadRecord|undefined)=>DownloadRecord|undefined){
  const next=queue.then(async()=>{
    const value=(await browser.storage.session.get(key))[key];const current=validDownloadRecord(value)?value:undefined;
    const record=change(current);if(!record||!validDownloadRecord(record))return;
    await browser.storage.session.set({[key]:record});
    const text=record.phase==='error'?'!':record.phase==='complete'?'✓':record.phase==='cancelled'?'':record.phase==='started'?'↓':'…';
    await browser.action.setBadgeText({text});
    await browser.action.setBadgeBackgroundColor({color:record.phase==='error'?'#b91c1c':'#2563eb'});
    await browser.action.setTitle({title:'Snagly · '+record.text});
  });
  queue=next.catch(()=>{});return next;
}
