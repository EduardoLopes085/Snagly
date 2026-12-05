export type StreamErrorCode='session'|'reload'|'access'|'rate-limit'|'network'|'format'|'protocol';
export type StreamErrorDetail='upstream-http'|'no-segments'|'request-timeout'|'bridge-interrupted';
export class StreamFailure extends Error {
  readonly code:StreamErrorCode;
  readonly detail?:StreamErrorDetail;
  constructor(code:StreamErrorCode,message:string,detail?:StreamErrorDetail){super(message);this.name='StreamFailure';this.code=code;this.detail=detail;}
}

// Never display a raw server/library exception: it can contain signed URLs or
// opaque session data. Keep the cause category without returning those values.
export function describeSabrError(error:unknown):StreamFailure {
  if(error instanceof StreamFailure)return error;
  const text=error instanceof Error?error.message:String(error??'');
  if(/attestation|po.?token|stream protection/i.test(text))return new StreamFailure('session','O YouTube não aceitou a sessão deste vídeo. Atualize a página e tente novamente.');
  if(/reload|expir/i.test(text))return new StreamFailure('reload','A sessão do vídeo não pôde ser renovada. Atualize a página e tente novamente.');
  if(/Server returned 429|HTTP 429/i.test(text))return new StreamFailure('rate-limit','O YouTube limitou temporariamente as solicitações. Aguarde um pouco antes de tentar novamente.');
  if(/Server returned (?:401|403)|HTTP (?:401|403)/i.test(text))return new StreamFailure('access','O YouTube recusou o acesso aos segmentos deste vídeo. Atualize a página e tente novamente.');
  if(/no (?:audio|video) format|no_(?:audio|video)_selected|selected.*format/i.test(text))return new StreamFailure('format','A faixa escolhida deixou de estar disponível. Busque a mídia novamente e escolha outra qualidade.');
  if(/Server returned 5\d\d|timeout|timed out|network|failed to fetch|stall|transporte SABR|servidor recusou um segmento/i.test(text)){
    const detail=/stall/i.test(text)?'no-segments':/timeout|timed out/i.test(text)?'request-timeout':/transporte SABR/i.test(text)?'bridge-interrupted':/Server returned 5\d\d/i.test(text)?'upstream-http':undefined;
    return new StreamFailure('network','A conexão com o servidor do vídeo foi interrompida após as tentativas automáticas. Tente novamente.',detail);
  }
  return new StreamFailure('protocol','O YouTube enviou uma resposta de streaming incompatível. Atualize a página e tente novamente.');
}
