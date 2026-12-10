const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=32*1024**3?value:undefined;
export function describeLocalProgress(value:Record<string,unknown>){
  const fmt=(v:number)=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1}).format(v);
  if(value.stage==='resolving')return {stage:'resolving' as const,text:'Consultando as fontes do vídeo no YouTube…'};
  if(value.stage==='processing')return {stage:'processing' as const,text:'Transferência concluída. Unindo as faixas ou convertendo o áudio…'};
  if(value.stage==='selected'){
    const height=number(value.height),fps=number(value.fps);
    if(!height||height>2160||!Number.isInteger(height)||fps!==undefined&&fps>60)return;
    return {stage:'selected' as const,text:`Qualidade disponível: ${height}p${fps?` · ${fmt(fps)} fps`:''}. Iniciando a transferência…`};
  }
  if(value.stage!=='downloading'&&value.stage!=='receiving')return;
  const bytes=number(value.bytes);if(bytes===undefined)return;
  const total=number(value.total),speed=number(value.speed);
  const size=`${fmt(bytes/1024**2)} MiB`;
  const expected=total&&total>=bytes?` de ${value.estimated?'aprox. ':''}${fmt(total/1024**2)} MiB`:'';
  const rate=speed?` · ${fmt(speed/1024**2)} MiB/s`:'';
  return {stage:value.stage,text:`${value.stage==='receiving'?'Recebendo no navegador':'Baixando as faixas'} · ${size}${expected}${rate}.`};
}
