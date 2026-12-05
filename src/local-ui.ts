import {browser} from 'wxt/browser';
import {STREAM_HEIGHTS} from './stream-quality';
import {nativeDownloadAccepted} from './native-download';
import type {StreamEvent} from './stream-types';

export function renderLocalYouTube(list:HTMLElement,options:{videoId:string;title:string;poster?:string;sourceTab:number;closeAfterStart:()=>boolean}){
  const item=document.createElement('li');item.dataset.localYoutube='true';
  const poster=document.createElement('img');poster.className='stream-preview';poster.alt='Miniatura do vídeo';if(options.poster&&/^https:/.test(options.poster))poster.src=options.poster;
  const panel=document.createElement('div');panel.className='options';
  const title=document.createElement('h2');title.textContent=options.title;
  const note=document.createElement('small');note.textContent='Snagly Local · o navegador baixa enquanto o aplicativo processa';
  const videoLabel=document.createElement('label');videoLabel.textContent='Vídeo · MP4';
  const video=document.createElement('select');video.append(new Option('Escolha a qualidade para baixar',''));
  for(const height of STREAM_HEIGHTS)video.append(new Option('Até '+height+'p'+(height===2160?' · 4K':'')+' · até 60 fps',String(height)));
  const audioLabel=document.createElement('label');audioLabel.textContent='Áudio · MP3';
  const audio=document.createElement('select');audio.append(new Option('Escolha a qualidade para baixar',''));
  for(const rate of[128,192,320])for(const sample of[44100,48000])audio.append(new Option(rate+' kbps · '+sample/1000+' kHz',rate+'-'+sample));
  const feedback=document.createElement('p');feedback.className='feedback';feedback.setAttribute('role','status');
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancelar';cancel.hidden=true;
  const downloads=document.createElement('button');downloads.type='button';downloads.textContent='Ver downloads do navegador';
  downloads.addEventListener('click',()=>{void browser.runtime.sendMessage({type:'snagly-open-downloads'});});
  const help=document.createElement('details');const summary=document.createElement('summary');summary.textContent='Instalar o Snagly Local';
  const text=document.createElement('p');text.textContent='Instale o conector local uma vez. Ele usa yt-dlp e FFmpeg no seu computador. ID desta extensão: '+browser.runtime.id;
  help.append(summary,text);
  let jobId:string|undefined;let disposed=false;
  const setBusy=(busy:boolean)=>{video.disabled=busy;audio.disabled=busy;cancel.hidden=!busy;};
  const show=(message:StreamEvent)=>{
    feedback.textContent=message.text??'';
    if(message.phase==='error'||message.phase==='cancelled')setBusy(false);
    if(message.phase==='error')help.open=true;
    if(message.phase==='started'||message.phase==='complete'){
      setBusy(message.phase==='started');
      if(options.closeAfterStart()&&Number.isInteger(message.downloadId))void browser.runtime.sendMessage({type:'snagly-native-status',id:message.downloadId}).then(item=>{if(!disposed&&nativeDownloadAccepted(item))window.close();}).catch(()=>{});
    }
  };
  const listener=(message:StreamEvent,sender:{id?:string})=>{if(sender.id===browser.runtime.id&&message?.type==='snagly-stream-event'&&message.jobId===jobId)show(message);};
  browser.runtime.onMessage.addListener(listener);
  const start=async(height:number,conversion?:{bitrate:number;sampleRate:number})=>{
    jobId=crypto.randomUUID();setBusy(true);feedback.textContent='Conectando ao aplicativo local…';
    try{const result=await browser.runtime.sendMessage({type:'snagly-local-start',request:{id:jobId,videoId:options.videoId,height,fps:60,sourceTab:options.sourceTab,audio:conversion}});if(!result?.ok)throw new Error('Não foi possível iniciar o aplicativo local.');}
    catch(error){feedback.textContent=error instanceof Error?error.message:'Não foi possível iniciar o download local.';setBusy(false);help.open=true;}
  };
  video.addEventListener('change',()=>{if(video.value)void start(Number(video.value));});
  audio.addEventListener('change',()=>{if(audio.value){const[bitrate,sampleRate]=audio.value.split('-').map(Number);void start(360,{bitrate:bitrate!,sampleRate:sampleRate!});}});
  cancel.addEventListener('click',()=>{if(jobId)void browser.runtime.sendMessage({type:'snagly-local-cancel',id:jobId});});
  videoLabel.append(video);audioLabel.append(audio);panel.append(title,note,videoLabel,audioLabel,feedback,cancel,downloads,help);item.append(poster,panel);list.append(item);
  void browser.runtime.sendMessage({type:'snagly-stream-status'}).then(record=>{
    if(disposed||jobId||record?.source?.tabId!==options.sourceTab||!String(record.filename).startsWith('YouTube-'+options.videoId+'.'))return;
    jobId=record.id;feedback.textContent=record.text;setBusy(['preparing','saving','started'].includes(record.phase));if(record.phase==='error')help.open=true;
  }).catch(()=>{});
  return()=>{disposed=true;browser.runtime.onMessage.removeListener(listener);poster.removeAttribute('src');};
}
