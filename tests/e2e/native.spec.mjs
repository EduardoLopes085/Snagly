import {test,expect,chromium} from '@playwright/test';
import {readFile,writeFile,cp,mkdtemp,rm,readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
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
async function setup(registered=true){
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
    context=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--enable-unsafe-extension-debugging']});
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
      await context.close();
      await cleanRegistry();
      if(resolve(temporary).startsWith(resolve(tmpdir())+sep))await rm(temporary,{recursive:true,force:true});
    }};
  }catch(error){await context?.close();await cleanRegistry();if(resolve(temporary).startsWith(resolve(tmpdir())+sep))await rm(temporary,{recursive:true,force:true});throw error;}
}

test('native companion starts the browser download before the local media process finishes',async()=>{
  const harness=await setup();try{
    const popup=await harness.open();await popup.locator('[data-local-youtube] select').first().selectOption('720');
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
    let popup=await harness.open('Fail_Stream');await popup.locator('#close-after-start').uncheck();await popup.locator('[data-local-youtube] select').first().selectOption('720');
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
    const popup=await harness.open('Slow_Stream');await popup.locator('#close-after-start').uncheck();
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
]) test(`local errors explain ${video} without exposing raw diagnostics`,async()=>{
  const harness=await setup();try{
    const popup=await harness.open(video);await popup.locator('#close-after-start').uncheck();
    await popup.getByLabel('Vídeo MP4').selectOption('720');
    await expect(popup.locator('.local-status strong')).toContainText(title);
    await expect(popup.locator('.local-help')).not.toHaveAttribute('open');
    const again=popup.locator('.primary-action');
    if(retry){
      await expect(again).toBeVisible();await again.click();
      await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({})).length)).toBe(2);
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
    const popup=await harness.open('Delay_Start');await popup.getByLabel('Vídeo MP4').selectOption('720');
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('in_progress');
    expect(popup.isClosed()).toBe(false);
    await expect.poll(()=>harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.bytesReceived),{timeout:38000,intervals:[1000]}).toBeGreaterThan(0);
    await expect.poll(()=>popup.isClosed(),{timeout:3000}).toBe(true);
    expect(await harness.worker.evaluate(async()=> (await chrome.downloads.search({}))[0]?.state)).toBe('in_progress');
    await harness.worker.evaluate(async()=>{const [file]=await chrome.downloads.search({});await chrome.downloads.cancel(file.id);});
  }finally{await harness.close();}
});
