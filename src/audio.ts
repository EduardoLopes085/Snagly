import EncoderWorker from './mp3-worker?worker';

export async function convertMp3(url: string, bitrate: number, sampleRate: number, progress: (text: string) => void) {
  const response = await fetch(url, {credentials:'omit', redirect:'error', signal:AbortSignal.timeout(60000)});
  if (!response.ok || !response.body) throw new Error('O servidor não permitiu obter o áudio.');
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 64 * 1024 * 1024) throw new Error('Conversão local limitada a arquivos de 64 MB.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const blob=new Blob(chunks);
  chunks.length=0;
  return encodeAudioBlob(blob,bitrate,sampleRate,progress);
}

export async function encodeAudioBlob(blob:Blob,bitrate:number,sampleRate:number,progress:(text:string)=>void,signal?:AbortSignal) {
  signal?.throwIfAborted();
  if(blob.size>64*1024*1024)throw new Error('Conversão local limitada a arquivos de 64 MB.');
  const context = new AudioContext();
  let decoded: AudioBuffer;
  try {
    const input = await blob.arrayBuffer();
    decoded = await context.decodeAudioData(input);
    signal?.throwIfAborted();
  }
  catch { throw new Error('O navegador não conseguiu decodificar a faixa de áudio deste vídeo.'); }
  finally { await context.close(); }
  if (decoded.duration > 600) throw new Error('Conversão local limitada a 10 minutos para controlar o uso de memória.');
  const renderer = new OfflineAudioContext(Math.min(2,decoded.numberOfChannels),Math.ceil(decoded.duration*sampleRate),sampleRate);
  const source = renderer.createBufferSource();
  source.buffer = decoded;
  source.connect(renderer.destination);
  source.start();
  const pcm = await renderer.startRendering();
  signal?.throwIfAborted();
  source.disconnect();
  source.buffer = null;
  const channels = Array.from({length:pcm.numberOfChannels},(_,index)=>pcm.getChannelData(index).slice());
  const worker = new EncoderWorker();
  try {
    return await new Promise<Blob>((resolve,reject) => {
      const abort=()=>reject(new Error('Download cancelado.'));
      signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted){abort();return;}
      worker.onmessage = ({data}) => {
        if (data.error) {signal?.removeEventListener('abort',abort);reject(new Error(data.error));}
        else if (data.blob) {signal?.removeEventListener('abort',abort);resolve(data.blob);}
        else progress('Convertendo áudio… ' + data.progress + '%');
      };
      worker.onerror = () => {signal?.removeEventListener('abort',abort);reject(new Error('Falha no codificador MP3.'));};
      worker.postMessage({channels,bitrate,sampleRate},channels.map(channel=>channel.buffer));
    });
  } finally { worker.terminate(); }
}
