# Snagly Local

Conector nativo em Rust para receber pedidos da extensão e entregar um fluxo de
mídia ao gerenciador de downloads do navegador. O executável inicia sob demanda;
não instala serviço, não inicia com o Windows e não fica ouvindo permanentemente.

Ferramentas: yt-dlp, FFmpeg e um runtime JavaScript compatível com yt-dlp (Deno
ou Node.js). O instalador copia os executáveis existentes para o diretório do
conector. Eles não são baixados nem atualizados silenciosamente. Use versões
atuais das distribuições oficiais; uma versão antiga de yt-dlp pode falhar no
YouTube. As ferramentas mantêm suas próprias licenças.

## Compilar

```sh
cargo test --locked --manifest-path native/Cargo.toml
cargo build --release --locked --manifest-path native/Cargo.toml
```

O resultado no Windows é `native/target/release/snagly-native.exe`. O usuário que
recebe o executável compilado não precisa instalar Rust.
O pacote de distribuição inclui o executável, instalador e avisos de licença.

## Instalar no Windows

Recarregue o novo build da extensão. Na janela do Snagly, expanda **Configurar
Snagly Local** e copie o ID. Na raiz do projeto, execute no PowerShell:

```powershell
.\native\install.ps1 -ExtensionId 'ID_DA_EXTENSAO' -Browser Chrome
```

O instalador procura as ferramentas no PATH. Também aceita `-YtDlpPath`,
`-FfmpegPath` e `-RuntimePath` com caminhos explícitos. Para Edge, use `-Browser
Edge`; no Firefox, use `-Browser Firefox -ExtensionId snagly@snagly-extension`.
Não requer administrador: os arquivos vão para `%LOCALAPPDATA%\Snagly\Native`
e o registro Native Messaging fica em HKCU, restrito ao ID informado.
No pacote ZIP extraído com os arquivos na mesma pasta, use `./install.ps1`
em vez de `./native/install.ps1`.

Atualize yt-dlp antes da instalação, usando o mecanismo oficial da ferramenta
(`yt-dlp -U`) ou obtendo a versão atual no repositório oficial. Execute o
instalador novamente depois de atualizar as ferramentas de origem, pois as
cópias do conector são independentes da pasta original.

Caso a política local bloqueie scripts, execute o arquivo conforme a política
permitida na sua máquina; não é necessário alterar a política global.

Para desregistrar:

```powershell
.\native\install.ps1 -ExtensionId 'ID_DA_EXTENSAO' -Browser Chrome -Uninstall
```

Os executáveis permanecem para não quebrar o uso por outro navegador. Depois de
desregistrar todos os navegadores, o diretório de instalação pode ser removido.

## Fluxo

1. Native Messaging recebe apenas ID de vídeo, limites de qualidade e opção MP3.
2. No modo padrão, yt-dlp consulta as fontes. Metadados limitados a 8 MiB são
   validados e reaproveitados por stdin, sem arquivo JSON ou segunda consulta
   obrigatória. Uma fonte MP4 completa pode ir direto ao navegador quando mantém
   resolução, fps e faixa dinâmica da seleção e não exige cabeçalhos sensíveis.
3. Para faixas separadas, yt-dlp usa seus downloaders e até três fragmentos em
   paralelo. Intermediários ficam em uma pasta temporária exclusiva do trabalho.
   O Snagly acompanha bytes, total conhecido ou estimado, velocidade e processamento.
4. FFmpeg une as faixas sem recodificar vídeo ou converte o áudio para MP3.
   Somente após sucesso o arquivo pronto é servido em `127.0.0.1`, com chave de
   256 bits, tamanho exato, ETag e suporte a HEAD e intervalos HTTP simples.
5. A opção **Mostrar no navegador desde o início** preserva o envio incremental
   por FFmpeg. Nesse modo o total pode ser desconhecido e não há retomada por
   Range. O fim HTTP válido só é enviado após sucesso do processo.
6. Cancelar no Snagly ou no navegador encerra os processos. Fechar a janela da
   extensão não encerra o download. Fechar o navegador encerra o conector.
   Após salvar, cancelar ou falhar, a pasta do trabalho é removida. Resíduos de
   falhas abruptas podem ser recuperados na próxima inicialização, após 24 horas,
   verificando o caminho e a ausência de uma instância ativa com lease exclusivo.

O relay usa buffers fixos e respeita a velocidade de leitura do navegador.
Conexões aceitas saem explicitamente do modo não bloqueante no Windows, para
não interromper transferências maiores quando o buffer do socket fica cheio.
Diagnósticos das ferramentas são classificados em memória usando linhas de
até 4 KiB. Somente códigos de erro conhecidos são enviados à extensão; os
diagnósticos brutos não são persistidos nem encaminhados. O erro específico
é preservado quando o navegador também informa uma interrupção do arquivo.

Não há exportação de cookies, leitura de perfis do navegador, servidor externo
do Snagly nem execução via shell. Configurações globais de yt-dlp são ignoradas.
A URL de entrada é construída a partir do ID validado, sempre em
`www.youtube.com/watch`. yt-dlp resolve as fontes de mídia. O endpoint local
verifica método, Host, origem quando presente e chave; não habilita CORS para
sites. Range é aceito somente para arquivos prontos. yt-dlp mantém a validação
TLS padrão; no envio imediato cada entrada de rede do FFmpeg recebe validação
TLS explícita e protocolos limitados a HTTPS/TLS/TCP.

A obtenção dos metadados ainda leva algum tempo antes dos primeiros bytes.
O navegador salva o fluxo produzido pelo aplicativo; ele não junta faixas
separadas por conta própria. MP4 usa cópia das faixas, enquanto MP3 exige
conversão e pode consumir mais CPU. Não há garantia de menor consumo em
todos os vídeos. Cancelar encerra yt-dlp e seus processos filhos no Windows.

Limites iniciais: um trabalho por vez, vídeos gravados de até duas horas,
até 16 GiB, resolução máxima 2160p e taxa máxima 60 fps. A seleção significa
"até" a qualidade escolhida. Lives e DRM não são suportados. A retomada de
arquivo pronto depende de manter o navegador/conector ativo e expira após
15 minutos sem atividade; não é retomada persistente após reiniciar o navegador.
O cache em disco pode usar aproximadamente duas vezes o limite do arquivo
durante o processamento, além do arquivo salvo pelo navegador. O monitor limita
o diretório do trabalho e não carrega o vídeo inteiro em RAM.
Uma recusa de acesso pelo YouTube ainda pode impedir o download.

O código compila em Windows e Linux; o instalador desta primeira integração é
para Windows. A instalação/integração real em outros sistemas ainda precisa
de validação. As ferramentas oficiais são [yt-dlp](https://github.com/yt-dlp/yt-dlp),
[FFmpeg](https://ffmpeg.org/download.html) e [Deno](https://deno.com/).
