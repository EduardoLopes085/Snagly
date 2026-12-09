const errors = {
  host_missing: ['Snagly Local não está disponível.', 'Instale o conector neste navegador ou confira se o ID da extensão continua o mesmo.', 'setup'],
  tools_missing: ['A instalação está incompleta.', 'Confira yt-dlp, FFmpeg e o runtime JavaScript na pasta do Snagly Local.', 'setup'],
  connection_lost: ['A conexão com o Snagly Local foi encerrada.', 'Tente novamente. Se acontecer outra vez, confira a instalação do conector.', 'retry'],
  network: ['A conexão com o vídeo foi interrompida.', 'Verifique sua internet e tente novamente. O novo download começará do início.', 'retry'],
  timeout: ['O vídeo ficou sem responder por muito tempo.', 'Tente novamente ou escolha uma resolução menor.', 'retry'],
  restricted: ['O YouTube restringiu o acesso a este vídeo.', 'Confira se ele abre normalmente no YouTube. O Snagly não importa os cookies da sua conta.', 'none'],
  unavailable: ['Este vídeo não está disponível para download.', 'Confira se a publicação ainda existe e está disponível na sua região.', 'none'],
  rate_limit: ['O YouTube pediu uma pausa nos downloads.', 'Aguarde alguns minutos antes de tentar novamente.', 'none'],
  format_unavailable: ['Não foi possível obter um formato compatível.', 'Tente uma resolução menor. Se persistir, confira se o yt-dlp instalado está atualizado.', 'retry'],
  unsupported: ['Este vídeo não é compatível com o modo local.', 'Use um vídeo gravado de até duas horas. Lives e conteúdo protegido não são suportados.', 'none'],
  tls: ['Não foi possível verificar a conexão segura.', 'Confira a data do computador e os certificados da rede. O Snagly mantém a validação de segurança ativada.', 'none'],
  limit: ['O download ultrapassou o limite permitido.', 'O modo local aceita vídeos de até duas horas e arquivos de até 16 GiB. Escolha um vídeo menor.', 'none'],
  disk_full: ['Não há espaço suficiente para salvar o arquivo.', 'Libere espaço no disco e tente novamente.', 'retry'],
  file_access: ['O navegador não conseguiu salvar o arquivo.', 'Confira as permissões e a pasta de downloads do navegador.', 'retry'],
  browser_blocked: ['O navegador bloqueou o download.', 'Consulte os downloads do navegador para ver o motivo do bloqueio.', 'none'],
  browser_interrupted: ['O navegador interrompeu o download.', 'Consulte seus downloads e tente novamente. O novo download começará do início.', 'retry'],
  busy: ['Já existe um download local em andamento.', 'Acompanhe ou cancele o download atual antes de iniciar outro.', 'none'],
  invalid_response: ['A resposta do Snagly Local é inválida.', 'Reinstale o conector correspondente a esta versão da extensão.', 'setup'],
  processing: ['Não foi possível concluir o download.', 'Tente novamente. Se persistir, confira se o yt-dlp está atualizado ou escolha outra qualidade.', 'retry'],
} as const;

export type LocalErrorCode = keyof typeof errors;
export function localErrorCode(value: unknown): LocalErrorCode {
  return typeof value === 'string' && Object.hasOwn(errors, value) ? value as LocalErrorCode : 'processing';
}
export function localError(value: unknown) {
  const code = localErrorCode(value);
  const [title, hint, action] = errors[code];
  return {code, title, hint, action, text: `${title} ${hint}`};
}
export function browserErrorCode(error: unknown): LocalErrorCode {
  switch (error) {
    case 'FILE_NO_SPACE': return 'disk_full';
    case 'FILE_ACCESS_DENIED': case 'FILE_FAILED': return 'file_access';
    case 'FILE_BLOCKED': case 'FILE_SECURITY_CHECK_FAILED': case 'FILE_VIRUS_INFECTED': return 'browser_blocked';
    case 'NETWORK_TIMEOUT': return 'timeout';
    case 'NETWORK_DISCONNECTED': case 'NETWORK_FAILED': return 'network';
    default: return 'browser_interrupted';
  }
}
