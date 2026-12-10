import {downloadMetrics,type DownloadMetrics} from './download-metrics.ts';
export type DownloadRecord={
  id:string;filename:string;source?:{tabId:number};phase:'preparing'|'saving'|'started'|'complete'|'error'|'cancelled';
  text:string;updated:number;downloadId?:number;code?:string;detail?:string;stage?:string;transport?:'file'|'stream';metrics?:DownloadMetrics;
};
export function validDownloadRecord(value:unknown):value is DownloadRecord {
  if(!value||typeof value!=='object')return false;const r=value as DownloadRecord;
  return typeof r.id==='string'&&/^[\da-f-]{36}$/.test(r.id)&&typeof r.filename==='string'&&/^[\w.-]{1,160}\.(mp4|mp3)$/.test(r.filename)&&
    ['preparing','saving','started','complete','error','cancelled'].includes(r.phase)&&typeof r.text==='string'&&r.text.length<=300&&
    Number.isFinite(r.updated)&&(!r.source||Number.isInteger(r.source.tabId)&&r.source.tabId>=0)&&
    (r.downloadId===undefined||Number.isInteger(r.downloadId)&&r.downloadId>=0)&&(r.metrics===undefined||!!downloadMetrics(r.metrics));
}
