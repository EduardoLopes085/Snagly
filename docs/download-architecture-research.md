# Investigação: detecção de mídia e transporte de downloads

Data: 9 de dezembro de 2026.

## Escopo e conclusão

Foram consultados documentos oficiais do Video DownloadHelper, código público
do Cat Catch, API e código do Cobalt, código do yt-dlp e referências do Chrome/HTTP.
Também foram executados downloads e observações no Chrome de testes com o Snagly
instalado. Não foi feita auditoria do binário atual do DownloadHelper nem uma
comparação de desempenho entre extensões instaladas.

A recomendação é separar detecção, transferência das fontes, processamento e
entrega do arquivo. Abrir um item no Chrome imediatamente não transforma um
fluxo em processamento em um arquivo com tamanho conhecido e retomada garantida.
Uma arquitetura com caminhos diferentes por tipo de mídia é mais adequada que
forçar todos os casos pelo mesmo pipe.

## O que as outras ferramentas mostram

### Video DownloadHelper atual

A documentação informa que a versão 10, lançada em dezembro de 2025, eliminou
o aplicativo auxiliar. O produto atribui ganhos ao uso do cache do navegador.
O diálogo de salvar aparece após a conclusão em operações descritas pela ajuda.
Isso é diferente de garantir que um arquivo remuxado apareça no gerenciador nativo
com total conhecido desde o primeiro instante.
[Changelog oficial](https://downloadhelper.net/changelog) ·
[About V10](https://help.downloadhelper.net/article/21-about-v10).

A política de privacidade descreve observação de rede e navegação para detectar
HLS, DASH e arquivos progressivos, scripts específicos de sites e processamento
em documento offscreen. Isso documenta capacidades, não os algoritmos internos
ou o uso de uma biblioteca particular.
[Política oficial](https://api.downloadhelper.net/privacy).

O código público do antigo aplicativo auxiliar está arquivado. Não deve ser
tratado como implementação do motor atual.
[Repositório do antigo CoApp](https://github.com/aclap-dev/vdhcoapp).

### Cat Catch: evidência verificável de detecção

O código observa requisições e respostas, filtra por extensão e tipo de conteúdo,
associa dados à aba, evita URLs repetidas e limpa dados antigos. Também lê
`Content-Range` para obter o tamanho completo quando a resposta contém somente
uma parte. O módulo HLS possui um downloader de segmentos com concorrência e
tentativas. São exemplos concretos de detecção por rede e tratamento de
segmentos, além da inspeção do DOM.
[Detecção](https://github.com/xifangczy/cat-catch/blob/master/js/background.js) ·
[HLS](https://github.com/xifangczy/cat-catch/blob/master/js/m3u8.js).

O manifesto usa acesso amplo a sites. O Snagly pode aproveitar o princípio de
observação sem adotar esse mesmo escopo de acesso.
[Manifesto](https://github.com/xifangczy/cat-catch/blob/master/manifest.json).

### Cobalt: exemplo público de um site de downloads

A API distingue redirecionamento para a fonte, túnel com processamento e
processamento no cliente. Quando o tamanho final não é conhecido, distingue
`Estimated-Content-Length` de `Content-Length`. O código de processamento usa
FFmpeg e encaminha a saída ao cliente. Logo, um site também pode entregar um
fluxo sem saber o tamanho exato; hospedar o processamento não elimina essa
limitação.
[API](https://github.com/imputnet/cobalt/blob/main/docs/api.md) ·
[Processamento](https://github.com/imputnet/cobalt/blob/main/api/src/stream/ffmpeg.js).

Esses exemplos não permitem generalizar como funcionam sites fechados de download.

### yt-dlp: transferência e progresso

O yt-dlp oferece saída estruturada de progresso e concorrência de fragmentos
para seus downloaders DASH/HLS nativos. Já o downloader externo FFmpeg segue
outro caminho; acrescentar `-N` ao comando atual não ativa automaticamente essa
concorrência no FFmpeg.
[Opções oficiais](https://github.com/yt-dlp/yt-dlp#download-options) ·
[Downloader externo, versão instalada](https://github.com/yt-dlp/yt-dlp/blob/2026.11.23/yt_dlp/downloader/external.py).

## O que existe no Snagly

Em [main.rs](../native/src/main.rs), `download_command` força `--downloader ffmpeg`
e saída binária para stdout. `stream_media` a repassa pelo loopback. A resposta
HTTP usa `Transfer-Encoding: chunked`, não envia `Content-Length`, recusa pedidos
com `Range` e atende uma transferência por trabalho.

Isso traz consequências diferentes:

- O Chrome recebe os bytes produzidos pelo aplicativo local, e não acompanha
  diretamente as requisições das faixas ao YouTube.
- Antes dos primeiros bytes, o item já existe no Chrome, mas pode permanecer em
  zero enquanto o yt-dlp consulta e prepara as fontes.
- O tamanho final ainda não é conhecido durante o remux. Percentual e ETA exatos
  não podem ser deduzidos apenas pelo fluxo de saída.
- A velocidade exibida pelo Chrome mede a recepção da saída local. Ela não é uma
  medida independente da velocidade de cada fonte nem da etapa de processamento.
- O endpoint atual não oferece retomada por offset. Reiniciar um pipe não é
  retomar os mesmos bytes de um arquivo estável.

`Content-Length` precisa representar o tamanho real da resposta. Não deve receber
um valor aproximado nem simplesmente a soma dos tamanhos de áudio e vídeo.
[Semântica de Content-Length](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Length).

Retomada HTTP exige tratamento correto de `Range`, `Content-Range`, respostas
parciais e disponibilidade dos mesmos bytes. Anunciar suporte sem implementá-lo
não resolve o problema.
[HTTP Range](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests).

## Observações executadas nesta investigação

Ambiente: Chromium de testes, perfil isolado, build atual da extensão e conector
instalado, yt-dlp 2026.11.23. Foram lidos `chrome.downloads` e os dados renderizados
em `chrome://downloads`. Não foram exportados cookies nem registrados URLs
assinadas, tokens ou diagnósticos brutos.

### Short público `_QJ1IqawagA`

Pedido de 360p. O arquivo verificado contém H.264/AAC em 144 × 256, não 360p
fabricado por ampliação.

| Observação | Resultado nesta execução |
| --- | --- |
| Primeiros bytes percebidos no Chrome | aproximadamente 4,54 s |
| Conclusão pelo Snagly | aproximadamente 4,75 s |
| Total informado durante a transferência | 0, com percentual indeterminado |
| Tamanho após concluir | 2.042.402 bytes |
| Velocidade na interface do Chrome | apareceu durante o recebimento |
| Retomada | `canResume: false`, sem estado de retomada observado |

Em execuções separadas, o yt-dlp usando o downloader padrão e arquivo em disco
concluiu o mesmo Short em aproximadamente 5,8–6,2 s. Uma execução forneceu as
faixas `160+140`, protocolo `https+https`, com totais de 824.724 e 1.218.832 bytes
e velocidades por faixa. A maior parte do tempo observado nessa execução veio
antes do início da transferência; não houve demonstração de aceleração ao
trocar o downloader nesse vídeo curto.

O arquivo remuxado padrão teve 2.079.412 bytes. Diferentes empacotamentos não
produzem necessariamente a soma exata dos bytes das faixas de origem.

### Amostra limitada de `Jg6ttqpg51M`

Foi solicitado o limite de 2160p, com cancelamento após uma amostra de cerca de
9,35 MB, aos 14,4 s. Os primeiros bytes apareceram por volta de 11,3 s. Nesse
momento o Chrome mostrava velocidade, total desconhecido e `canResume: false`.
Não apareceu indicação de retomada nessa execução.

Esse teste não valida a conclusão de um vídeo longo, a resolução efetivamente
selecionada ou 4K/60. O cancelamento foi intencional para limitar a transferência.

Essas medições são diagnósticos pontuais, sem controle de cache, congestionamento
ou repetição estatística. Não são benchmark de produtos, CPU ou RAM. O relato
de “retomando” permanece pendente de reprodução no cenário que o provoca.

## Arquitetura proposta para o Snagly

### Detecção em camadas

1. Manter o vínculo entre player escolhido, publicação e vídeo esperado.
2. Acrescentar observação de rede nos sites autorizados, com filtros de URL e
   MIME, incluindo manifests carregados por fetch/XHR. Não limitar a inspeção
   a requisições do tipo `media`.
3. Associar candidatos por aba, frame, documento e navegação. Um anúncio, resposta
   ou iframe vizinho não pode vencer apenas por ter iniciado uma requisição.
4. Interpretar manifests sob demanda e agrupar qualidades/faixas do mesmo item.
   DASH usa MPD como manifesto; HLS normalmente usa playlists M3U8. Um segmento
   MP4/M4S isolado não é necessariamente um vídeo completo.
5. Preservar a URL assinada original para o download. Deduplicação deve usar
   identidade de mídia/representação quando disponível, sem remover parâmetros
   de autenticação indiscriminadamente.
6. Manter somente metadados em cache com limites por aba e globais, expiração e
   limpeza na navegação. Limites iniciais propostos para validar: 128 candidatos
   por aba, 512 globais, TTL de 10 minutos e manifests de até 2 MiB.

`webRequest` exige permissão própria e acesso à origem da requisição e da página
que a iniciou. A proposta requer uma experiência explícita de autorização de
site/CDN. Acesso concedido depois de uma requisição não permite recuperar
retroativamente seus cabeçalhos.
[Permissões da API](https://developer.chrome.com/docs/extensions/reference/api/webRequest#permissions).

### Seleção do transporte

| Caso | Caminho proposto | Limite que deve ficar claro |
| --- | --- | --- |
| Arquivo completo com áudio e vídeo juntos | URL direta para o navegador quando o contexto de acesso permitir | Tamanho/retomada dependem da fonte |
| Faixas separadas, DASH ou HLS | Avaliar downloaders nativos do yt-dlp e concorrência limitada; FFmpeg para remux | Progresso da origem deve ser acompanhado pelo Snagly |
| MP3 | Download da faixa de áudio e conversão | Transferência e conversão são etapas diferentes |
| Exigência de item imediato no Chrome | Manter opção de saída incremental | Total pode continuar desconhecido; retomada exige armazenamento dos bytes |
| Exigência de total exato e retomada pelo Chrome | Arquivo final estável servido localmente com HEAD/GET/Range | Arquivo precisa estar pronto; há armazenamento e leitura adicional em disco |
| Salvar diretamente pelo auxiliar | yt-dlp grava o resultado no destino escolhido | Não cria automaticamente um download nativo no Chrome |

Não há uma troca simples que garanta simultaneamente tamanho exato inicial,
início imediato para qualquer conversão, nenhuma persistência em disco e
retomada arbitrária de um arquivo que ainda não existe por completo.

Para streaming, começar avaliando 2–4 fragmentos em paralelo, sob limite global,
em vez de multiplicar conexões sem medir. Quando a fonte permite, copiar codecs
em vez de recodificar. Não usar fallback de qualidade silencioso como solução de
desempenho: mostrar a qualidade efetivamente obtida.

### Progresso e erros

Exibir fases distintas: consulta, transferência, união/conversão e arquivo
concluído. Dados estruturados devem distinguir bytes por faixa, total conhecido,
estimativa, velocidade e ETA. Não somar percentuais de faixas nem confundir o
fim da transferência com o fim do remux. O evento `downloads.onChanged` não
notifica cada atualização de bytes; acompanhamento por essa API deve ser
consultado sob demanda ou com cadência limitada.
[Referência downloads](https://developer.chrome.com/docs/extensions/reference/api/downloads#event-onChanged).

## Próxima implementação recomendada

1. Medir separadamente consulta, rede, processamento e entrega, preservando apenas
   números e categorias de falha, sem dados privados.
2. Construir um protótipo comparativo entre o pipe atual e o download em disco
   pelo yt-dlp, com mesmos formatos, vídeos e limites de concorrência. Validar
   1080p, 4K/60, vídeo longo, rede lenta, falha e cancelamento.
3. Escolher a política de transporte a partir desses resultados. Medir tanto o
   tempo até o primeiro byte quanto o tempo até o arquivo utilizável.
4. Implementar a observação de rede como complemento dos adaptadores atuais,
   testando especialmente feed, postagem citada, carrossel e DM.

Critérios de aceitação: qualidade real preservada; ausência de arquivo truncado
marcado como completo; recuperação específica; nenhuma promessa falsa de
retomada; cache limitado e limpo; testes de Range se essa função for oferecida;
medição de CPU/RAM/disco de toda a árvore de processos; nenhuma exportação de
cookies ou abertura irrestrita de acesso a sites como requisito padrão.

Nesta investigação foi adicionada documentação. O motor e as permissões da
extensão não foram alterados.
