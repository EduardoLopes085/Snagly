# YouTube

## Modo padrão: Snagly Local

O YouTube usa agora um aplicativo auxiliar em Rust, conectado por Native Messaging.
O modo padrão distingue fontes completas de faixas separadas. Uma fonte completa
compatível pode ir diretamente ao navegador, sem reduzir resolução/fps para
conseguir esse atalho. Para faixas separadas, yt-dlp transfere e FFmpeg une ou
converte os arquivos no disco. O Snagly mostra essas etapas antes de entregar
o arquivo pronto ao navegador, com tamanho real e suporte a intervalos HTTP.

A opção **Mostrar no navegador desde o início** mantém o fluxo incremental
anterior: o item aparece antes, mas o tamanho total pode continuar desconhecido.
Esse modo não oferece retomada por Range. Nenhum modo usa o OPFS da extensão.

O conector deve ser instalado uma vez. Consulte [instalação e limites](../native/README.md).
Sem o aplicativo, a janela exibe instruções e permanece aberta. O fechamento
automático exige confirmação de bytes recebidos ou arquivo concluído no navegador.
Uma interrupção permanece no resumo da sessão, inclusive depois de reabrir a janela.

Testes controlados no Windows exercitam Native Messaging real, o conector Rust,
HTTP chunked, downloads MP4/MP3, fechamento da janela durante o fluxo e falha do
processo local. As ferramentas nesses testes são fixtures; isso não comprova
compatibilidade universal com vídeos reais do YouTube.

A instalação atualizada de yt-dlp (2026.11.23) foi validada com saída direta
MP4 e MP3 no Short `_QJ1IqawagA`. Os primeiros bytes chegaram em aproximadamente
3,5 segundos nessa execução; esse valor não é um benchmark nem garantia para
outros vídeos. O instalador não atualiza ferramentas silenciosamente.

No modo padrão, os metadados são limitados, validados e reaproveitados pelo
yt-dlp por stdin. Não são gravados em arquivos de diagnóstico. O downloader usa
até três fragmentos concorrentes quando o protocolo suporta essa função.
O envio imediato continua usando a saída binária de FFmpeg.

Arquivos prontos suportam HEAD, GET, ETag e um intervalo de bytes por pedido,
incluindo sufixos. A pasta temporária é removida ao concluir, cancelar ou falhar.
Retomadas são limitadas à sessão ativa e a 15 minutos sem atividade. Após uma
falha abrupta, pastas antigas sem lease ativo podem ser removidas na próxima
inicialização. O custo de disco e os limites estão no guia do conector.

### Acompanhamento e recuperação

O início é confirmado pelos bytes recebidos no navegador, mesmo quando a
extração leva mais de 30 segundos. A consulta ocorre uma vez por segundo até
essa confirmação e é encerrada junto com o trabalho. Durante o download,
o conector envia contagens de bytes limitadas a uma atualização por segundo;
a interface não inventa percentual ou tempo restante sem conhecer o tamanho.

Falhas do yt-dlp são classificadas localmente usando linhas limitadas a 4 KiB.
Somente categorias e métricas de progresso chegam à interface. URLs assinadas
são usadas transitoriamente para o download, inclusive no encaminhamento direto.
Diagnósticos brutos, URLs assinadas e caminhos locais não são gravados nos
resumos da sessão nem exibidos como mensagens de erro. O navegador administra
seu próprio histórico de downloads. Problemas de
acesso, conexão, formato, certificado, instalação e disco têm orientações
distintas. As instruções de instalação abrem automaticamente apenas quando
há problema de instalação. Uma nova tentativa reinicia o download do início.

No envio imediato, conexões aceitas no Windows são configuradas para esperar
pelo navegador, respeitando o timeout de escrita. O relay agrupa cabeçalho e
conteúdo de cada bloco em um buffer fixo de aproximadamente 64 KiB. Isso
evita falhas por escrita não bloqueante sem acumular o vídeo em RAM. O custo
total de CPU e RAM também depende do yt-dlp, FFmpeg e formato escolhido;
essas mudanças não constituem um benchmark de consumo ou velocidade.

Na validação do novo modo foram concluídos MP4 e MP3 reais do Short
`_QJ1IqawagA`. Uma amostra de `Jg6ttqpg51M` selecionou 2160p/60 fps, transferiu
aproximadamente 18 MB e foi cancelada intencionalmente. A pasta temporária foi
removida. Esse teste limitado não valida a conclusão integral de um vídeo longo
em 4K/60 nem constitui comparação de CPU, RAM ou velocidade entre motores.

## Motor anterior no navegador

O restante desta página descreve o motor anterior, preservado para diagnóstico
com o parâmetro `engine=browser` na janela da extensão. Ele não é o fluxo padrão
do YouTube com o aplicativo local instalado.

O Snagly usa youtubei.js para interpretar os formatos do vídeo selecionado e
oferece MP4 progressivo, SABR e HLS compatíveis, com conversão local para MP3.
Não exige servidor nem aplicativo auxiliar. Veja os [limites do motor](streaming.md).

O seletor SABR mostra as faixas disponíveis entre 144p e 2160p (4K), incluindo
as opções de até 60 fps. Resoluções e taxas de quadros ausentes na fonte não são
criadas por ampliação ou interpolação. Para resoluções altas, VP9 e AV1 podem
ser remontados em MP4 junto com áudio AAC; a reprodução depende do codec no player.

## Como testar

1. Execute `npm run build` e recarregue a extensão no navegador.
2. Atualize a página do YouTube para carregar o observador de sessão.
3. Abra o vídeo ou Short e aguarde o carregamento do player antes de acionar o Snagly.
4. Escolha MP4 ou MP3 e autorize o acesso à CDN quando solicitado.
5. Aguarde a preparação em segundo plano. Você pode fechar a janela e reabrir o
   Snagly na mesma publicação para acompanhar ou cancelar. Ao entregar o arquivo
   ao navegador, a janela pode fechar automaticamente, conforme a preferência.

Uma publicação é selecionada por busca; playlists não são baixadas em lote.
SABR depende do contexto recente de reprodução da página, que pode ser reutilizado
com o player pausado. A extensão não chama play nem seek. Uma sessão incompleta
ou rejeitada pelo YouTube ainda pode impedir a conclusão. Mantenha a aba original
aberta durante o processamento. Trocar de vídeo invalida o contexto pendente.

## Segurança e limitações

A identidade vem da URL ou do link escolhido e é conferida com o player.
A consulta complementar usa o cliente WEB e a sessão na própria origem do YouTube,
sem ler ou exportar cookies. Restrições reais de acesso são respeitadas.
O módulo não executa scripts remotos do player; desafios de assinatura não resolvidos,
lives, DRM e codecs incompatíveis continuam fora do suporte.

O YouTube pode recusar a validação de uma sessão SABR mesmo quando o player
reproduz o vídeo. Nesse caso, o trabalho termina com uma mensagem específica.
Atualizar e reproduzir novamente pode fornecer outro contexto, mas não garante acesso.

O observador conserva apenas dois corpos recentes do protocolo em memória, com
limite e expiração. Tokens temporários não são persistidos nem registrados em logs.
Detalhes de transporte, limites e limpeza estão em [streaming](streaming.md).
As licenças ficam em YOUTUBEI-LICENSES.txt e STREAMING-LICENSES.txt no pacote.

## Validação realizada

No Chromium, o Short público `_QJ1IqawagA` concluiu os dois downloads nativos:

| Saída | Resultado verificado |
| --- | --- |
| MP4 | 2.036.300 bytes; H.264 144 × 256 e AAC; aproximadamente 75 segundos |
| MP3 | 1.204.558 bytes; áudio estéreo a 44.100 Hz; aproximadamente 75 segundos |

A escolha de até 360p usou a resolução compatível disponível, sem ampliação.
O vídeo `rX8Gz9LukkI` foi identificado e reproduzido, mas o servidor recusou a
validação da sessão SABR do download. Esse exemplo continua sendo uma limitação.
Esses resultados não comprovam cobertura geral do YouTube.

Os testes controlados também verificam segmentos SABR, HLS MPEG-TS e MP4
fragmentado, MP3, cancelamento, limpeza e rejeição de criptografia.
O Firefox possui build, mas ainda precisa de validação manual do streaming.

## Revisão de recursos em 2026-12-04

Foram removidos o transporte que serializava respostas completas de até 8 MiB
e o limite total de 1 GiB. A montagem intercala áudio e vídeo para evitar que
uma faixa inteira fique aguardando a outra na memória. O limite passou a 16 GiB,
com verificação prévia de espaço estimado. Isso não remove recusas do servidor.

Os exemplos `Jg6ttqpg51M` (13:37), `fYmEUCBuuxQ` (45:35), `MubG6Ud7DwA` (6:50)
e `NSlMvIKDPjo` (11:18) foram identificados em Chromium. As transferências
iniciaram, mas receberam recusa de sessão SABR antes da conclusão. No primeiro,
um teste mantendo o vídeo pausado chegou a aproximadamente 184 MiB.
Os resultados de testes sintéticos, inclusive em 4K/60 fps, não comprovam
que esses quatro exemplos já podem ser baixados por inteiro.

## Recuperação de interrupções SABR

A mensagem genérica que recomendava reproduzir o vídeo para qualquer falha
foi substituída por motivos distintos, sem expor o texto bruto de exceções.
Um pedido do servidor para renovar o player agora é atendido pela consulta WEB,
incluindo o contexto de recarga do protocolo. Respostas HTTP de URLs expiradas
chegam ao mecanismo de recuperação em vez de serem descartadas antes dele.
O download mantém os leitores e as faixas já recebidas durante a renovação.

Os testes controlados verificam downloads nativos completos após expiração e
recarga, o limite de duas renovações, HTTP 429 e HTTP 503. Isso corrige lacunas
locais da integração; a disponibilidade de uma sessão aceita pelo YouTube ainda
depende do vídeo e da sessão real.

Uma revisão posterior reproduziu uma espera circular quando o servidor entrega
vários segmentos de vídeo antes do áudio. As faixas agora são drenadas para
arquivos temporários independentes e consumidas pelo montador conforme necessário.
O teste que travava com 24 MiB de vídeo antes do primeiro áudio passou a concluir
o download. O timeout de leitura também passou a medir inatividade, sem interromper
uma resposta que continue entregando dados após sessenta segundos.

Se ainda ocorrer uma interrupção, a seção **Dados para diagnóstico** registra
a etapa de download e categorias fixas da falha, sem URLs ou dados de sessão.
Esses dados ajudam a distinguir o bloqueio local de uma recusa real do servidor.

## Aparência e informações do download

A janela de download tem temas claro, escuro e automático em **Preferências**.
A escolha é salva neste navegador; o movimento respeita a configuração do sistema
ou pode ser reduzido manualmente. Selecionar uma qualidade continua iniciando o
download, sem uma confirmação adicional.

Durante a preparação pelo Snagly Local, **Total das faixas** representa a soma
informada por yt-dlp para áudio e vídeo. O símbolo **≈** indica uma estimativa.
Esse valor não é o tamanho final do contêiner MP4 ou do áudio convertido.
Depois do processamento, **Arquivo final** mostra o tamanho confirmado em disco,
que também é enviado na resposta HTTP ao navegador no modo padrão.
Quando a fonte não fornece o total, a interface informa que ele ainda não é conhecido.
No modo incremental, o navegador pode continuar sem um tamanho total até a conclusão.
Velocidade é exibida somente quando há uma medição da transferência; ela não é
simulada durante a união das faixas ou depois da conclusão.

As métricas são mantidas no registro temporário da sessão para reaparecer quando
a janela do mesmo vídeo é reaberta. Não são gravadas URLs de mídia nessas métricas.
