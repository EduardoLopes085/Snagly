import {browser} from 'wxt/browser';
import {nativeDownloadAccepted} from './native-download';
import {writeDownload} from './download-session';
import {browserErrorCode, localError, type LocalErrorCode} from './local-errors';
import type {StreamEvent} from './stream-types';
import {validLocalRequest, validLocalUrl, validDirectYouTubeUrl, type LocalDownloadRequest} from './local-types';
import {describeLocalProgress} from './local-progress';
import {downloadMetrics,type DownloadMetrics} from './download-metrics';

type Connection = {
  request: LocalDownloadRequest; port: ReturnType<typeof browser.runtime.connectNative>;
  downloadId?: number; closed: boolean; failed: boolean; ready: boolean; started: boolean; connected:boolean;
  phase: string; text: string; code?: LocalErrorCode; stage?:string;metrics?:DownloadMetrics;
  poll?: ReturnType<typeof setTimeout>; interrupt?: ReturnType<typeof setTimeout>;
  lastProgress: number;
};

export function createLocalDownloader() {
  let active: Connection | undefined;
  let starting = false;
  const publish = async (connection: Connection, phase: StreamEvent['phase'], text: string, code?: LocalErrorCode) => {
    if (connection.closed) return;
    connection.text = text;
    connection.code = code;
    if (phase !== 'progress') connection.phase = phase;
    const {id} = connection.request;
    const downloadId = connection.downloadId;
    await writeDownload(record => record?.id === id ? {...record, phase: phase === 'progress' ? record.phase : phase, text, code, stage:connection.stage,metrics:connection.metrics, updated: Date.now(), downloadId: downloadId ?? record.downloadId} : record);
    void browser.runtime.sendMessage({type: 'snagly-stream-event', jobId: id, phase, text, code, downloadId,stage:connection.stage,metrics:connection.metrics}).catch(() => {});
  };
  const close = (connection: Connection) => {
    if (connection.closed) return;
    connection.closed = true;
    clearTimeout(connection.poll);
    clearTimeout(connection.interrupt);
    connection.port.disconnect();
    if (active === connection) active = undefined;
  };
  const fail = async (connection: Connection, code: LocalErrorCode) => {
    if (connection.closed || connection.failed) return;
    connection.failed = true;
    clearTimeout(connection.poll);
    clearTimeout(connection.interrupt);
    if (connection.downloadId !== undefined) await browser.downloads.cancel(connection.downloadId).catch(() => {});
    await publish(connection, 'error', localError(code).text, code);
    close(connection);
  };
  // One query per second until actual browser bytes arrive, without a fixed
  // 30-second cutoff. Extraction may take longer on a slow connection.
  const confirm = async (connection: Connection) => {
    if (connection.closed || connection.failed || connection.downloadId === undefined) return;
    try {
      const [item] = await browser.downloads.search({id: connection.downloadId});
      if (connection.closed || connection.failed) return;
      if (item?.state === 'interrupted') {
        // Terminal events allow the helper's specific diagnostic to arrive first.
        if (!connection.interrupt) {
          if (item.error === 'USER_CANCELED') await cancel(connection.request.id);
          else connection.interrupt = setTimeout(() => void fail(connection, browserErrorCode(item.error)), 250);
        }
        return;
      }
      if (!item) { await fail(connection, 'browser_interrupted'); return; }
      if (nativeDownloadAccepted(item)) {
        connection.started = true;
        const total=item.totalBytes>0?item.totalBytes:item.fileSize>0?item.fileSize:undefined;
        connection.metrics=downloadMetrics({scope:'file',bytes:item.bytesReceived,total,finalSize:item.state==='complete'?total:connection.metrics?.finalSize,estimated:false});
        await publish(connection, item.state === 'complete' ? 'complete' : 'started', item.state === 'complete' ? 'Download concluído no navegador.' : 'Download em andamento. Você pode fechar o Snagly.');
        if (item.state === 'complete') close(connection);
        return;
      }
    } catch { await fail(connection, 'browser_interrupted'); return; }
    if (!connection.closed && !connection.failed) connection.poll = setTimeout(() => void confirm(connection), 1000);
  };
  const cancel = async (id: string) => {
    const connection = active;
    if (!connection || connection.request.id !== id || connection.closed || connection.failed) return;
    connection.failed = true;
    clearTimeout(connection.poll);
    clearTimeout(connection.interrupt);
    try { connection.port.postMessage({type: 'cancel', id}); } catch { /* disconnect also stops the helper */ }
    if (connection.downloadId !== undefined) await browser.downloads.cancel(connection.downloadId).catch(() => {});
    await publish(connection, 'cancelled', 'Download cancelado. Você pode escolher outro formato.');
    close(connection);
  };
  return {
    status() {
      return active && !active.closed ? {id: active.request.id, filename: 'YouTube-' + active.request.videoId + (active.request.audio ? '.mp3' : '.mp4'), source: {tabId: active.request.sourceTab}, phase: active.phase, text: active.text, code: active.code,stage:active.stage,metrics:active.metrics,transport:active.request.transport??'file', downloadId: active.downloadId} : undefined;
    },
    async start(request: LocalDownloadRequest) {
      if (!validLocalRequest(request)) return {ok: false, code: 'invalid_response'};
      if (starting || active && !active.closed) return {ok: false, code: 'busy'};
      starting = true;
      let connection: Connection | undefined;
      try {
        const filename = 'YouTube-' + request.videoId + (request.audio ? '.mp3' : '.mp4');
        await writeDownload(() => ({id: request.id, filename, source: {tabId: request.sourceTab}, phase: 'preparing',transport:request.transport??'file', text: 'Conectando ao Snagly Local…', updated: Date.now()}));
        const port = browser.runtime.connectNative('com.snagly.native');
        connection = {request, port, closed: false, failed: false, ready: false, started: false,connected:false, phase: 'preparing', text: 'Conectando ao Snagly Local…', lastProgress: 0};
        const current = connection;
        active = current;
        port.onDisconnect.addListener(() => {
          void browser.runtime.lastError;
          if (!current.closed) void fail(current, current.connected ? 'connection_lost' : 'host_missing');
        });
        port.onMessage.addListener(async message => {
          if (current.closed || current.failed) return;
          if (message?.type === 'hello') {
            current.connected=true;
            if (message.available !== true) await fail(current, 'tools_missing');
            else if(!Array.isArray(message.transports)||!message.transports.includes(request.transport??'file'))await fail(current,'invalid_response');
            return;
          }
          if (message?.id !== request.id) return;
          if (message.type === 'error') { await fail(current, localError(message.code).code); return; }
          if (message.type === 'progress') {
            const described=describeLocalProgress(message);
            if(described){const metrics=downloadMetrics({scope:message.stage==='receiving'?'file':'source',bytes:message.bytes??undefined,total:message.total??undefined,speed:message.speed??undefined,estimated:message.estimated??undefined});if(metrics&&(metrics.bytes!==undefined||metrics.total!==undefined))current.metrics=metrics;}
            if(described&&(described.stage!==current.stage||Date.now()-current.lastProgress>=1000)){
              current.lastProgress = Date.now();
              current.stage=described.stage;
              await publish(current,'progress',described.text);
            }
            return;
          }
          if (message.type === 'complete') return; // Browser completion is authoritative.
          if (message.type !== 'ready' || current.ready) return;
          current.ready = true;
          if (message.filename !== filename || !(message.transport==='direct'&&!request.audio?validDirectYouTubeUrl(message.url):validLocalUrl(message.url, filename))) { await fail(current, 'invalid_response'); return; }
          if(message.transport==='file'&&typeof message.size==='number')current.metrics=downloadMetrics({scope:'file',bytes:0,total:message.size,finalSize:message.size,estimated:false});
          try {
            const id = await browser.downloads.download({url: message.url, filename, conflictAction: 'uniquify'});
            current.downloadId = id;
            if (current.failed || current.closed) { await browser.downloads.cancel(id).catch(() => {}); return; }
            current.phase = 'saving';
            current.stage = 'saving';
            await writeDownload(record => record?.id === request.id ? {...record, phase: 'saving', downloadId: id, updated: Date.now()} : record);
            await publish(current, 'progress', request.transport==='stream'?'Consultando o vídeo no YouTube… O download já está nos downloads do navegador.':'Arquivo encaminhado ao navegador. Acompanhe o salvamento nos downloads.');
            void confirm(current);
          } catch { await fail(current, 'browser_interrupted'); }
        });
        port.postMessage({type: 'start', id: request.id, video_id: request.videoId, height: request.height, fps: request.fps, transport:request.transport??'file', audio: request.audio ? {bitrate: request.audio.bitrate, sample_rate: request.audio.sampleRate} : undefined, origin: browser.runtime.getURL('/')});
        return {ok: true};
      } catch {
        if (connection) await fail(connection, 'host_missing');
        return {ok: false, code: 'host_missing'};
      } finally { starting = false; }
    },
    cancel,
    async terminal(id: number, state: 'complete' | 'interrupted', error?: string) {
      const connection = active;
      if (!connection || connection.downloadId !== id || connection.closed) return false;
      if (connection.failed) return true;
      if (state === 'complete') {
        const [item]=await browser.downloads.search({id}).catch(()=>[]);
        if(item){const size=item.fileSize>0?item.fileSize:item.totalBytes>0?item.totalBytes:undefined;connection.metrics=downloadMetrics({scope:'file',bytes:item.bytesReceived,total:size,finalSize:size,estimated:false});}
        await publish(connection, 'complete', 'Download concluído no navegador.');
        close(connection);
      } else if (error === 'USER_CANCELED') await cancel(connection.request.id);
      else {
        clearTimeout(connection.interrupt);
        clearTimeout(connection.poll);
        connection.interrupt = setTimeout(() => void fail(connection, browserErrorCode(error)), 250);
      }
      return true;
    },
  };
}
