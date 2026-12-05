// Keep at most two recent SABR request bodies in the page's own memory. This
// observes only YouTube playback, never headers/cookies, and makes no requests.
export default defineContentScript({
  matches:['https://www.youtube.com/*','https://youtube.com/*','https://m.youtube.com/*'],
  runAt:'document_start',world:'MAIN',
  main(){
    const key=Symbol.for('snagly.sabr.requests.v1');
    type Entry={videoId?:string;url:string;body:Uint8Array;time:number};
    const entries:Entry[]=[];
    let expires:ReturnType<typeof setTimeout>|undefined;
    let active=true;
    Reflect.set(window,key,entries);
    const remember=(raw:string,body:unknown)=>{
      if(!active||!raw.includes('googlevideo.com')||raw.length>16384)return;
      let url:URL;
      try{url=new URL(raw,location.href);}catch{return;}
      if(url.protocol!=='https:'||!/(?:^|\.)googlevideo\.com$/.test(url.hostname)||url.pathname!=='/videoplayback'||!url.searchParams.has('sabr'))return;
      let bytes:Uint8Array;
      if(body instanceof ArrayBuffer&&body.byteLength<=131072)bytes=new Uint8Array(body).slice();
      else if(ArrayBuffer.isView(body)&&body.byteLength<=131072)bytes=new Uint8Array(body.buffer,body.byteOffset,body.byteLength).slice();
      else return;
      let owner:string|undefined;
      const players=[...document.querySelectorAll<HTMLElement>('#movie_player,.html5-video-player')].slice(0,8);
      for(const player of players){
        try{
          const response=Reflect.get(player,'getPlayerResponse')?.call(player);
          const expected=new URL(response?.streamingData?.serverAbrStreamingUrl);
          const videoId=response?.videoDetails?.videoId;
          if(!/^[\w-]{11}$/.test(videoId)||expected.searchParams.get('id')!==url.searchParams.get('id')||player.querySelector('video')?.mediaKeys)continue;
          owner=videoId;break;
        }catch{/* The player may still be initializing. */}
      }
      entries.unshift({videoId:owner,url:url.href,body:bytes,time:Date.now()});
      entries.length=Math.min(entries.length,2);
      clearTimeout(expires);expires=setTimeout(()=>{entries.length=0;},30*60*1000);
    };
    const rememberRequest=async(request:Request)=>{
      const reader=request.clone().body?.getReader();
      if(!reader)return;
      const chunks:Uint8Array[]=[];let length=0;
      const timer=setTimeout(()=>{void reader.cancel().catch(()=>{});},5000);
      try{
        while(true){const{value,done}=await reader.read();if(done)break;length+=value.byteLength;if(length>131072)return;chunks.push(value);}
        const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
        remember(request.url,bytes);
      }finally{clearTimeout(timer);void reader.cancel().catch(()=>{});}
    };
    const originalFetch=window.fetch;
    Reflect.set(window,Symbol.for('snagly.sabr.nativeFetch.v1'),originalFetch);
    window.fetch=function(input,init){
      if(init?.body)try{remember(input instanceof Request?input.url:String(input),init.body);}catch{/* Observe without affecting playback. */}
      else if(input instanceof Request&&input.url.includes('googlevideo.com')&&input.url.includes('sabr='))void rememberRequest(input).catch(()=>{});
      return originalFetch.call(window,input,init);
    };
    const open=XMLHttpRequest.prototype.open;
    const send=XMLHttpRequest.prototype.send;
    const urls=new WeakMap<XMLHttpRequest,string>();
    XMLHttpRequest.prototype.open=function(this:XMLHttpRequest,method:string,url:string|URL,async:boolean=true,user?:string|null,password?:string|null){urls.set(this,String(url));return open.call(this,method,url,async,user,password);};
    XMLHttpRequest.prototype.send=function(this:XMLHttpRequest,body){try{const url=urls.get(this);if(url)remember(url,body);}catch{/* Preserve native playback behavior. */}return send.call(this,body);};
    const clear=()=>{entries.length=0;clearTimeout(expires);};
    document.addEventListener('yt-navigate-start',clear);
    window.addEventListener('pagehide',()=>{active=false;clear();});
    window.addEventListener('pageshow',()=>{active=true;});
  },
});
