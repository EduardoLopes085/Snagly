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

Recarregue o novo build da extensão. Na janela do Snagly, expanda **Instalar o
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
2. O conector cria um endpoint temporário em `127.0.0.1`, com porta aleatória e
   chave aleatória de 256 bits. O navegador inicia o download imediatamente.
3. yt-dlp seleciona os formatos, administra o download e chama seu próprio
   processo FFmpeg. A saída binária vai diretamente ao fluxo HTTP, sem JSON
   intermediário nem arquivo completo em disco. O conector apenas repassa os bytes.
4. O navegador recebe bytes enquanto o aplicativo processa. No MP4 o vídeo é
   copiado sem recodificação. MP3 usa o encoder de áudio do FFmpeg.
5. O fim HTTP válido só é enviado se yt-dlp concluir com sucesso. Uma falha
   deixa a resposta chunked incompleta, para o navegador sinalizar interrupção.
6. Cancelar no Snagly ou no navegador encerra os processos. Fechar a janela da
   extensão não encerra o download. Fechar o navegador encerra o conector.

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
verifica método, Host e chave, recusa Range e não habilita CORS para sites.
Cada entrada do FFmpeg recebe validação TLS habilitada e protocolos limitados
a HTTPS/TLS/TCP; o hostname é derivado da URL pelo FFmpeg.

A obtenção dos metadados ainda leva algum tempo antes dos primeiros bytes.
O navegador salva o fluxo produzido pelo aplicativo; ele não junta faixas
separadas por conta própria. MP4 usa cópia das faixas, enquanto MP3 exige
conversão e pode consumir mais CPU. Não há garantia de menor consumo em
todos os vídeos. Cancelar encerra yt-dlp e seus processos filhos no Windows.

Limites iniciais: um trabalho por vez, vídeos gravados de até duas horas,
até 16 GiB, resolução máxima 2160p e taxa máxima 60 fps. A seleção significa
"até" a qualidade escolhida. Lives, DRM e retomada por Range não são suportados.
Uma recusa de acesso pelo YouTube ainda pode impedir o download.

O código compila em Windows e Linux; o instalador desta primeira integração é
para Windows. A instalação/integração real em outros sistemas ainda precisa
de validação. As ferramentas oficiais são [yt-dlp](https://github.com/yt-dlp/yt-dlp),
[FFmpeg](https://ffmpeg.org/download.html) e [Deno](https://deno.com/).
