import {test,expect,chromium} from '@playwright/test';
import {readFile,writeFile,cp,mkdtemp,rm,readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {Input,BufferSource,MP4,MP3} from 'mediabunny';
const run=promisify(execFile);
const host=resolve('native/target/release/snagly-native.exe');
const fake=resolve('.output/native-fake-tool.exe');
const supported=process.platform==='win32'&&existsSync(host)&&existsSync(fake);
test.skip(!supported,'Native Messaging end-to-end currently requires the Windows host and controlled fixture tools.');

async function replaceHost(directory,name){
  for(const entry of await readdir(directory,{withFileTypes:true})){
    const path=join(directory,entry.name);
    if(entry.isDirectory())await replaceHost(path,name);
    else if(entry.name.endsWith('.js')){const text=await readFile(path,'utf8');if(text.includes('com.snagly.native'))await writeFile(path,text.replaceAll('com.snagly.native',name));}
  }
}
async function setup(registered=true,network=false){
  const temporary=await mkdtemp(join(tmpdir(),'snagly-native-test-'));const extension=join(temporary,'extension');
  const name='com.snagly.test_'+crypto.randomUUID().replaceAll('-','');
  const registry=['HKCU:','Software','Google','Chrome','NativeMessagingHosts',name].join(String.fromCharCode(92));
  const cleanRegistry=async()=>{
    if(!/^HKCU:\\Software\\Google\\Chrome\\NativeMessagingHosts\\com\.snagly\.test_[a-f0-9]{32}$/.test(registry))throw new Error('Unexpected test registry path');
    await run('powershell.exe',['-NoProfile','-Command',`if(Test-Path -LiteralPath '${registry}'){Remove-Item -LiteralPath '${registry}'}`],{windowsHide:true});
  };
  let context;
  try{
    await cp(resolve('.output/chrome-mv3'),extension,{recursive:true});await replaceHost(extension,name);
    if(network){const path=join(extension,'manifest.json');const manifest=JSON.parse(await readFile(path,'utf8'));manifest.host_permissions.push('https://x.com/*','https://video.twimg.com/*');await writeFile(path,JSON.stringify(manifest));}
    context=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--enable-unsafe-extension-debugging']});
    if(network)await context.tracing.start({screenshots:true,snapshots:true});
    const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');const id=new URL(worker.url()).host;
    if(registered){
      await cp(host,join(temporary,'snagly-native.exe'));await cp(fake,join(temporary,'yt-dlp.exe'));await cp(fake,join(temporary,'ffmpeg.exe'));
      const manifest=join(temporary,'native.json');await writeFile(manifest,JSON.stringify({name,description:'Snagly isolated test',path:join(temporary,'snagly-native.exe'),type:'stdio',allowed_origins:[`chrome-extension://${id}/`]}));
      await run('powershell.exe',['-NoProfile','-Command',`New-Item -Path '${registry}' -Force | Out-Null; Set-Item -LiteralPath '${registry}' -Value '${manifest.replaceAll("'","''")}'`],{windowsHide:true});
    }
    const page=await context.newPage();
    const open=async(video='aqz-KE-bpKQ')=>{
      await page.route('https://www.youtube.com/**',route=>route.fulfill({contentType:'text/html',body:'<div id="movie_player"><video></video></div>'}));
      await page.goto('https://www.youtube.com/watch?v='+video);
      const tab=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url).id,page.url());
      const popup=await context.newPage();await popup.goto(`chrome-extension://${id}/popup.html?tab=${tab}`);
      await expect(popup.locator('[data-local-youtube]')).toHaveCount(1);return popup;
    };
    return {context,worker,page,open,temporary,close:async()=>{
      try{
        if(network)await context.tracing.stop({path:test.info().outputPath('network-trace.zip')});
      }finally{
        await context.close();
        await cleanRegistry();
        if(resolve(temporary).startsWith(resolve(tmpdir())+sep))await rm(temporary,{recursive:true,force:true});
      }
    }};
  }catch(error){await context?.close();await cleanRegistry();if(resolve(temporary).startsWith(resolve(tmpdir())+sep))await rm(temporary,{recursive:true,force:true});throw error;}
}

test('native companion starts the browser download before the local media process finishes',async()=>{
  const harness=await setup();try{
    const popup=await harness.open();await popup.locator('.delivery-options > summary').click();await popup.locator('#immediate-download').check();await popup.locator('[data-local-youtube] select').first().selectOption('720');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.bytesReceived)).toBeGreaterThan(0);
    const first=await harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]);
    expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:/);expect(first.state).toBe('in_progress');
    await harness.page.close(); // The local application does not depend on the source player/tab.
    await expect.poll(()=>popup.isClosed()).toBe(true);
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('complete');
    const saved=await harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]);
    const input=new Input({formats:[MP4],source:new BufferSource(await readFile(saved.filename))});try{expect(await(await input.getPrimaryVideoTrack()).getCodec()).toBe('avc');expect(await(await input.getPrimaryAudioTrack()).getCodec()).toBe('aac');}finally{input.dispose();}
  }finally{await harness.close();}
});
test('native companion streams MP3 through the browser download manager',async()=>{
  const harness=await setup();try{
    const popup=await harness.open();await popup.locator('[data-local-youtube] select').nth(1).selectOption('128-44100');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('complete');
    const saved=await harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]);
    const input=new Input({formats:[MP3],source:new BufferSource(await readFile(saved.filename))});try{expect(await(await input.getPrimaryAudioTrack()).getCodec()).toBe('mp3');}finally{input.dispose();}
  }finally{await harness.close();}
});
test('native companion truncation is interrupted by the browser and remains visible on reopen',async()=>{
  const harness=await setup();try{
    let popup=await harness.open('Fail_Stream');await popup.locator('.delivery-options > summary').click();await popup.locator('#immediate-download').check();await popup.locator('#close-after-start').uncheck();await popup.locator('[data-local-youtube] select').first().selectOption('720');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('interrupted');
    await expect(popup.locator('.local-status')).toContainText(/interromp|concluir|receber/i);
    expect(popup.isClosed()).toBe(false);await popup.close();popup=await harness.open('Fail_Stream');
    await expect(popup.locator('.local-status')).toContainText(/interromp|concluir|receber/i);
  }finally{await harness.close();}
});
test('native companion unavailable keeps the window open with installation instructions',async()=>{
  const harness=await setup(false);try{
    const popup=await harness.open();await popup.locator('[data-local-youtube] select').first().selectOption('720');
    await expect(popup.locator('.local-status')).toContainText(/instale|não está disponível/i);expect(popup.isClosed()).toBe(false);
    expect(await harness.worker.evaluate(async()=> (await chrome.downloads.search({})).length)).toBe(0);
  }finally{await harness.close();}
});

test('cancelling the browser download stops the yt-dlp child process',async()=>{
  const harness=await setup();try{
    const popup=await harness.open('Slow_Stream');await popup.locator('.delivery-options > summary').click();await popup.locator('#immediate-download').check();await popup.locator('#close-after-start').uncheck();
    await popup.locator('[data-local-youtube] select').first().selectOption('720');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.bytesReceived)).toBeGreaterThan(0);
    const pid=Number(await readFile(join(harness.temporary,'fixture-child.pid'),'utf8'));
    expect(pid).toBeGreaterThan(0);
    await harness.worker.evaluate(async()=> {const [item]=await chrome.downloads.search({});await chrome.downloads.cancel(item.id);});
    await expect.poll(async()=>{
      const result=await run('powershell.exe',['-NoProfile','-Command',`[bool](Get-Process -Id ${pid} -ErrorAction SilentlyContinue)`],{windowsHide:true});
      return result.stdout.trim();
    }).toBe('False');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('interrupted');
  }finally{await harness.close();}
});

for(const [video,title,retry] of [
  ['Restricted_',/restringiu o acesso/,false],
  ['Network_Fai',/conexão com o vídeo foi interrompida/,true],
  ['Format_Fail',/formato compatível/,true],
  ['ConvertFail',/Não foi possível concluir/,true],
]) test(`local errors explain ${video} without exposing raw diagnostics`,async()=>{
  const harness=await setup();try{
    const popup=await harness.open(video);await popup.locator('#close-after-start').uncheck();
    await popup.getByLabel('Vídeo MP4').selectOption('720');
    await expect(popup.locator('.local-status strong')).toContainText(title);
    await expect(popup.locator('.local-help')).not.toHaveAttribute('open');
    const again=popup.locator('.primary-action');
    if(retry){
      const previous=await harness.worker.evaluate(async()=> (await chrome.storage.session.get('snaglyLastDownload')).snaglyLastDownload.id);
      await expect(again).toBeVisible();await again.click();
      await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.storage.session.get('snaglyLastDownload')).snaglyLastDownload.id)).not.toBe(previous);
      await expect(popup.locator('.local-status strong')).toContainText(title);
    }else await expect(again).toBeHidden();
    await expect(popup.locator('body')).not.toContainText('DO_NOT_EXPOSE');
    await popup.close();const reopened=await harness.open(video);
    await expect(reopened.locator('.local-status strong')).toContainText(title);
    const record=await harness.worker.evaluate(async()=> (await chrome.storage.session.get('snaglyLastDownload')).snaglyLastDownload);
    expect(JSON.stringify(record)).not.toMatch(/DO_NOT_EXPOSE|https:\/\/private/);
  }finally{await harness.close();}
});

test('slow extraction still closes only after real browser bytes, beyond thirty seconds',async()=>{
  test.setTimeout(45000);
  const harness=await setup();try{
    const popup=await harness.open('Delay_Start');await popup.locator('.delivery-options > summary').click();await popup.locator('#immediate-download').check();await popup.getByLabel('Vídeo MP4').selectOption('720');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('in_progress');
    expect(popup.isClosed()).toBe(false);
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.bytesReceived),{timeout:38000,intervals:[1000]}).toBeGreaterThan(0);
    await expect.poll(()=>popup.isClosed(),{timeout:3000}).toBe(true);
    expect(await harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('in_progress');
    await harness.worker.evaluate(async()=>{const [file]=await chrome.downloads.search({});await chrome.downloads.cancel(file.id);});
  }finally{await harness.close();}
});

test('prepared files expose an exact size, safe HTTP ranges and clean their temporary workspace',async()=>{
  const temporary=await mkdtemp(join(tmpdir(),'snagly-file-test-'));
  let child;
  try{
    await cp(host,join(temporary,'snagly-native.exe'));await cp(fake,join(temporary,'yt-dlp.exe'));await cp(fake,join(temporary,'ffmpeg.exe'));
    child=spawn(join(temporary,'snagly-native.exe'),[],{stdio:['pipe','pipe','ignore'],windowsHide:true});
    const exited=new Promise(resolve=>child.once('exit',resolve));
    const id=crypto.randomUUID();let pending=Buffer.alloc(0);const events=[];
    const send=value=>{const bytes=Buffer.from(JSON.stringify(value));const prefix=Buffer.alloc(4);prefix.writeUInt32LE(bytes.length);child.stdin.write(Buffer.concat([prefix,bytes]));};
    const ready=new Promise((resolve,reject)=>child.stdout.on('data',part=>{
      pending=Buffer.concat([pending,part]);while(pending.length>=4&&pending.length>=pending.readUInt32LE(0)+4){const n=pending.readUInt32LE(0);const message=JSON.parse(pending.subarray(4,n+4));pending=pending.subarray(n+4);events.push(message);
        if(message.type==='hello')send({type:'start',id,video_id:'aqz-KE-bpKQ',height:720,fps:60,transport:'file'});
        if(message.type==='ready')resolve(message);if(message.type==='error')reject(Error(message.code));
      }
    }));
    const message=await ready;const url=message.url;
    expect(message.transport).toBe('file');
    const head=await fetch(url,{method:'HEAD'});const size=Number(head.headers.get('content-length'));
    expect(size).toBeGreaterThan(2*1024*1024);expect(head.headers.get('accept-ranges')).toBe('bytes');
    expect(message.size).toBe(size);
    const partial=await fetch(url,{headers:{Range:'bytes=0-31'}});
    expect(partial.status).toBe(206);expect(partial.headers.get('content-range')).toBe(`bytes 0-31/${size}`);expect((await partial.arrayBuffer()).byteLength).toBe(32);
    const suffix=await fetch(url,{headers:{Range:'bytes=-16'}});expect(suffix.status).toBe(206);expect((await suffix.arrayBuffer()).byteLength).toBe(16);
    const invalid=await fetch(url,{headers:{Range:`bytes=${size}-`}});expect(invalid.status).toBe(416);
    const forbidden=await fetch(url,{headers:{Origin:'https://evil.test'}});expect(forbidden.status).toBe(404);
    const token=new URL(url).pathname.split('/')[1];const cache=join(tmpdir(),'SnaglyLocal','jobs','snagly-'+token);
    expect(existsSync(cache)).toBe(true);expect(events.some(e=>e.stage==='downloading')).toBe(true);expect(events.some(e=>e.stage==='processing')).toBe(true);
    send({type:'cancel',id});
    const directId=crypto.randomUUID();send({type:'start',id:directId,video_id:'Direct_File',height:720,fps:60,transport:'file'});
    await expect.poll(()=>events.find(e=>e.id===directId&&e.type==='ready')?.transport).toBe('direct');
    expect(events.find(e=>e.id===directId&&e.type==='ready').url).toBe('https://rr1.googlevideo.com/videoplayback?token=fixture');
    send({type:'cancel',id:directId});child.stdin.end();await exited;expect(existsSync(cache)).toBe(false);
  }finally{
    child?.stdin.end();
    if(resolve(temporary).startsWith(resolve(tmpdir())+sep))await rm(temporary,{recursive:true,force:true});
  }
});

test('prepared mode reports transfer before creating a browser download',async()=>{
  const harness=await setup();try{
    const popup=await harness.open();await popup.locator('#close-after-start').uncheck();await popup.getByLabel('Vídeo MP4').selectOption('720');
    await expect(popup.locator('.local-status strong')).toContainText(/Baixando as faixas/);
    await expect(popup.locator('.download-metrics')).toContainText('Total das faixas');
    const preparing=await harness.worker.evaluate(async()=> (await chrome.storage.session.get('snaglyLastDownload')).snaglyLastDownload);
    expect(preparing.metrics.scope).toBe('source');expect(preparing.metrics.bytes).toBeGreaterThanOrEqual(0);
    expect(await harness.worker.evaluate(async()=> (await chrome.downloads.search({})).length)).toBe(0);
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('complete');
    const item=await harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]);expect(item.totalBytes).toBeGreaterThan(0);
  }finally{await harness.close();}
});

test('network observations resolve the chosen blob player without taking a neighbouring video',async()=>{
  const harness=await setup(false,true);try{
    const selected='1234567890123',neighbour='9876543210987';
    await harness.page.route('https://x.com/**',r=>r.fulfill({contentType:'text/html',body:`<article data-testid="tweet"><a href="https://x.com/test/status/1111111111111">Post</a><video id="chosen" poster="https://pbs.twimg.com/ext_tw_video_thumb/${selected}/pu/img/p.jpg"></video></article>`}));
    await harness.page.route('https://video.twimg.com/**',r=>r.fulfill({contentType:'video/mp4',headers:{'access-control-allow-origin':'*'},body:Buffer.from([1,2,3,4])}));
    await harness.page.goto('https://x.com/test/status/1111111111111');
    await harness.page.evaluate(async ids=>{
      document.querySelector('#chosen').src=URL.createObjectURL(new Blob([new Uint8Array([1,2,3,4])],{type:'video/mp4'}));
      for(const id of ids)await fetch(`https://video.twimg.com/ext_tw_video/${id}/pu/vid/avc1/320x180/v.mp4?token=preserve`);
    },[selected,neighbour]);
    const tab=await harness.worker.evaluate(async()=> (await chrome.tabs.query({})).find(t=>t.url?.startsWith('https://x.com/')).id);
    const id=new URL(harness.worker.url()).host;const popup=await harness.context.newPage();await popup.goto(`chrome-extension://${id}/popup.html?tab=${tab}`);
    await expect(popup.locator('#media li')).toHaveCount(1);
    await expect(popup.locator('#media')).not.toContainText(neighbour);
    const token=await harness.page.locator('#chosen').getAttribute('data-snagly-selected');
    // A feed can update its URL after the media request has already completed.
    // Wait for that notification, rather than assuming its delivery order.
    await harness.worker.evaluate(tab=>{
      globalThis.spaUpdateSeen=false;
      chrome.tabs.onUpdated.addListener((id,change)=>{if(id===tab&&change.url?.includes('view=timeline'))globalThis.spaUpdateSeen=true;});
    },tab);
    await harness.page.evaluate(()=>history.pushState({},'','?view=timeline'));
    await expect.poll(()=>harness.worker.evaluate(()=>globalThis.spaUpdateSeen)).toBe(true);
    const result=await popup.evaluate(request=>chrome.runtime.sendMessage({type:'snagly-network-media',request}),{tabId:tab,pageUrl:harness.page.url(),token});
    expect(result).toHaveLength(1);expect(result[0].url).toContain(selected);expect(result[0].url).toContain('token=preserve');
    // Reusing a selection marker after a reload must not reuse the old document's
    // observations, even when its poster and URL are identical.
    await harness.page.reload();
    await harness.page.locator('#chosen').evaluate((node,token)=>node.setAttribute('data-snagly-selected',token),token);
    await harness.page.evaluate(async id=>{await fetch(`https://video.twimg.com/ext_tw_video/${id}/pu/vid/avc1/320x180/v.mp4?token=preserve`);},neighbour);
    const query={tabId:tab,pageUrl:harness.page.url(),token};
    const lookup=()=>popup.evaluate(request=>chrome.runtime.sendMessage({type:'snagly-network-media',request}),query);
    expect(await lookup()).toEqual([]);
    await harness.page.evaluate(async id=>{await fetch(`https://video.twimg.com/ext_tw_video/${id}/pu/vid/avc1/320x180/v.mp4?token=preserve`);},selected);
    expect((await lookup()).map(item=>item.url)).toEqual([result[0].url]);
  }finally{await harness.close();}
});

test('cancelling file preparation stops the child before any browser download is created',async()=>{
  const harness=await setup();try{
    const popup=await harness.open();await popup.getByLabel('Vídeo MP4').selectOption('720');
    await expect(popup.locator('.local-status strong')).toContainText(/Baixando as faixas/);
    const pid=Number(await readFile(join(harness.temporary,'fixture-child.pid'),'utf8'));
    await popup.getByRole('button',{name:'Cancelar download',exact:true}).click();
    await expect(popup.locator('.local-status strong')).toContainText('Download cancelado');
    expect(await harness.worker.evaluate(async()=> (await chrome.downloads.search({})).length)).toBe(0);
    await expect.poll(async()=>{const result=await run('powershell.exe',['-NoProfile','-Command',`[bool](Get-Process -Id ${pid} -ErrorAction SilentlyContinue)`],{windowsHide:true});return result.stdout.trim();}).toBe('False');
  }finally{await harness.close();}
});

test('appearance preferences persist and remain usable at narrow and wide widths',async()=>{
  const harness=await setup(false);try{
    await harness.context.route('https://i.ytimg.com/**',route=>route.abort());
    const popup=await harness.open();
    for(const width of [320,600,960]){
      await popup.setViewportSize({width,height:680});
      await popup.locator('#preferences summary').click();
      await popup.getByLabel('Tema',{exact:true}).selectOption('dark');
      await expect(popup.locator('html')).toHaveAttribute('data-scheme','dark');
      await expect(popup.locator('.preferences-content')).toBeInViewport();
      expect(await popup.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await popup.getByLabel('Tema',{exact:true}).selectOption('light');
      await popup.keyboard.press('Escape');
      await expect(popup.locator('#preferences')).not.toHaveAttribute('open');
    }
    await popup.locator('#preferences summary').click();
    await popup.getByLabel('Tema',{exact:true}).selectOption('dark');
    await popup.getByLabel('Movimento',{exact:true}).selectOption('reduced');
    await popup.reload();
    await expect(popup.locator('html')).toHaveAttribute('data-scheme','dark');
    await expect(popup.locator('html')).toHaveAttribute('data-motion','reduced');
    await popup.locator('#preferences summary').click();
    await popup.getByLabel('Tema',{exact:true}).selectOption('system');
    await popup.emulateMedia({colorScheme:'light'});await expect(popup.locator('html')).toHaveAttribute('data-scheme','light');
    await popup.emulateMedia({colorScheme:'dark'});await expect(popup.locator('html')).toHaveAttribute('data-scheme','dark');
  }finally{await harness.close();}
});

test('prepared downloads preserve numeric totals through completion and reopening',async()=>{
  const harness=await setup();try{
    const popup=await harness.open();await popup.locator('#close-after-start').uncheck();
    await popup.locator('[data-local-youtube] select').first().selectOption('720');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('complete');
    const saved=await harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]);
    await expect(popup.locator('.download-metrics')).toContainText('Arquivo final');
    const record=await harness.worker.evaluate(async()=> (await chrome.storage.session.get('snaglyLastDownload')).snaglyLastDownload);
    expect(record.metrics.finalSize).toBe(saved.fileSize);expect(record.metrics.total).toBe(saved.fileSize);
    await popup.close();const reopened=await harness.open();await expect(reopened.locator('.download-metrics')).toContainText('Arquivo final');
    expect(await reopened.locator('.download-metrics dd').nth(1).innerText()).not.toContain('informado');
  }finally{await harness.close();}
});
