import {downloadMetrics,formatBytes,type DownloadMetrics} from './download-metrics';

export function icon(name:'download'|'refresh'|'settings'|'video'|'audio'|'check'|'arrow'){
  const paths={download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',refresh:'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-2l2 2M4 17l2 2a7 7 0 0 0 12-2',settings:'M4 7h16M4 17h16M8 4v6m8 4v6',video:'M3 5h13v14H3zM16 10l5-3v10l-5-3',audio:'M9 18V5l11-2v13M9 8l11-2M9 18c0 2-6 4-6 1s6-4 6-1m11-2c0 2-6 4-6 1s6-4 6-1',check:'m5 12 4 4L19 6',arrow:'M4 12h16m-6-6 6 6-6 6'};
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.7');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]);svg.append(path);return svg;
}
export function decorateFormatLabels(video:HTMLLabelElement,audio:HTMLLabelElement){
  video.classList.add('format-field');audio.classList.add('format-field');
  video.prepend(icon('video'));audio.prepend(icon('audio'));
}
export function createProgressView(){
  const root=document.createElement('div');root.className='transfer-details';root.hidden=true;
  const steps=document.createElement('ol');steps.className='transfer-steps';steps.setAttribute('aria-label','Etapas do download');
  for(const label of ['Consultar','Transferir','Processar','Salvar']){const li=document.createElement('li');li.textContent=label;steps.append(li);}
  const bar=document.createElement('progress');bar.max=1;bar.hidden=true;bar.setAttribute('aria-label','Progresso da transferência');
  const metrics=document.createElement('dl');metrics.className='download-metrics';
  const cells=['Recebido','Total','Velocidade'].map(label=>{const group=document.createElement('div');const dt=document.createElement('dt');dt.textContent=label;const dd=document.createElement('dd');dd.textContent='—';group.append(dt,dd);metrics.append(group);return {dt,dd};});
  const explanation=document.createElement('p');explanation.className='metric-note';
  root.append(steps,bar,metrics,explanation);
  return {root,update(stage:string,phase:string,raw?:DownloadMetrics){
    root.hidden=false;const m=downloadMetrics(raw);const failed=phase==='error'||phase==='cancelled';
    if(failed&&!m){root.hidden=true;return;}
    const index=phase==='complete'?4:stage==='saving'||stage==='receiving'||phase==='started'?3:stage==='processing'?2:stage==='downloading'?1:0;
    [...steps.children].forEach((li,i)=>{li.classList.toggle('is-current',i===index&&!failed);li.classList.toggle('is-done',i<index);if(i===index&&!failed)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current');});
    cells[0]!.dd.textContent=m?.bytes!==undefined?formatBytes(m.bytes):'Aguardando';
    cells[1]!.dt.textContent=m?.finalSize!==undefined?'Arquivo final':m?.scope==='source'?'Total das faixas':'Tamanho total';
    cells[1]!.dd.textContent=m?.finalSize!==undefined?formatBytes(m.finalSize):m?.total?`${m.estimated?'≈ ':''}${formatBytes(m.total)}`:'Ainda não informado';
    cells[2]!.dd.textContent=m?.speed!==undefined&&stage==='downloading'?formatBytes(m.speed)+'/s':'—';
    bar.hidden=!m?.total||m.bytes===undefined||failed;
    if(!bar.hidden&&m?.total){bar.value=Math.min(m.bytes!/m.total,1);bar.setAttribute('aria-valuetext',`${Math.round(bar.value*100)}%${m.estimated?' aproximados':''}`);}
    explanation.textContent=m?.finalSize!==undefined?'Tamanho confirmado do arquivo entregue ao navegador.':m?.scope==='source'?'O total das faixas pode mudar após a união ou conversão.':stage==='receiving'?'Neste modo o tamanho final só é conhecido quando o arquivo termina.':'O tamanho será mostrado assim que a fonte o informar.';
  }};
}
