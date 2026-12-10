import {browser} from 'wxt/browser';
import {STREAM_HEIGHTS} from './stream-quality';
import {nativeDownloadAccepted} from './native-download';
import {localError} from './local-errors';
import type {StreamEvent} from './stream-types';
import {createProgressView,decorateFormatLabels} from './ui-components';

type Choice = {height: number; audio?: {bitrate: number; sampleRate: number}};
export function renderLocalYouTube(list: HTMLElement, options: {videoId: string; title: string; poster?: string; sourceTab: number; closeAfterStart: () => boolean}) {
  const item = document.createElement('li'); item.dataset.localYoutube = 'true'; item.lang = 'pt-BR';
  const preview = document.createElement('figure'); preview.className = 'media-preview';
  const placeholder = document.createElement('span'); placeholder.textContent = 'Carregando miniatura…';
  const poster = document.createElement('img'); poster.className = 'stream-preview'; poster.alt = ''; poster.hidden = true; poster.decoding = 'async'; poster.referrerPolicy = 'no-referrer';
  poster.addEventListener('load', () => {poster.hidden = false; placeholder.hidden = true;});
  const unavailablePreview = () => {poster.hidden = true; placeholder.textContent = 'Miniatura indisponível'; item.classList.add('without-preview');};
  poster.addEventListener('error', unavailablePreview);
  if (options.poster && /^https:/.test(options.poster)) poster.src = options.poster;
  else unavailablePreview();
  preview.append(poster, placeholder);
  const panel = document.createElement('div'); panel.className = 'options';
  const title = document.createElement('h2'); title.textContent = options.title || 'Vídeo do YouTube'; title.dir = 'auto';
  const note = document.createElement('p'); note.className = 'local-intro'; note.textContent = 'Escolha uma qualidade para começar a baixar.';
  const formats = document.createElement('div'); formats.className = 'format-options';
  const videoLabel = document.createElement('label'); videoLabel.textContent = 'Vídeo MP4';
  const video = document.createElement('select'); video.append(new Option('Selecionar resolução…', '')); video.setAttribute('aria-describedby', 'local-quality-hint');
  for (const height of STREAM_HEIGHTS) video.append(new Option('Até ' + height + 'p' + (height === 2160 ? ' · 4K' : '') + (height >= 720 ? ' · até 60 fps' : ''), String(height)));
  const audioLabel = document.createElement('label'); audioLabel.textContent = 'Áudio MP3';
  const audio = document.createElement('select'); audio.append(new Option('Selecionar qualidade…', ''));
  for (const rate of [128, 192, 320]) for (const sample of [44100, 48000]) audio.append(new Option(rate + ' kbps · ' + sample / 1000 + ' kHz', rate + '-' + sample));
  videoLabel.append(video); audioLabel.append(audio); formats.append(videoLabel, audioLabel);
  decorateFormatLabels(videoLabel,audioLabel);
  const hint = document.createElement('p'); hint.className = 'field-hint'; hint.id = 'local-quality-hint'; hint.textContent = 'Usamos a melhor qualidade disponível até a resolução escolhida. MP3 converte somente o áudio.';
  const qualityHelp=hint.textContent;
  const delivery=document.createElement('details');delivery.className='delivery-options';const deliverySummary=document.createElement('summary');deliverySummary.textContent='Modo de entrega';delivery.append(deliverySummary);
  const transportLabel=document.createElement('label');transportLabel.className='close-option';
  const immediate=document.createElement('input');immediate.type='checkbox';immediate.id='immediate-download';
  transportLabel.append(immediate,'Mostrar no navegador desde o início');
  const transportHint=document.createElement('p');transportHint.className='field-hint';transportHint.textContent='O tamanho exato aparece no navegador após unir ou converter as faixas. No envio imediato, o total pode ser desconhecido.';
  delivery.append(transportLabel,transportHint);
  const state = document.createElement('div'); state.className = 'local-status'; state.dataset.phase = 'idle'; state.setAttribute('role', 'status'); state.setAttribute('aria-live', 'polite'); state.setAttribute('aria-atomic', 'true');
  const stateTitle = document.createElement('strong'); stateTitle.textContent = 'Pronto para baixar';
  const feedback = document.createElement('p'); feedback.className = 'feedback'; feedback.textContent = 'O download aparece no navegador. Não é preciso reproduzir o vídeo.';
  state.removeAttribute('role');state.removeAttribute('aria-live');state.removeAttribute('aria-atomic');stateTitle.setAttribute('role','status');
  const progressView=createProgressView();state.append(stateTitle, feedback,progressView.root);
  const actions = document.createElement('div'); actions.className = 'local-actions';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancelar download'; cancel.hidden = true;
  const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'primary-action'; retry.textContent = 'Tentar novamente'; retry.hidden = true;
  const downloads = document.createElement('button'); downloads.type = 'button'; downloads.className = 'secondary-action'; downloads.textContent = 'Ver downloads';
  downloads.addEventListener('click', () => {void browser.runtime.sendMessage({type: 'snagly-open-downloads'}).catch(() => {feedback.textContent = 'Abra os downloads pelo menu do navegador.';});});
  actions.append(retry, cancel, downloads);
  const help = document.createElement('details'); help.className = 'local-help';
  const summary = document.createElement('summary'); summary.textContent = 'Configurar Snagly Local';
  const text = document.createElement('p'); text.textContent = 'O YouTube usa o aplicativo Snagly Local com yt-dlp e FFmpeg. No pacote do aplicativo, execute o instalador para este navegador com o ID abaixo.';
  const extensionId = document.createElement('code'); extensionId.textContent = browser.runtime.id;
  const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar ID da extensão';
  copy.addEventListener('click', () => {void navigator.clipboard.writeText(browser.runtime.id).then(() => {copy.textContent = 'ID copiado';}).catch(() => {copy.textContent = 'Selecione e copie o ID acima';});});
  const guide=document.createElement('a');guide.href='https://github.com/EduardoLopes085/Snagly/blob/main/native/README.md';guide.target='_blank';guide.rel='noopener noreferrer';guide.textContent='Abrir guia de instalação';
  const command=document.createElement('code');command.textContent=".\\native\\install.ps1 -ExtensionId '"+browser.runtime.id+"' -Browser "+(import.meta.env.BROWSER==='firefox'?'Firefox':'Chrome');
  const commandHint=document.createElement('p');commandHint.textContent='No Windows, abra o PowerShell na pasta do projeto e execute o comando abaixo. Se estiver usando o pacote ZIP extraído, troque .\\native\\install.ps1 por .\\install.ps1.';
  help.append(summary, text, guide, extensionId, copy,commandHint,command);
  let jobId: string | undefined;
  let disposed = false;
  let busy = false;
  let phase = 'idle';
  let lastChoice: Choice | undefined;
  const setBusy = (value: boolean) => {busy = value; video.disabled = value; audio.disabled = value;immediate.disabled=value; cancel.hidden = !value; formats.setAttribute('aria-busy', String(value));};
  const show = (event: StreamEvent) => {
    if (disposed) return;
    if (event.phase !== 'progress') phase = event.phase;
    state.dataset.phase = phase;
    retry.hidden = true;
    feedback.textContent = event.text ?? '';
    progressView.update(event.stage??'',phase,event.metrics);
    if(event.stage==='selected'&&event.text)hint.textContent=event.text.split('. Iniciando')[0]+'.';
    if (event.phase === 'error') {
      const error = localError(event.code);
      setBusy(false); stateTitle.textContent = error.title; feedback.textContent = error.hint;
      help.open = error.action === 'setup';
      retry.hidden = error.action !== 'retry' || !lastChoice;
      retry.textContent = 'Tentar novamente';
    } else if (event.phase === 'cancelled' || event.phase === 'complete') {
      setBusy(false); stateTitle.textContent = event.phase === 'complete' ? 'Download concluído' : 'Download cancelado';
      retry.hidden = !lastChoice; retry.textContent = 'Baixar novamente';
    } else {
      setBusy(true); stateTitle.textContent = event.stage==='processing'?'Finalizando o arquivo…':event.stage==='downloading'?'Baixando as faixas…':event.stage==='selected'?'Qualidade identificada':event.stage==='saving'?'Salvando no navegador…':phase === 'started' ? 'Download em andamento' : 'Consultando o vídeo…';
    }
    if ((event.phase === 'started' || event.phase === 'complete') && options.closeAfterStart() && Number.isInteger(event.downloadId)) {
      const confirmedJob = jobId;
      void browser.runtime.sendMessage({type: 'snagly-native-status', id: event.downloadId}).then(record => {
        if (!disposed && confirmedJob === jobId && (phase === 'started' || phase === 'complete') && nativeDownloadAccepted(record)) window.close();
      }).catch(() => {});
    }
  };
  const listener = (event: StreamEvent, sender: {id?: string}) => {
    if (sender.id === browser.runtime.id && event?.type === 'snagly-stream-event' && event.jobId === jobId) show(event);
  };
  browser.runtime.onMessage.addListener(listener);
  const start = async (choice: Choice) => {
    if (busy || disposed) return;
    lastChoice = choice; jobId = crypto.randomUUID(); phase = 'preparing'; help.open = false;hint.textContent=qualityHelp;
    show({type: 'snagly-stream-event', jobId, phase: 'progress', text: 'Conectando ao Snagly Local…'});
    try {
      const result = await browser.runtime.sendMessage({type: 'snagly-local-start', request: {id: jobId, videoId: options.videoId, height: choice.height, fps: 60,transport:immediate.checked?'stream':'file', sourceTab: options.sourceTab, audio: choice.audio}});
      if (!result?.ok) show({type: 'snagly-stream-event', jobId: jobId!, phase: 'error', code: localError(result?.code).code});
    } catch {show({type: 'snagly-stream-event', jobId: jobId!, phase: 'error', code: 'connection_lost'});}
  };
  video.addEventListener('change', () => {if (video.value) {audio.value = ''; void start({height: Number(video.value)});}});
  audio.addEventListener('change', () => {if (audio.value) {video.value = ''; const [bitrate, sampleRate] = audio.value.split('-').map(Number); void start({height: 360, audio: {bitrate: bitrate!, sampleRate: sampleRate!}});}});
  retry.addEventListener('click', () => {if (lastChoice) void start(lastChoice);});
  cancel.addEventListener('click', () => {if (jobId) void browser.runtime.sendMessage({type: 'snagly-local-cancel', id: jobId}).catch(() => {feedback.textContent = 'Cancele o arquivo nos downloads do navegador.';});});
  panel.append(title, note, formats, hint,delivery, state, actions, help); item.append(preview, panel); list.append(item);
  void browser.runtime.sendMessage({type: 'snagly-stream-status'}).then(record => {
    if (disposed || jobId || record?.source?.tabId !== options.sourceTab || !String(record.filename).startsWith('YouTube-' + options.videoId + '.')) return;
    jobId = record.id; phase = record.phase;immediate.checked=record.transport==='stream';
    show({type: 'snagly-stream-event', jobId: record.id, phase: ['preparing', 'saving'].includes(record.phase) ? 'progress' : record.phase, text: record.text,stage:record.stage,metrics:record.metrics, code: record.code, downloadId: record.downloadId});
  }).catch(() => {});
  return () => {disposed = true; browser.runtime.onMessage.removeListener(listener); poster.removeAttribute('src');};
}
