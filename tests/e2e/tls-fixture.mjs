import {createServer} from 'node:https';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {CompositeBuffer,UmpWriter} from 'googlevideo/ump';
import {FormatInitializationMetadata,MediaHeader} from 'googlevideo/protos';

export async function qualityFixture(filename,itag,mimeType){
  const video=await readFile(new URL('./fixtures/hls/'+filename,import.meta.url));
  const audio=await readFile(new URL('./fixtures/hls/sabr-audio.m4a',import.meta.url));
  const buffer=new CompositeBuffer();const writer=new UmpWriter(buffer);
  for(const [index,track]of [{bytes:video,itag,mimeType},{bytes:audio,itag:140,mimeType:'audio/mp4; codecs="mp4a.40.2"'}].entries()){
    const headerId=index+1;const formatId={itag:track.itag,lastModified:'1',xtags:''};
    writer.write(42,FormatInitializationMetadata.encode({videoId:'aqz-KE-bpKQ',formatId,endSegmentNum:'1',mimeType:track.mimeType,endTimeTicks:'500',endTimeTimescale:'1000'}).finish());
    writer.write(20,MediaHeader.encode({headerId,videoId:'aqz-KE-bpKQ',itag:track.itag,lmt:'1',segmentNum:1,startMs:'0',durationMs:'500',formatId,segmentLengthBytes:String(track.bytes.length)}).finish());
    writer.write(21,Buffer.concat([Buffer.from([headerId]),track.bytes]));
    writer.write(22,new Uint8Array([headerId]));
  }
  return Buffer.concat(buffer.chunks);
}

// A valid small video followed by a large MP4 free box, split across SABR
// segments before the first audio bytes. This models a skewed server response
// without adding a large binary fixture or requiring a video encoder in CI.
export async function skewedSabrFixture(){
  const video=await readFile(new URL('./fixtures/hls/sabr-video.mp4',import.meta.url));
  const audio=await readFile(new URL('./fixtures/hls/sabr-audio.m4a',import.meta.url));
  const free=Buffer.alloc(24*1024*1024);free.writeUInt32BE(free.length,0);free.write('free',4);
  const videoBytes=Buffer.concat([video,free]);
  const buffer=new CompositeBuffer();const writer=new UmpWriter(buffer);
  for(const [index,track]of [{bytes:videoBytes,itag:134,mimeType:'video/mp4; codecs="avc1.64000a"'},{bytes:audio,itag:140,mimeType:'audio/mp4; codecs="mp4a.40.2"'}].entries()){
    const formatId={itag:track.itag,lastModified:'1',xtags:''};const size=2*1024*1024;
    writer.write(42,FormatInitializationMetadata.encode({videoId:'aqz-KE-bpKQ',formatId,endSegmentNum:String(Math.ceil(track.bytes.length/size)),mimeType:track.mimeType,endTimeTicks:'500',endTimeTimescale:'1000'}).finish());
    for(let offset=0,segment=1;offset<track.bytes.length;offset+=size,segment++){
      const bytes=track.bytes.subarray(offset,offset+size);const headerId=index+1;
      writer.write(20,MediaHeader.encode({headerId,videoId:'aqz-KE-bpKQ',itag:track.itag,lmt:'1',segmentNum:segment,startMs:'0',durationMs:'500',formatId,segmentLengthBytes:String(bytes.length)}).finish());
      writer.write(21,Buffer.concat([Buffer.from([headerId]),bytes]));writer.write(22,new Uint8Array([headerId]));
    }
  }
  return Buffer.concat(buffer.chunks);
}

export async function streamFixtureServer() {
  const dir=await mkdtemp(join(tmpdir(),'snagly-cert-'));
  let key,cert;
  try{
    const commands=[process.env.SNAGLY_OPENSSL_PATH,'openssl',...(process.platform==='win32'?['C:/Program Files/Git/usr/bin/openssl.exe']:[])].filter(Boolean);
    let generated=false;
    for(const command of commands){
      try{await promisify(execFile)(command,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(dir,'key.pem'),'-out',join(dir,'cert.pem'),'-days','1','-subj','/CN=snagly-fixture']);generated=true;break;}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
    if(!generated)throw new Error('OpenSSL is required for streaming browser tests. Set SNAGLY_OPENSSL_PATH if needed.');
    key=await readFile(join(dir,'key.pem'));cert=await readFile(join(dir,'cert.pem'));
  }finally{if(resolve(dir).startsWith(resolve(tmpdir())+sep))await rm(dir,{recursive:true,force:true});}
  const playlist=(await readFile(new URL('./fixtures/hls/vod.m3u8',import.meta.url),'utf8')).replace('TARGETDURATION:0','TARGETDURATION:1');
  const segment=await readFile(new URL('./fixtures/hls/segment-0.ts.bin',import.meta.url));
  const ump=await readFile(new URL('./fixtures/hls/sabr.ump',import.meta.url));
  const fragmented=(await readFile(new URL('./fixtures/hls/fmp4.m3u8',import.meta.url),'utf8')).replace('TARGETDURATION:0','TARGETDURATION:1');
  const init=await readFile(new URL('./fixtures/hls/init.mp4',import.meta.url));
  const part=await readFile(new URL('./fixtures/hls/part-0.m4s',import.meta.url));
  const server=createServer({key,cert},(request,response)=>{
    const url=new URL(request.url,'https://fixture');
    response.setHeader('Access-Control-Allow-Origin','*');response.setHeader('Access-Control-Allow-Headers','*');response.setHeader('Access-Control-Allow-Methods','POST,OPTIONS');
    if(request.method==='OPTIONS'){response.writeHead(204);response.end();return;}
    if(url.pathname.endsWith('/slow.ts')){request.resume();return;}
    const hls=url.pathname.endsWith('/master.m3u8')?'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=32x32,CODECS="avc1.64000a,mp4a.40.2"\nfmp4.m3u8\n':url.pathname.endsWith('/fmp4.m3u8')?fragmented:url.pathname.endsWith('/encrypted.m3u8')?playlist+'#EXT-X-KEY:METHOD=AES-128,URI="key"\n':url.pathname.endsWith('/slow.m3u8')?playlist.replace('segment-0.ts','slow.ts'):playlist;
    const body=url.pathname==='/videoplayback'?ump:url.pathname.endsWith('.m3u8')?hls:url.pathname.endsWith('/init.mp4')?init:url.pathname.endsWith('.m4s')?part:segment;
    response.writeHead(200,{'Content-Type':url.pathname==='/videoplayback'?'application/vnd.yt-ump':url.pathname.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t','Content-Length':Buffer.byteLength(body)});
    request.resume();response.end(body);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  return {port:server.address().port,close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
