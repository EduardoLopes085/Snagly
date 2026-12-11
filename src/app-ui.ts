import {browser} from 'wxt/browser';
import {icon} from './ui-components';

export function initializeAppUi(){
  const root=document.documentElement;
  const theme=document.querySelector<HTMLSelectElement>('#theme-mode')!;
  const motion=document.querySelector<HTMLSelectElement>('#motion-mode')!;
  const close=document.querySelector<HTMLInputElement>('#close-after-start')!;
  const notice=document.querySelector<HTMLElement>('#preferences-notice')!;
  const system=matchMedia('(prefers-color-scheme: dark)');
  const apply=()=>{
    root.dataset.theme=theme.value;root.dataset.scheme=theme.value==='system'?(system.matches?'dark':'light'):theme.value;root.dataset.motion=motion.value;
    try{localStorage.setItem('snagly.appearance',JSON.stringify({theme:theme.value,motion:motion.value}));}catch{notice.textContent='A aparência será mantida apenas nesta janela.';}
  };
  theme.value=['light','dark','system'].includes(root.dataset.theme??'')?root.dataset.theme!:'system';
  motion.value=root.dataset.motion==='reduced'?'reduced':'system';
  theme.addEventListener('change',apply);motion.addEventListener('change',apply);system.addEventListener('change',apply);
  try{const preference=localStorage.getItem('snagly.closeAfterStart');if(preference!==null)close.checked=preference==='true';}catch{}
  close.addEventListener('change',()=>{try{localStorage.setItem('snagly.closeAfterStart',String(close.checked));}catch{notice.textContent='A preferência será mantida apenas nesta janela.';}});
  const downloads=document.querySelector<HTMLButtonElement>('#open-downloads')!;downloads.prepend(icon('download'));
  downloads.addEventListener('click',()=>{void browser.runtime.sendMessage({type:'snagly-open-downloads'}).catch(()=>{notice.textContent='Abra os downloads pelo menu do navegador.';});});
  document.querySelector('#preferences summary')!.prepend(icon('settings'));
  const preferences=document.querySelector<HTMLDetailsElement>('#preferences')!;
  document.addEventListener('pointerdown',event=>{if(event.target instanceof Node&&!preferences.contains(event.target))preferences.open=false;});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&preferences.open){preferences.open=false;preferences.querySelector('summary')!.focus();}});
  document.querySelector('#refresh')!.prepend(icon('refresh'));
  const list=document.querySelector('#media')!,status=document.querySelector('#status')!,empty=document.querySelector<HTMLElement>('#empty-state')!;
  const sync=()=>{const hasMedia=list.children.length>0;empty.hidden=hasMedia;document.body.classList.toggle('has-media',hasMedia);document.querySelector('#media-count')!.textContent=hasMedia?`${list.children.length} ${list.children.length===1?'mídia encontrada':'mídias encontradas'}`:'Mídia da aba';};
  const observer=new MutationObserver(sync);observer.observe(list,{childList:true});sync();
  window.addEventListener('pagehide',()=>{observer.disconnect();system.removeEventListener('change',apply);},{once:true});
  return {source(url?:string){try{const host=new URL(url??'').hostname.replace(/^(?:www|m|mobile)\./,'');document.querySelector('#source-label')!.textContent=host==='youtube.com'?'YouTube':host==='x.com'||host==='twitter.com'?'X / Twitter':host==='instagram.com'?'Instagram':host==='facebook.com'?'Facebook':'Aba atual';}catch{document.querySelector('#source-label')!.textContent='Aba atual';}},
    scanning(value:boolean){document.body.classList.toggle('is-scanning',value);status.setAttribute('aria-busy',String(value));}};
}
