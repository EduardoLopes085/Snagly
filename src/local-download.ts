import {browser} from 'wxt/browser';
import {confirmNativeDownload} from './native-download';
import {writeDownload} from './download-session';
import type {StreamEvent} from './stream-types';
import {validLocalRequest,validLocalUrl,type LocalDownloadRequest} from './local-types';

export function createLocalDownloader(){
  let active:{request:LocalDownloadRequest;port:ReturnType<typeof browser.runtime.connectNative>;downloadId?:number;closed:boolean;failed:boolean;ready:boolean;phase:string;text:string}|undefined;
  const publish=async(id:string,phase:StreamEvent['phase'],text:string,downloadId?:number)=>{
    if(active?.request.id===id){active.text=text;if(phase!=='progress')active.phase=phase;}
    await writeDownload(record=>record?.id===id?{...record,phase:phase==='progress'?record.phase:phase,text,updated:Date.now(),downloadId:downloadId??record.downloadId}:record);
    void browser.runtime.sendMessage({type:'snagly-stream-event',jobId:id,phase,text,downloadId}).catch(()=>{});
  };
  const close=(connection:NonNullable<typeof active>)=>{if(connection.closed)return;connection.closed=true;connection.port.disconnect();if(active===connection)active=undefined;};
  const fail=async(connection:NonNullable<typeof active>,text:string)=>{
    if(connection.closed||connection.failed)return;connection.failed=true;
    if(connection.downloadId!==undefined)await browser.downloads.cancel(connection.downloadId).catch(()=>{});
    await publish(connection.request.id,'error',text,connection.downloadId);close(connection);
  };
  return {
    status(){return active&&!active.closed?{id:active.request.id,filename:'YouTube-'+active.request.videoId+(active.request.audio?'.mp3':'.mp4'),source:{tabId:active.request.sourceTab},phase:active.phase,text:active.text,downloadId:active.downloadId}:undefined;},
    async start(request:LocalDownloadRequest){
      if(!validLocalRequest(request))throw new Error('Pedido de download local inválido.');
      if(active&&!active.closed)throw new Error('Aguarde o download local atual terminar.');
      const filename='YouTube-'+request.videoId+(request.audio?'.mp3':'.mp4');
      await writeDownload(()=>({id:request.id,filename,source:{tabId:request.sourceTab},phase:'preparing',text:'Conectando ao Snagly Local…',updated:Date.now()}));
      const port=browser.runtime.connectNative('com.snagly.native');
      const connection={request,port,downloadId:undefined as number|undefined,closed:false,failed:false,ready:false,phase:'preparing',text:'Conectando ao Snagly Local…'};active=connection;
      port.onDisconnect.addListener(()=>{
        void browser.runtime.lastError;
        if(!connection.closed)void fail(connection,'O Snagly Local não está disponível. Instale o conector local e verifique yt-dlp e FFmpeg.');
      });
      port.onMessage.addListener(async message=>{
        if(connection.closed||connection.failed)return;
        if(message?.type==='hello'){if(message.available!==true)await fail(connection,'O conector está instalado, mas não encontrou yt-dlp e FFmpeg. Confira a instalação do Snagly Local.');return;}
        if(message?.id!==request.id)return;
        if(message.type==='error'){await fail(connection,typeof message.message==='string'?message.message.slice(0,300):'O aplicativo local interrompeu o processamento.');return;}
        if(message.type==='complete')return; // Only the browser confirms completion.
        if(message.type!=='ready'||connection.ready)return;connection.ready=true;
        if(message.filename!==filename||!validLocalUrl(message.url,filename)){await fail(connection,'O aplicativo local retornou um endereço inválido.');return;}
        try{
          const id=await browser.downloads.download({url:message.url,filename,conflictAction:'uniquify'});connection.downloadId=id;
          connection.phase='saving';
          if(connection.failed||connection.closed){await browser.downloads.cancel(id).catch(()=>{});return;}
          await writeDownload(record=>record?.id===request.id?{...record,phase:'saving',downloadId:id,text:'O navegador está recebendo o arquivo do Snagly Local…',updated:Date.now()}:record);
          await publish(request.id,'progress','Download encaminhado ao navegador. O aplicativo local recebe e une as faixas enquanto baixa.',id);
          const confirmation=await confirmNativeDownload(id,async id=>(await browser.downloads.search({id}))[0]);
          if(connection.closed||connection.failed)return;
          if(confirmation.confirmed){await publish(request.id,confirmation.terminal?'complete':'started',confirmation.terminal?'Download concluído no navegador.':'Download em andamento no navegador.',id);if(confirmation.terminal)close(connection);}
          else await publish(request.id,'progress','O download foi criado no navegador. Aguardando os primeiros dados do aplicativo local…',id);
        }catch{await fail(connection,'O navegador não conseguiu receber o arquivo do aplicativo local. Consulte os downloads do navegador.');}
      });
      port.postMessage({type:'start',id:request.id,video_id:request.videoId,height:request.height,fps:request.fps,audio:request.audio?{bitrate:request.audio.bitrate,sample_rate:request.audio.sampleRate}:undefined,origin:browser.runtime.getURL('/')});
      return {ok:true};
    },
    async cancel(id:string){
      const connection=active;if(!connection||connection.request.id!==id)return;
      connection.failed=true;connection.port.postMessage({type:'cancel',id});
      if(connection.downloadId!==undefined)await browser.downloads.cancel(connection.downloadId).catch(()=>{});
      await publish(id,'cancelled','Download cancelado.',connection.downloadId);close(connection);
    },
    async terminal(id:number,state:'complete'|'interrupted'){
      const connection=active;if(!connection||connection.downloadId!==id||connection.closed)return;
      if(state==='complete'){await publish(connection.request.id,'complete','Download concluído no navegador.',id);close(connection);}
      else await fail(connection,'O navegador interrompeu o download local. Consulte seus downloads e tente novamente.');
    },
  };
}
