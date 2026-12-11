export type NativeDownloadState={id:number;state:string;bytesReceived?:number;fileSize?:number;totalBytes?:number;error?:string};
export function nativeDownloadAccepted(item:NativeDownloadState|undefined){
  return !!item&&(item.state==='complete'||item.state==='in_progress')&&(Number(item.bytesReceived)>0||item.state==='complete'&&Number(item.fileSize)>0);
}

// An ID acknowledges a request; it does not prove that the browser could read
// the file. Observe actual data or completion before the popup may close.
export async function confirmNativeDownload(id:number,search:(id:number)=>Promise<NativeDownloadState|undefined>,wait:(milliseconds:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms)),attempts=120){
  for(let attempt=0;attempt<attempts;attempt++){
    const item=await search(id);
    if(!item||item.id!==id||item.state==='interrupted')throw new Error('O navegador interrompeu o download. Consulte os downloads do navegador e tente novamente.');
    if(nativeDownloadAccepted(item))return {confirmed:true,terminal:item.state==='complete'};
    if(item.state!=='in_progress')throw new Error('O navegador não confirmou o início do download.');
    if(attempt+1<attempts)await wait(250);
  }
  return {confirmed:false,terminal:false};
}
