import { browser } from 'wxt/browser';
import { progressiveMedia } from '../../src/media';
import { scanSocialPost } from '../../src/social';
import { publicFacebookPlayer } from '../../src/facebook-player';
import { mountedXVariants, publicXVariants, validatedXVariants, xPublicOrigin } from '../../src/x-player';
import { mountedMetaVariants, validatedInstagramVariants } from '../../src/instagram-player';
import { instagramSnapshot } from '../../src/instagram-snapshot';
import { resolveMediaTarget } from '../../src/target';
import { youtubeContext, youtubePlayerRequest } from '../../src/youtube-target';
import {streamUrl,type StreamSpec} from '../../src/stream-types';
import {initializeAppUi} from '../../src/app-ui';
import {decorateFormatLabels} from '../../src/ui-components';

const list = document.querySelector<HTMLUListElement>('#media')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const refresh = document.querySelector<HTMLButtonElement>('#refresh')!;
const networkDetection = document.querySelector<HTMLButtonElement>('#network-detection')!;
let networkOrigins:string[]=[];
networkDetection.addEventListener('click',()=>{
  if(!networkOrigins.length)return;
  void browser.permissions.request({origins:networkOrigins}).then(allowed=>{
    if(allowed){networkDetection.hidden=true;status.textContent='Detecção de rede ativada neste site. Novas requisições do player poderão ser identificadas ao buscar novamente.';}
  }).catch(()=>{status.textContent='Não foi possível autorizar a detecção de rede. Confira as permissões da extensão.';});
});
const publicPlayer = document.querySelector<HTMLButtonElement>('#public-player')!;
const closeAfterStart = document.querySelector<HTMLInputElement>('#close-after-start')!;
const diagnostics = document.querySelector<HTMLDetailsElement>('#diagnostics')!;
const diagnosticText = document.querySelector<HTMLPreElement>('#diagnostic-text')!;
let lookupSite: 'X' | 'Facebook' | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
const rights = document.querySelector<HTMLParagraphElement>('#rights')!;
const params = new URLSearchParams(location.search);
const sourceTab = Number(params.get('tab'));
const chosenPost = params.get('post');
const selectionToken = crypto.randomUUID();
let scanGeneration = 0;
const streamDisposers:(()=>void)[]=[];
if (params.has('tab')) document.body.classList.add('window');
const message = browser.i18n.getMessage.bind(browser.i18n);
document.documentElement.lang = browser.i18n.getUILanguage();
refresh.textContent = message('refresh');
rights.textContent = message('rights');
const appUi=initializeAppUi();

async function scan(
  checkPublicPlayer = false,
  attempt = 0,
  previousSnapshot?: { key: string; status: string },
) {
  const generation = ++scanGeneration;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  diagnostics.hidden = true;
  networkDetection.hidden=true;
  releasePreviews();
  list.replaceChildren();
  publicPlayer.hidden = true;
  lookupSite = undefined;
  status.textContent = message('scanning');
  refresh.disabled = true;
  appUi.scanning(true);
  try {
    const tab = params.has('tab') ? await browser.tabs.get(sourceTab) : (await browser.tabs.query({ active: true, currentWindow: true }))[0];
    if (tab?.id === undefined) throw new Error();
    appUi.source(tab.url);
    if (tab.url && ['youtube.com','www.youtube.com','m.youtube.com'].includes(new URL(tab.url).hostname)) {
      await scanYouTube(tab.id,generation);
      return;
    }

    const [injection] = await browser.scripting.executeScript({
      target: { tabId: tab.id },
      func: resolveMediaTarget, args: [chosenPost, params.get('target'), selectionToken],
    });
    const result = injection?.result;
    if (!result) throw new Error();
    if (['youtube.com','www.youtube.com','m.youtube.com'].includes(new URL(result.pageUrl).hostname)) {
      await scanYouTube(tab.id,generation);
      return;
    }

    if (result.ambiguous) {
      status.textContent = message('ambiguousMedia');
      return;
    }
    const pageUrl = result.pageUrl;
    const instagram = result.site === 'Instagram';
    const post = result.site ? {site:result.site,id:result.post?.id ?? 'video'} : undefined;
    const target = {tabId:tab.id};
    let social: ReturnType<typeof scanSocialPost> = [];
    const hls=new Set<string>();
    const rememberHls=(values:unknown)=>{
      if(!post||!Array.isArray(values))return;
      for(const item of values.slice(0,100)){
        const raw=typeof item==='string'?item:item?.url;
        const url=streamUrl(raw,post.site);
        if(url&&/\.m3u8(?:[?#]|$)/i.test(url))hls.add(url);
      }
    };
    rememberHls(result.urls);
    let selectedPlayerSources = false;
    let snapshot = previousSnapshot;
    let snapshotStatus = snapshot?.status ?? 'not-requested';
    let mountedStatus = 'not-requested';
    if (post && !result.protectedMedia) {
      networkOrigins=['https://'+new URL(pageUrl).hostname+'/*',...(post.site==='X'?['https://video.twimg.com/*']:post.site==='Instagram'?['https://*.cdninstagram.com/*','https://*.fbcdn.net/*']:['https://*.fbcdn.net/*'])];
      networkDetection.hidden=await browser.permissions.contains({origins:networkOrigins});
      // Prefer the selected player before parsing potentially large page JSON.
      const playerTask = !result.selectionToken ? Promise.resolve([]) : post.site === 'X'
        ? browser.scripting.executeScript({
          target,world:'MAIN',func:mountedXVariants,
          args:[post.id === 'video' ? null : post.id,pageUrl,result.selectionToken,true],
        }).catch(() => [])
        : browser.scripting.executeScript({
          target,world:'MAIN',func:mountedMetaVariants,
          args:[pageUrl,post.id === 'video' ? null : post.id,result.selectionToken,post.site,true],
        }).catch(() => []);
      const [player] = await playerTask;
      rememberHls(player?.result);
      mountedStatus = player ? 'returned' : 'no-player-result';
      const mounted = post.site === 'X' ? validatedXVariants(player?.result)
        : validatedInstagramVariants(player?.result,post.site);
      const direct = post.site === 'X' ? validatedXVariants(result.urls)
        : validatedInstagramVariants(result.urls.map(url => ({url})),post.site);
      social = mounted.length ? mounted : direct;
      if(result.selectionToken){
        const observed=await browser.runtime.sendMessage({type:'snagly-network-media',request:{tabId:tab.id,pageUrl,token:result.selectionToken}}).catch(()=>[]);
        if(Array.isArray(observed)){
          const progressive=observed.filter(item=>item.kind==='mp4').map(item=>({url:item.url,quality:''}));
          const valid=post.site==='X'?validatedXVariants(progressive):validatedInstagramVariants(progressive,post.site);
          if(!social.length)social=valid;
          for(const item of observed)if(item.kind==='hls'){const url=streamUrl(item.url,post.site);if(url)hls.add(url);}
        }
      }
      selectedPlayerSources = mounted.length > 0 || direct.length > 0;
      if (!social.length && post.id !== 'video') {
        const [metadata] = await browser.scripting.executeScript({
          target,func:scanSocialPost,args:[post,pageUrl,null,result.selectionToken,true],
        }).catch(() => []);
        rememberHls(metadata?.result);
        social = (metadata?.result ?? []).filter(item=>!(/\.m3u8(?:[?#]|$)/i.test(item.url)));
      }
      // Server-rendered metadata may contain several videos of a single tweet.
      const posterId = /\/(?:ext_tw_video_thumb|amplify_video_thumb)\/(\d+)\//.exec(result.posters[0] ?? '')?.[1];
      if (post.site === 'X' && posterId) social = social.filter(item => item.url.includes('/'+posterId+'/'));
      const snapshotKey = pageUrl + '|' + post.id;
      if (instagram && !social.length && post.id !== 'video' && snapshot?.key !== snapshotKey) {
        const [response] = await browser.scripting.executeScript({
          target,func:instagramSnapshot,args:[post.id,pageUrl],
        }).catch(() => []);
        snapshotStatus = response?.result?.status ?? 'injection-failed';
        snapshot = {key:snapshotKey,status:snapshotStatus};
        if (response?.result?.html) {
          const [metadata] = await browser.scripting.executeScript({
            target,func:scanSocialPost,args:[post,pageUrl,response.result.html,result.selectionToken,true],
          }).catch(() => []);
          rememberHls(metadata?.result);
          social = validatedInstagramVariants(metadata?.result);
        }
      }
      if (post.site === 'X' && !social.length && post.id !== 'video' &&
          await browser.permissions.contains({origins:[xPublicOrigin]}) && snapshot?.key !== snapshotKey) {
        social = await publicXVariants(post.id,posterId);
        snapshot = {key:snapshotKey,status:social.length ? 'ok' : 'empty'};
        if (posterId) social = social.filter(item => item.url.includes('/'+posterId+'/'));
      }
      if (post.site === 'Facebook' && !social.length && checkPublicPlayer && post.id !== 'video' &&
          snapshot?.key !== snapshotKey) {
        const [player] = await browser.scripting.executeScript({
          target,func:publicFacebookPlayer,args:[post.id,pageUrl],
        }).catch(() => []);
        social = validatedInstagramVariants(player?.result,'Facebook')
          .map(choice => ({...choice,mediaKey:'Facebook:'+post.id}));
        snapshot = {key:snapshotKey,status:social.length ? 'ok' : 'empty'};
      }
    }
    const [current] = await browser.scripting.executeScript({
      target,
      func:(token: string | null) => {
        const player = token && document.querySelector<HTMLVideoElement>('[data-snagly-selected="' + token + '"]');
        return {pageUrl:location.href,selected:!!player,poster:player ? player.poster : ''};
      },
      args:[result.selectionToken],
    });
    if (generation !== scanGeneration) return;
    if (current?.result?.pageUrl !== pageUrl) {
      status.textContent = message('pageChanged');
      return;
    }
    if (result.selectionToken && ((!current.result.selected && !result.post) ||
        (result.posters[0] && current.result.poster && current.result.poster !== result.posters[0]))) {
      status.textContent = message('playerChanged');
      return;
    }
    const choicesForDisplay: Choice[] = [];
    let count = 0;
    const seen = new Set<string>();
    const choices: {url:string;quality:string;mediaKey?:string}[] = social.length ? social
      : (result.site ? [] : result.urls.map(url => ({ url, quality: '' })));
    for (const { url, quality, mediaKey } of choices) {
      const candidate = progressiveMedia(url) ?? (post && social.length
        ? { url, filename: post.site + '-' + post.id + '.mp4', host: new URL(url).host } : undefined);
      if (!candidate || seen.has(candidate.url)) continue;
      seen.add(candidate.url);
      choicesForDisplay.push({ ...candidate, quality, mediaKey:selectedPlayerSources ? selectionToken : mediaKey });
      count++;
    }

    const groups = groupChoices(choicesForDisplay);
    for (const group of groups) addDownload(group, result.posters);
    if(!count&&post&&hls.size&&!result.protectedMedia){
      await addStream({kind:'hls',scope:post.site,url:[...hls][0],filename:post.site+'-'+post.id+'.mp4'},'Vídeo · HLS',result.posters,pageUrl,generation);
      count=1;
    }
    if (result.site && !count && !result.protectedMedia && attempt < 3) {
      status.textContent = message('scanning');
      retryTimer = setTimeout(() => void scan(checkPublicPlayer, attempt + 1, snapshot), [500, 1000, 2000][attempt]);
      return;
    }
    const notices = [count || result.protectedMedia ? '' : message('empty')];
    if (!count && result.site === 'X' && !result.post) notices.push(message('openTweet'));
    if (post?.site === 'Instagram' && count) notices.push(message('instagramAudio'));
    if (result.protectedMedia) notices.push(message('protectedMedia'));
    if (result.streaming && !count && !instagram) notices.push(message('streaming'));
    if ((post?.site === 'Facebook' || post?.site === 'X') && post.id !== 'video' && !count && !result.protectedMedia) {
      lookupSite = post.site;
      publicPlayer.textContent = message(post.site === 'X' ? 'xPublicPost' : 'facebookPlayer');
      publicPlayer.hidden = checkPublicPlayer;
      if (checkPublicPlayer) notices.push(message(post.site === 'X' ? 'xPublicEmpty' : 'facebookPlayerEmpty'));
    }
    status.textContent = notices.filter(Boolean).join(' ');
    if (result.site && !count) {
      diagnostics.hidden = false;
      diagnosticText.textContent = JSON.stringify({
        version:browser.runtime.getManifest().version,
        postIdentified:post?.id !== 'video',
        clickedTarget:params.has('target'),
        attempt:attempt + 1,
        players:result.playerInfo,
        playerRead:mountedStatus,
        publicationRequest:snapshotStatus,
      },null,2);
    }
  } catch {
    if (generation === scanGeneration) status.textContent = message('unavailable');
  } finally {
    if (generation === scanGeneration) {refresh.disabled = retryTimer !== undefined;appUi.scanning(retryTimer!==undefined);}
  }
}

type Choice = NonNullable<ReturnType<typeof progressiveMedia>> & { quality: string; mediaKey?: string };

async function scanYouTube(tabId: number, generation: number) {
  const target = {tabId};
  const [context] = await browser.scripting.executeScript({
    target,world:'MAIN',func:youtubeContext,args:[chosenPost,params.get('target')],
  });
  const selected = context?.result;
  if (!selected?.id) {
    status.textContent = 'Abra um vídeo ou Short do YouTube, ou clique com o botão direito no link do vídeo desejado.';
    return;
  }
  if (selected.protectedMedia) { status.textContent = message('protectedMedia'); return; }
  // An explicit parameter retains the browser-only engine for regression tests
  // and troubleshooting. YouTube uses the local companion by default.
  if(params.get('engine')!=='browser'){
    const {renderLocalYouTube}=await import('../../src/local-ui');
    if(generation!==scanGeneration)return;
    streamDisposers.push(renderLocalYouTube(list,{videoId:selected.id,title:String(selected.response?.videoDetails?.title??'Vídeo do YouTube'),poster:'https://i.ytimg.com/vi/'+selected.id+'/hqdefault.jpg',sourceTab:tabId,closeAfterStart:()=>closeAfterStart.checked}));
    status.textContent='Baixe vídeo ou áudio do YouTube com o Snagly Local.';
    return;
  }
  const {youtubeFormats,lookupYouTube,mergeYouTubeResults} = await import('../../src/youtube');
  let media = youtubeFormats(selected.response,selected.id);
  let requestStatus = 'not-requested';
  if (!media.videos.length && !media.sabr && !media.hlsUrl && media.status !== 'live' && media.status !== 'restricted') {
    try {
      const fetched = await lookupYouTube(selected.id,async body => {
        const [response] = await browser.scripting.executeScript({
          target,world:'MAIN',func:youtubePlayerRequest,args:[selected.pageUrl,selected.id!,body],
        });
        return response?.result;
      });
      requestStatus = fetched.status;
      media = mergeYouTubeResults(media,fetched);
    } catch { requestStatus = 'failed'; }
  }
  const [current] = await browser.scripting.executeScript({target,func:() => location.href});
  if (generation !== scanGeneration) return;
  if (current?.result !== selected.pageUrl) { status.textContent = message('pageChanged'); return; }
  if(media.sabr||media.hlsUrl){
    await addStream({kind:media.sabr?'sabr':'hls',scope:'YouTube',sabr:media.sabr,url:media.hlsUrl,filename:'YouTube-'+selected.id+'.mp4'},media.title,media.posters,selected.pageUrl,generation);
    status.textContent='Modo de processamento no navegador. O arquivo será preparado antes da entrega ao gerenciador de downloads.';
  } else if (media.videos.length || media.audioUrl) {
    const choices = media.videos.length ? media.videos : [{
      url:media.audioUrl!,quality:'',filename:'YouTube-'+selected.id+'.m4a',
      host:new URL(media.audioUrl!).host,mediaKey:'YouTube:'+selected.id,
    }];
    addDownload(choices,media.posters,{title:media.title,audioUrl:media.audioUrl,videoUnavailable:!media.videos.length});
    status.textContent = media.videos.length
      ? 'YouTube: as opções MP4 incluem áudio. Resoluções com faixas separadas ainda não estão disponíveis.'
      : 'Este vídeo possui faixas separadas. A conversão para MP3 está disponível; juntar áudio e vídeo ainda não é suportado.';
  } else {
    status.textContent = media.status === 'live' ? 'Transmissões ao vivo e gravações de lives do YouTube ainda não são suportadas.'
      : media.status === 'adaptive-stream' ? 'O player pode reproduzir este vídeo, mas o YouTube o entrega por streaming SABR. Esse formato ainda não é suportado para download pelo Snagly.'
      : media.status === 'player-challenge' ? 'O player pode reproduzir este vídeo, mas suas fontes exigem processamento de assinatura ainda não suportado pelo Snagly.'
      : media.status === 'separate-tracks' ? 'O YouTube disponibilizou apenas vídeo sem áudio. Juntar faixas separadas ainda não é suportado pelo Snagly.'
      : media.status === 'client-error' ? 'A consulta ao player do YouTube falhou. Reproduza o vídeo e tente buscar novamente.'
      : media.status === 'restricted' ? 'O YouTube restringiu o acesso a este vídeo ou solicitou confirmação de acesso. Tente novamente mais tarde.'
      : 'O YouTube não disponibilizou uma fonte compatível nesta busca. Reproduza o vídeo e tente novamente. Fontes que exigem decifrar o player ou juntar faixas ainda não são suportadas.';
    diagnostics.hidden = false;
    diagnosticText.textContent = JSON.stringify({version:browser.runtime.getManifest().version,site:'YouTube',
      postIdentified:true,playerRead:!!selected.response,pagePlayable:media.playable,
      publicationClient:'WEB',publicationRequest:requestStatus,result:media.status},null,2);
  }
}

async function addStream(spec:Omit<StreamSpec,'maxHeight'>,title:string,posters:string[],pageUrl:string,generation:number) {
  const {renderStreamCard}=await import('../../src/stream-ui');
  if(generation!==scanGeneration)return;
  streamDisposers.push(renderStreamCard(list,spec,{title,poster:posters[0],sourceTab,pageUrl,closeAfterStart:()=>closeAfterStart.checked}));
}

function releasePreviews() {
  for(const dispose of streamDisposers.splice(0))dispose();
  for (const preview of list.querySelectorAll('video')) {
    preview.pause();
    preview.removeAttribute('src');
    preview.removeAttribute('poster');
    preview.load();
  }
}

window.addEventListener('pagehide', () => {
  scanGeneration++;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  releasePreviews();
});

async function startDownload(url: string, filename: string) {
  const source = await browser.tabs.get(sourceTab).catch(() => undefined);
  if (source) {
    await browser.windows.update(source.windowId, { focused: true });
  }
  const result = await browser.runtime.sendMessage({
    type: 'snagly-download',
    url,
    filename,
  });
  if (!Number.isInteger(result?.id)) {
    throw new Error('O navegador não conseguiu iniciar o download.');
  }
  if (closeAfterStart.checked) {
    releasePreviews();
    window.close();
  }
}

// A data URL lets the native download own the MP3 independently of this window.
// No object URL or completion listener needs to keep the conversion page alive.
function audioDownloadUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Falha ao preparar o arquivo MP3.'));
    reader.readAsDataURL(blob);
  });
}

function groupChoices(choices: Choice[]) {
  const groups = new Map<string, Choice[]>();
  for (const choice of choices) {
    const url = new URL(choice.url);
    const mediaId = /\/(?:ext_tw_video|amplify_video)\/(\d+)\//.exec(url.pathname)?.[1];
    const key = choice.mediaKey ?? (mediaId ? 'x-' + mediaId : url.origin + url.pathname);
    const group = groups.get(key) ?? [];
    if (!group.some(item => item.quality === choice.quality && (choice.quality || item.url === choice.url))) group.push(choice);
    groups.set(key, group);
  }
  const rank = (quality: string) => quality === 'HD' ? 720 : quality === 'SD' ? 360 : parseInt(quality || '0');
  return [...groups.values()].map(group => group.sort((a,b) => rank(b.quality) - rank(a.quality)));
}

function addDownload(choices: Choice[], posters: string[], options?: {title?:string;audioUrl?:string;videoUnavailable?:boolean}) {
  const candidate = choices[0];
  if (!candidate) return;
  const item = document.createElement('li');
  const preview = document.createElement('video');
  const mediaId = /\/(?:ext_tw_video|amplify_video)\/(\d+)\//.exec(candidate.url)?.[1];
  const poster = mediaId ? posters.find(url => url.includes('/' + mediaId + '/')) : posters[0];
  if (poster) preview.poster = poster;
  preview.controls = true;
  preview.muted = true;
  preview.preload = 'metadata';
  preview.playsInline = true;
  if (!options?.videoUnavailable) preview.src = choices[choices.length - 1]!.url;
  const panel = document.createElement('div');
  panel.className = 'options';
  const title = document.createElement('h2');
  title.textContent = options?.title || 'Vídeo ' + (list.children.length + 1);
  const origin = document.createElement('small');
  origin.textContent = candidate.host;
  const videoLabel = document.createElement('label');
  videoLabel.textContent = 'Vídeo · MP4';
  const resolution = document.createElement('select');
  resolution.append(new Option('Escolha a resolução para baixar', ''));
  if (options?.videoUnavailable) {
    resolution.options[0]!.textContent = 'Áudio e vídeo separados — MP4 indisponível';
    resolution.disabled = true;
  }
  for (const [index, choice] of choices.entries()) resolution.append(new Option(choice.quality || 'Original', String(index)));
  preview.addEventListener('loadedmetadata', () => {
    const index = choices.findIndex(choice => choice.url === preview.src);
    const choice = choices[index];
    const option = resolution.options[index + 1];
    if (choice && option && !choice.quality && preview.videoHeight > 0) {
      choice.quality = preview.videoHeight + 'p';
      option.textContent = choice.quality;
    }
  }, {once:true});
  videoLabel.append(resolution);
  const audioLabel = document.createElement('label');
  audioLabel.textContent = 'Áudio · MP3';
  const audio = document.createElement('select');
  audio.append(new Option('Escolha a qualidade para converter', ''));
  for (const rate of [128,192,320]) {
    for (const sampleRate of [44100,48000]) {
      audio.append(new Option(rate + ' kbps · ' + (sampleRate / 1000).toLocaleString('pt-BR') + ' kHz', rate + '-' + sampleRate));
    }
  }
  audioLabel.append(audio);
  const feedback = document.createElement('p');
  feedback.className = 'feedback';
  feedback.setAttribute('role','status');
  resolution.addEventListener('change', async () => {
    if (!resolution.value) return;
    const choice = choices[Number(resolution.value)];
    if (!choice) return;
    resolution.disabled = true;
    try {
      await startDownload(choice.url, choice.filename);
      feedback.textContent = message('started');
    } catch { feedback.textContent = message('failed'); }
    finally { resolution.disabled = false; resolution.value = ''; }
  });
  audio.addEventListener('change', async () => {
    if (!audio.value) return;
    const [bitrate, sampleRate] = audio.value.split('-').map(Number);
    const audioUrl = options?.audioUrl ?? candidate.url;
    const origin = new URL(audioUrl).origin + '/*';
    // Keep the permission request in the select's user gesture.
    const granted = await browser.permissions.request({origins:[origin]}).catch(() => false);
    if (!granted) { feedback.textContent = 'Permita acesso ao arquivo para converter o áudio.'; audio.value = ''; return; }
    audio.disabled = true;
    resolution.disabled = true;
    refresh.disabled = true;
    releasePreviews();
    feedback.textContent = 'Convertendo áudio localmente… mantenha esta janela aberta.';
    try {
      const { convertMp3 } = await import('../../src/audio');
      const blob = await convertMp3(audioUrl, bitrate!, sampleRate!, progress => { feedback.textContent = progress; });
      await startDownload(await audioDownloadUrl(blob), candidate.filename.replace(/\.[^.]+$/,'.mp3'));
      feedback.textContent = message('started');
    } catch (error) { feedback.textContent = error instanceof Error ? error.message : 'Falha ao converter o áudio.'; }
    finally { audio.disabled = false; resolution.disabled = !!options?.videoUnavailable; refresh.disabled = false; audio.value = ''; }
  });
  const formatOptions=document.createElement('div');formatOptions.className='format-options';decorateFormatLabels(videoLabel,audioLabel);formatOptions.append(videoLabel,audioLabel);
  panel.append(title,origin,formatOptions,feedback);
  item.append(preview,panel);
  list.append(item);
}

refresh.addEventListener('click', () => void scan());
publicPlayer.addEventListener('click', async () => {
  if (lookupSite === 'X') {
    const granted = await browser.permissions.request({ origins: [xPublicOrigin] }).catch(() => false);
    if (!granted) {
      status.textContent = message('xPublicPermission');
      return;
    }
  }
  await scan(true);
});
if (params.has('tab')) {
  void scan();
} else {
  void browser.tabs.query({active:true,currentWindow:true}).then(async ([tab]) => {
    if (tab?.id === undefined) return;
    await browser.windows.create({
      url:browser.runtime.getURL('/popup.html')+'?tab='+tab.id,
      type:'popup',width:960,height:680,
    });
    window.close();
  }).catch(() => { status.textContent = message('unavailable'); });
}
