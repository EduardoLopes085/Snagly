import {browser} from 'wxt/browser';
import {youtubeSabrPlayback} from './youtube-target';
import {streamUrl,type StreamSpec,type StreamEvent} from './stream-types';
import {STREAM_HEIGHTS,sabrVideoChoices} from './stream-quality';
import {nativeDownloadAccepted} from './native-download';
import {createProgressView,decorateFormatLabels} from './ui-components';

let busy=false;
export function renderStreamCard(list:HTMLElement,spec:Omit<StreamSpec,'maxHeight'>,options:{title:string;poster?:string;sourceTab:number;pageUrl:string;closeAfterStart:()=>boolean}) {
  const item=document.createElement('li');item.dataset.streaming=spec.kind;
  const preview=document.createElement('img');preview.className='stream-preview';preview.alt='Miniatura do vídeo';
  if(options.poster&&/^https:/.test(options.poster))preview.src=options.poster;
  const panel=document.createElement('div');panel.className='options';
  const title=document.createElement('h2');title.textContent=options.title;
  const note=document.createElement('small');note.textContent=spec.kind.toUpperCase()+' · montagem local de áudio e vídeo';
  const videoLabel=document.createElement('label');videoLabel.textContent='Vídeo · MP4';
  const video=document.createElement('select');video.append(new Option('Escolha a qualidade para baixar',''));
  const choices=spec.sabr?sabrVideoChoices(spec.sabr.formats):undefined;
  if(choices){
    for(const choice of choices)video.append(new Option(choice.label,String(choice.itag)));
    if(!choices.length){video.disabled=true;note.textContent+=' · sem faixa de vídeo compatível';}
  }else for(const height of STREAM_HEIGHTS)video.append(new Option('Melhor disponível até '+height+'p'+(height===2160?' · 4K':''),String(height)));
  const audioLabel=document.createElement('label');audioLabel.textContent='Áudio · MP3';
  const audio=document.createElement('select');audio.append(new Option('Escolha a qualidade para converter',''));
  for(const rate of[128,192,320])for(const sample of[44100,48000])audio.append(new Option(rate+' kbps · '+sample/1000+' kHz',rate+'-'+sample));
  const feedback=document.createElement('p');feedback.className='feedback';feedback.setAttribute('role','status');
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancelar';cancel.hidden=true;
  const progressView=createProgressView();decorateFormatLabels(videoLabel,audioLabel);
  let job:{id:string;handedOff:boolean;cancelled:boolean;accepted:boolean}|undefined;
  let disposed=false;
  const reset=()=>{busy=false;video.disabled=choices?.length===0;audio.disabled=false;video.value='';audio.value='';cancel.hidden=true;};
  const onMessage=(message:StreamEvent,sender:{id?:string})=>{
    if(sender.id!==browser.runtime.id||message?.type!=='snagly-stream-event'||message.jobId!==job?.id||job.cancelled)return;
    feedback.textContent=message.text??'';
    progressView.update(message.stage??(message.phase==='started'?'saving':'processing'),message.phase,message.metrics);
    if(message.phase==='error'){
      const details=document.querySelector<HTMLDetailsElement>('#diagnostics');const text=document.querySelector('#diagnostic-text');
      if(details&&text){details.hidden=false;text.textContent=JSON.stringify({version:browser.runtime.getManifest().version,site:spec.scope,stream:spec.kind,stage:'download',code:message.code??'unknown',detail:message.detail??'unknown'},null,2);}
    }
    if(message.phase==='started'||message.phase==='complete'){
      job.handedOff=true;reset();
      if(options.closeAfterStart()&&Number.isInteger(message.downloadId))void browser.runtime.sendMessage({type:'snagly-native-status',id:message.downloadId}).then(item=>{
        if(!disposed&&nativeDownloadAccepted(item))window.close();
        else if(!disposed)feedback.textContent='O navegador ainda não confirmou a transferência. Consulte seus downloads.';
      }).catch(()=>{if(!disposed)feedback.textContent='Não foi possível confirmar o download no navegador. Consulte seus downloads.';});
    } else if(message.phase==='error'||message.phase==='cancelled'){job.cancelled=true;reset();}
  };
  browser.runtime.onMessage.addListener(onMessage);
  const start=async(maxHeight:number,conversion?:{bitrate:number;sampleRate:number},videoItag?:number)=>{
    if(busy){feedback.textContent='Aguarde o streaming atual terminar.';return;}
    busy=true;job={id:crypto.randomUUID(),handedOff:false,cancelled:false,accepted:false};
    const current=job;
    video.disabled=true;audio.disabled=true;cancel.hidden=false;
    const origins=spec.scope==='YouTube'?['https://*.googlevideo.com/*']:spec.scope==='X'?['https://video.twimg.com/*']:
      spec.scope==='Facebook'?['https://*.fbcdn.net/*']:['https://*.cdninstagram.com/*','https://*.fbcdn.net/*'];
    const permission=browser.permissions.request({origins});
    try {
      if(!await permission)throw new Error('Permita acesso aos arquivos de mídia para baixar este streaming.');
      if(disposed||current.cancelled)return;
      feedback.textContent='Preparando o arquivo em segundo plano…';
      let sabr=spec.sabr;
      if(sabr){
        feedback.textContent='Preparando a sessão do vídeo… o player pode ficar pausado.';
        const [captured]=await browser.scripting.executeScript({target:{tabId:options.sourceTab},world:'MAIN',func:youtubeSabrPlayback,args:[options.pageUrl,sabr.videoId,sabr.url,current.id]});
        if(disposed||current.cancelled)return;
        if(captured?.result&&streamUrl(captured.result.url,'YouTube'))sabr={...sabr,url:captured.result.url,request:captured.result.request};
      }
      const [page]=await browser.scripting.executeScript({target:{tabId:options.sourceTab},func:()=>location.href});
      if(page?.result!==options.pageUrl)throw new Error('A publicação mudou. Abra o Snagly novamente sobre o vídeo desejado.');
      if(disposed||current.cancelled)return;
      current.accepted=true;
      const result=await browser.runtime.sendMessage({type:'snagly-stream-start',id:current.id,spec:{...spec,sabr,maxHeight,videoItag,source:{tabId:options.sourceTab,pageUrl:options.pageUrl},audio:conversion,filename:spec.filename.replace(/\.[^.]+$/,conversion?'.mp3':'.mp4')}});
      if(!result?.ok)throw new Error('Não foi possível iniciar o streaming.');
      if(!disposed&&!current.cancelled&&!current.handedOff&&feedback.textContent?.includes('sessão'))feedback.textContent='Preparando o arquivo em segundo plano… você pode fechar esta janela e reabrir o Snagly para acompanhar.';
    } catch(error) {
      if(disposed||current.cancelled)return;
      current.cancelled=true;feedback.textContent=error instanceof Error?error.message:'Não foi possível iniciar o streaming.';reset();
    }
  };
  video.addEventListener('change',()=>{
    if(!video.value)return;
    const choice=choices?.find(choice=>choice.itag===Number(video.value));
    if(choices){if(choice)void start(choice.height,undefined,choice.itag);}
    else void start(Number(video.value));
  });
  audio.addEventListener('change',()=>{if(audio.value){const[bitrate,sampleRate]=audio.value.split('-').map(Number);void start(360,{bitrate:bitrate!,sampleRate:sampleRate!});}});
  const cancelJob=()=>{
    if(!job||job.handedOff||job.cancelled)return;job.cancelled=true;
    void browser.runtime.sendMessage({type:'snagly-stream-cancel',id:job.id}).catch(()=>{});
    void browser.scripting.executeScript({target:{tabId:options.sourceTab},func:(id:string)=>document.dispatchEvent(new Event('snagly-cancel-'+id)),args:[job.id]}).catch(()=>{});
    feedback.textContent='Download cancelado.';reset();
  };
  cancel.addEventListener('click',cancelJob);
  videoLabel.append(video);audioLabel.append(audio);const formats=document.createElement('div');formats.className='format-options';formats.append(videoLabel,audioLabel);panel.append(title,note,formats,feedback,progressView.root,cancel);item.append(preview,panel);list.append(item);
  void browser.runtime.sendMessage({type:'snagly-stream-status'}).then(active=>{
    if(disposed||job||!active?.id)return;
    if(active.source?.tabId!==options.sourceTab||active.source?.pageUrl&&active.source.pageUrl!==options.pageUrl||String(active.filename).replace(/\.[^.]+$/,'')!==spec.filename.replace(/\.[^.]+$/,'')){
      feedback.textContent='Outro arquivo está sendo preparado. Aguarde esse trabalho terminar.';return;
    }
    job={id:active.id,handedOff:['started','complete'].includes(active.phase),cancelled:['error','cancelled'].includes(active.phase),accepted:true};
    busy=['preparing','saving'].includes(active.phase);video.disabled=busy;audio.disabled=busy;cancel.hidden=!busy||active.downloadId!==undefined;feedback.textContent=active.text;
  }).catch(()=>{});
  return()=>{disposed=true;if(!job?.accepted)cancelJob();busy=false;browser.runtime.onMessage.removeListener(onMessage);preview.removeAttribute('src');};
}
