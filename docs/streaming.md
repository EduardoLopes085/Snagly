# Downloads SABR e HLS

O processamento acontece no navegador, sem servidor, executável auxiliar ou Rust.
googlevideo interpreta SABR; mediabunny lê os segmentos e grava o contêiner MP4.
Esses módulos são carregados sob demanda. O vídeo não é recodificado: a extensão
remonta os pacotes compatíveis, preservando a qualidade e evitando esse custo de CPU.
MP3 exige decodificação e conversão local e, por isso, consome mais recursos.

## Formatos e limites

- SABR: vídeo H.264, VP9 ou AV1 e áudio AAC, sujeitos à validação da sessão pelo YouTube.
- HLS: conteúdo gravado, sem criptografia, em MPEG-TS ou MP4 fragmentado,
  com vídeo H.264, VP9 ou AV1 e áudio AAC. Playlists mestre podem selecionar a qualidade.
- Lives, LL-HLS, playlists criptografadas, DRM, HDR, DASH e outros codecs não fazem
  parte deste suporte.
- Um trabalho por vez; MP4 até 16 GiB e duas horas; processamento até duas horas.
- O tamanho estimado das faixas é comparado à quota disponível antes do início.
  Para SABR, a verificação reserva margem para as faixas recebidas e o arquivo
  final: a necessidade temporária pode chegar a aproximadamente duas vezes o
  tamanho estimado, mais a margem de segurança.
  O navegador ainda pode ficar sem espaço durante o trabalho; a falha é tratada
  e os temporários são removidos. A estimativa não reserva espaço em disco.
- MP3 mantém os limites de 64 MiB de entrada e dez minutos.
- SABR apresenta as qualidades disponíveis de 144p, 240p, 360p, 480p, 720p,
  1080p, 1440p e 2160p (4K), com opções distintas de taxa de quadros até 60 fps.
  A seleção identifica a faixa exata, sem substituir uma opção 60 fps por 30 fps.
- No HLS, a resolução escolhida é um teto: usa-se a melhor opção compatível
  disponível até esse valor, preservando os quadros da fonte, sem ampliar a imagem.
- VP9 e AV1 são remontados em MP4 sem recodificação. A reprodução do arquivo
  depende do suporte do player ao codec; o contêiner MP4 sozinho não garante isso.

## Execução e limpeza

Um worker lê e monta a mídia, com cache limitado e escrita incremental no OPFS,
o armazenamento privado da extensão. No Chrome, um documento offscreen mantém
o processamento sem abrir uma aba visível. A interface permite acompanhar e cancelar.
Após o trabalho ser aceito, fechar a janela não cancela a preparação. Reabrir o
Snagly sobre a mesma publicação recupera o progresso e o botão de cancelar.
Após a preparação, o arquivo é entregue ao gerenciador de downloads do navegador;
a janela pode fechar conforme a preferência do usuário.

O transporte SABR entrega blocos de até 64 KiB com controle de demanda, usando
portas entre os contextos. A conversão para base64 fica restrita a cada bloco
nas mensagens JSON do navegador; o buffer decodificado é transferido ao worker.
Uma resposta inteira não é mais convertida em texto e copiada por vários contextos.
O limite por resposta é de 64 MiB; não é o limite do vídeo completo.
O montador intercala as faixas por timestamp, mantendo um pacote pendente por faixa
e sinalizando o fim de cada faixa imediatamente. Isso limita a fila interna do
montador quando uma faixa avança ou termina antes da outra.

Cada faixa SABR é recebida independentemente em um arquivo temporário no OPFS,
com acesso dentro do worker. O montador lê desse armazenamento conforme precisa.
Isso evita um bloqueio circular: o protocolo podia parar ao encher a fila de vídeo
antes de alcançar o áudio da mesma resposta, enquanto o montador aguardava o áudio
para consumir mais vídeo. Um teste com 24 MiB de vídeo antes do primeiro áudio
reproduziu o travamento e passou a concluir o download após essa mudança.
Blocos de leitura são limitados a 256 KiB. Quando o armazenamento de uma faixa é
totalmente consumido e atingiu 16 MiB, ele é truncado para reutilização durante
a recepção. O armazenamento restante é removido com os demais temporários.

O tempo limite de leitura mede inatividade, em vez da duração total da resposta:
uma resposta saudável pode levar mais de sessenta segundos se continuar entregando
dados. Esperas por cabeçalhos ou por novos blocos ainda têm limite.

Ao terminar ou interromper o download nativo, a extensão revoga a URL temporária,
remove os arquivos do trabalho e encerra o worker e o documento offscreen.
Cancelamentos e erros também fazem essa limpeza. Diretórios de trabalhos
interrompidos pelo encerramento do navegador são removidos na próxima inicialização
do motor. Arquivos e caches de outros sites não são apagados.

## Segurança

URLs precisam usar HTTPS e pertencer às CDNs permitidas para a plataforma.
Há limites de tamanho, tempo, quantidade de requisições e mensagens entre contextos.
Os segmentos são solicitados sem credenciais e sem seguir redirecionamentos.
A política de scripts continua restrita aos arquivos empacotados na extensão.

Para SABR, um observador na página do YouTube guarda somente os dois corpos
recentes de requisição do protocolo, de até 128 KiB cada, por até trinta minutos.
Ele não faz novas requisições nem lê cookies da conta. O contexto do protocolo
pode conter tokens temporários de reprodução: eles ficam em memória, sem logs
ou persistência. A identidade da mídia e da aba é conferida antes de reutilizá-los.
O transporte SABR usa a origem da página, validando destino e tamanho da resposta.
Uma recusa de acesso do servidor encerra o trabalho.

O motor consulta o contexto mais recente da página durante transferências longas
e usa o callback de atualização da prova de sessão previsto pela biblioteca. Ele reutiliza
somente contexto disponibilizado pelo player; não gera provas artificiais nem
executa desafios remotos na extensão. Tentativas de renovação são limitadas.
O código não exige reprodução contínua nem chama play/seek. Um player pausado
funciona quando a página já forneceu uma sessão aceita pelo YouTube; um contexto
inicial incompleto ou recusado continua sendo uma limitação real.

Pedidos SABR para recarregar os dados do player e URLs expiradas com HTTP 403
passam pelo callback de renovação do player. Ele faz uma nova consulta WEB à
origem fixa do YouTube, encaminhando o contexto de recarga fornecido pelo
protocolo, e revalida identidade, URL e qualidade escolhida. O motor atualiza
URL e configuração sem recriar os leitores ou descartar as faixas recebidas.
São permitidas no máximo duas consultas de renovação por trabalho, com timeout
e cancelamento. Esse processo não garante que uma sessão recusada será aceita.

Erros de rede, limitação de solicitações, acesso negado, sessão expirada,
faixa indisponível e protocolo incompatível recebem mensagens distintas.
Exceções cruas da biblioteca e URLs assinadas não são exibidas na interface.
Falhas de download também preenchem a seção **Dados para diagnóstico** com
versão, plataforma, protocolo, etapa e categorias fixas de erro. Esse JSON não
contém URLs, corpos de requisição ou tokens. Ele diferencia ausência de segmentos,
tempo limite de leitura, erro HTTP do servidor e interrupção da comunicação.

## Verificação

Os testes de navegador exercitam downloads reais do gerenciador com segmentos
sintéticos HLS e SABR, verificam os pacotes do arquivo final, a conversão MP3,
o cancelamento, a rejeição de criptografia e a limpeza de temporários.
Também há cenários com o player pausado e um contexto de dez minutos, uma resposta
maior que o antigo limite de 8 MiB, e fechamento/reabertura durante a preparação.
Há testes de download concluído após renovação de URL expirada e pedido SABR
de recarga do player, além de falhas limitadas para renovações repetidas,
HTTP 429 e HTTP 503.
Há amostras sintéticas de 3840 × 2160 em VP9 e 2560 × 1440 em AV1, ambas a
60 fps: os testes verificam resolução, codec, taxa de quadros e áudio do MP4 final.
Os testes usam HTTPS local e precisam de OpenSSL disponível no PATH ou em
SNAGLY_OPENSSL_PATH; no Windows também procuram a instalação do Git.
As permissões de CDN são concedidas apenas na cópia temporária usada pelo teste.

O fluxo completo foi validado em Chromium. O build de Firefox é gerado, mas
o processamento de streaming ainda precisa de validação manual nesse navegador.
Não foi realizado um benchmark comparativo de CPU ou RAM total dos processos.
Uma leitura de heap JavaScript isolada não equivale à RAM mostrada pelo sistema:
ela não inclui todos os buffers externos, processos do navegador ou o player.

Na rodada de 2026-12-04, os quatro exemplos públicos enviados foram identificados
e iniciaram transferências, mas receberam recusas de sessão antes da conclusão.
O teste com `Jg6ttqpg51M`, mantendo o player pausado, recebeu aproximadamente
184 MiB antes da recusa. Não constitui um download longo bem-sucedido.
Ver [validação do YouTube](youtube.md).

As licenças MIT de googlevideo e MPL-2.0 de mediabunny, com referências aos
respectivos fontes, acompanham o pacote em STREAMING-LICENSES.txt.
