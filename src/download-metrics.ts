export type DownloadMetrics={bytes?:number;total?:number;speed?:number;estimated?:boolean;finalSize?:number;scope:'source'|'file'};
const valid=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=32*1024**3;
export function downloadMetrics(value:unknown):DownloadMetrics|undefined {
  if(!value||typeof value!=='object')return;
  const v=value as Record<string,unknown>;
  if(v.scope!=='source'&&v.scope!=='file')return;
  for(const key of ['bytes','total','speed','finalSize'])if(v[key]!==undefined&&!valid(v[key]))return;
  if(v.estimated!==undefined&&typeof v.estimated!=='boolean')return;
  return {scope:v.scope,bytes:v.bytes as number|undefined,total:v.total as number|undefined,speed:v.speed as number|undefined,finalSize:v.finalSize as number|undefined,estimated:v.estimated as boolean|undefined};
}
export function formatBytes(value:number){
  const units=['B','KiB','MiB','GiB'];let index=0;
  while(value>=1024&&index<units.length-1){value/=1024;index++;}
  return new Intl.NumberFormat('pt-BR',{maximumFractionDigits:index?1:0}).format(value)+' '+units[index];
}
