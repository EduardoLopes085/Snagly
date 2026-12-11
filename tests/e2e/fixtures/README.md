# Mídia de teste

`native-audio.mp3` é a faixa sintética de `clip.mp4`, convertida para MP3 a
128 kbps e 44.100 Hz. Os testes Native Messaging usam executáveis de fixture
compilados de `native/tests/fixtures/fake_tools.rs`, sem consultar o YouTube.
O teste registra somente um host temporário com nome aleatório no HKCU, restrito
à extensão de teste, e remove esse registro ao terminar.

`clip.mp4` contém meio segundo de imagem preta e um tom de 440 Hz. É uma
amostra sintética usada para comparar os bytes do download concluído.
Os testes leem o arquivo incluído no repositório.

Para reproduzir a amostra com FFmpeg, execute na raiz do projeto.

```sh
ffmpeg -v error -f lavfi -i color=c=black:s=32x32:r=10:d=0.5 -f lavfi -i sine=frequency=440:duration=0.5 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart tests/e2e/fixtures/clip.mp4
```

## Streaming

As amostras em `hls/` derivam desse mesmo clipe sintético. `segment-0.ts.bin`
contém MPEG-TS; a extensão `.bin` evita que o TypeScript o interprete como código.
O servidor de teste o entrega como `segment-0.ts`. `init.mp4` e `part-0.m4s`
formam a variante HLS em MP4 fragmentado. `sabr-video.mp4` e `sabr-audio.m4a`
contêm as faixas separadas; `sabr.ump` as envolve em mensagens do protocolo UMP.
Nenhum desses arquivos contém mídia dos exemplos públicos de usuários.

Para gerar novamente os segmentos HLS a partir do clipe, execute dentro de `hls/`:

```sh
ffmpeg -i ../clip.mp4 -c copy -hls_time 1 -hls_playlist_type vod -hls_segment_filename segment-0.ts vod.m3u8
ffmpeg -i ../clip.mp4 -c copy -hls_time 1 -hls_playlist_type vod -hls_segment_type fmp4 -hls_segment_filename part-0.m4s fmp4.m3u8
```

Renomeie o segmento MPEG-TS para `segment-0.ts.bin`, mantendo a URI da playlist,
e ajuste `EXT-X-TARGETDURATION` para 1 se o FFmpeg arredondar o meio segundo para 0.
O servidor HTTPS local precisa de OpenSSL no PATH ou em `SNAGLY_OPENSSL_PATH`.
Os testes verificam codecs e pacotes dos downloads concluídos, além da limpeza
do armazenamento privado e do documento offscreen.

As amostras adicionais de alta resolução têm meio segundo de imagem preta,
sem áudio. O helper `qualityFixture` em `tls-fixture.mjs` as envolve no protocolo
UMP junto à faixa AAC sintética existente. Os testes conferem as dimensões e os
60 fps do MP4 baixado, sem precisar decodificar ou reproduzir vídeo 4K na máquina do CI.
Para reproduzi-las, execute dentro de `hls/`:

```sh
ffmpeg -f lavfi -i color=c=black:s=3840x2160:r=60:d=0.5 -an -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -row-mt 1 -threads 2 -pix_fmt yuv420p video-4k60-vp9.webm
ffmpeg -f lavfi -i color=c=black:s=2560x1440:r=60:d=0.5 -an -c:v libaom-av1 -cpu-used 8 -row-mt 1 -threads 2 -crf 45 -b:v 0 -pix_fmt yuv420p video-1440p60-av1.mp4
```
