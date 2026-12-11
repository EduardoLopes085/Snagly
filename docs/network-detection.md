# Detecção complementar por rede

A detecção usa `webRequest` com acesso restrito às CDNs de mídia conhecidas.
No X, Instagram e Facebook, o botão **Ativar detecção de rede neste site**
solicita autorização para a origem atual e suas CDNs. Não é solicitado acesso
irrestrito a todos os sites. O modo local do YouTube continua funcionando sem
depender de reprodução ou captura dessas requisições.

São lidos somente URL, origem, aba, frame/documento e cabeçalhos de resposta de
tipo/tamanho. Não são capturados cookies, Authorization, corpos de requisição
ou o conteúdo das mensagens. O cache contém apenas metadados em memória:
128 candidatos por aba, 512 globais e validade de dez minutos. URLs assinadas
são preservadas integralmente para uso transitório, sem logs ou armazenamento
persistente. Navegação para um novo documento em um site permitido, fechamento
da aba e revogação limpam os candidatos. A limpeza de navegação ocorre em
`onBeforeRequest` da página principal, antes dos cabeçalhos das novas mídias.
Alterações de URL por `history.pushState` no mesmo documento preservam o cache:
a consulta continua exigindo a identidade do vídeo selecionado e seu documento.

O cache complementa os adaptadores existentes. A consulta exige o elemento
anteriormente selecionado e o mesmo documento/frame. A correspondência usa
a URL do player ou a identidade do vídeo presente no poster do X. Um candidato
vizinho não é aceito apenas por estar na mesma aba. Casos Meta com player blob
sem identidade verificável continuam dependendo dos adaptadores/metadados.

MP4, HLS e manifests DASH/MPD são classificados. Segmentos M4S/TS e respostas
MP4 sem identidade de arquivo completo não são oferecidos como vídeos inteiros.
HLS identificado pode ser usado pelo motor existente. A classificação de MPD
não adiciona download genérico de DASH a todos os sites; no YouTube o yt-dlp
é responsável pelos formatos e protocolos que suporta.

Uma permissão concedida após o carregamento não recupera requisições passadas:
novas requisições do player precisam ocorrer para que possam ser observadas.
Observação e correspondência não substituem a identificação do conteúdo escolhido.
