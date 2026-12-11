# 🎬 Snagly

**Gostou do vídeo? Leve com você.**

Baixe vídeos e extraia áudio do X/Twitter, Instagram e Facebook direto no navegador. No YouTube, o **Snagly Local** acompanha a transferência e o processamento das faixas e entrega o arquivo pronto ao navegador. Escolha a resolução ou a qualidade do MP3; o envio imediato ao navegador também está disponível.

<p align="center">
  <img src="https://img.shields.io/badge/extens%C3%A3o-Manifest_V3-6366f1" alt="Extensão Manifest V3">
  <img src="https://img.shields.io/badge/v%C3%ADdeo-MP4-22c55e" alt="Vídeo MP4">
  <img src="https://img.shields.io/badge/%C3%A1udio-MP3-f59e0b" alt="Áudio MP3">
  <img src="https://img.shields.io/badge/convers%C3%A3o-local-38bdf8" alt="Conversão local">
  <img src="https://img.shields.io/badge/status-em_desenvolvimento-f97316" alt="Em desenvolvimento">
</p>

---

## ✨ Do post para os seus arquivos

Encontrou um vídeo que quer guardar ou um trecho que prefere ouvir depois? O Snagly coloca as opções de download perto do conteúdo que você está vendo.

- 🖱️ **Botão direito e pronto.** Escolha **Baixar com Snagly** na publicação para abrir a janela de download.
- 🎞️ **Veja antes de salvar.** Confira a prévia com play, pausa e controle de volume.
- 🎚️ **Escolha a resolução.** As versões disponíveis do mesmo vídeo do X ficam reunidas em um cartão. Selecionar uma opção inicia o download.
- 🎵 **Leve só o áudio.** Converta para MP3 com 128, 192 ou 320 kbps e amostragem de 44,1 ou 48 kHz.
- 💻 **Converta no seu dispositivo.** O codificador de áudio acompanha a extensão e carrega quando você usa a conversão.
- 📥 **Acompanhe pelo navegador.** Depois de entregar o arquivo ao gerenciador nativo, o Snagly pode fechar sua janela automaticamente.

## 🚀 Como usar

1. Abra a publicação ou o vídeo na rede social.
2. Clique com o botão direito e selecione **Baixar com Snagly**. Você também pode usar o ícone da extensão.
3. Confira o vídeo na prévia.
4. Escolha uma resolução em **MP4** ou uma qualidade em **MP3**.
5. Acompanhe o arquivo nos downloads do navegador.

No MP3, mantenha a janela aberta durante a conversão. Ela fecha automaticamente depois de entregar o arquivo ao navegador, se a opção de fechamento estiver marcada. O aviso nativo de download segue as configurações do seu navegador.

> Baixe conteúdo que você tem direito de salvar.

## 🌐 Onde funciona

| Plataforma | O que o Snagly procura |
| --- | --- |
| **X / Twitter** | Versões MP4 vinculadas ao tuíte escolhido, com resoluções agrupadas e identificação da publicação para evitar misturar vídeos das respostas. |
| **Instagram** | Vídeos de publicações, Reels e carrosséis, incluindo players carregados no feed, Explorar e publicações abertas pela DM. |
| **Facebook** | Fontes progressivas de vídeos, Reels e links Watch, com versões SD e HD quando disponíveis. |
| **YouTube — Snagly Local** | Aplicativo auxiliar em Rust com yt-dlp e FFmpeg: até **4K e 60 fps**, quando disponíveis. Progresso das faixas e do processamento; arquivo pronto com tamanho real e suporte a retomada durante a sessão. MP4 sem recodificar vídeo e conversão para MP3. Envio imediato opcional, com total possivelmente desconhecido. |

A cobertura depende das fontes que cada publicação disponibiliza. No Instagram, abra a publicação compartilhada pela DM para carregar o player quando o cartão da mensagem ainda não expuser os dados do vídeo.

No YouTube, o modo padrão usa o **Snagly Local**, um conector instalado uma vez no computador. A extensão envia somente o ID do vídeo e as opções escolhidas. Fontes completas compatíveis podem ir diretamente ao navegador. Para faixas separadas, o yt-dlp baixa em disco e o FFmpeg une ou converte antes de entregar o arquivo pronto ao navegador. Os temporários são limpos ao encerrar o trabalho. Não há servidor externo do Snagly, exportação de cookies nem exigência de manter o player reproduzindo. [Instalação do conector](native/README.md) · [Escopo e validação do YouTube](docs/youtube.md).

O motor de streaming no navegador continua disponível para outras redes e para diagnóstico do YouTube. Nesse motor, SABR e HLS compatíveis são montados em segundo plano antes da entrega ao gerenciador nativo. [Formatos, limites e limpeza](docs/streaming.md).

O clique com o botão direito identifica o player escolhido no feed, na publicação ou na conversa. Quando há vários vídeos elegíveis, o Snagly pede que você clique diretamente no desejado. A busca prioriza o player e sua fonte direta, consultando os metadados da publicação quando faltam resultados locais. Os endereços são validados antes de oferecer o download. A identificação em DM depende das fontes progressivas que o player ou a publicação compartilhada disponibilizam.

Quando a primeira leitura do Instagram falha, o Snagly pode consultar imediatamente os metadados da publicação no próprio site. No X e no Facebook, os botões de consulta pública oferecem uma alternativa quando o player carregado não fornece um arquivo compatível.

A detecção complementar por rede pode ser ativada por site. Ela mantém um cache limitado de metadados e exige correspondência com o player escolhido, sem capturar cookies ou mensagens. [Funcionamento e limites](docs/network-detection.md).

## 📦 Instalação

A instalação atual é manual, a partir do código deste repositório. Para gerar a extensão, use **Node.js 22 ou superior** e npm.

```sh
git clone https://github.com/EduardoLopes085/Snagly.git
cd Snagly
npm ci
npm run build
```

### Chrome e navegadores Chromium

1. Abra a página de extensões do navegador. No Chrome, use `chrome://extensions`.
2. Ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação**.
4. Selecione a pasta `.output/chrome-mv3`.

### Firefox

Use **Firefox 140 ou superior**.

1. Abra `about:debugging#/runtime/this-firefox`.
2. Clique em **Carregar extensão temporária**.
3. Selecione `.output/firefox-mv3/manifest.json`.

O carregamento temporário precisa ser repetido após reiniciar o Firefox.

**Atualizou o código?** Rode `npm run build`, recarregue a extensão e atualize a página da rede social.

## 🔒 Privacidade e permissões

O Snagly busca a mídia quando você abre sua janela ou solicita uma nova busca. O processamento e a conversão acontecem no navegador, com acesso às plataformas para obter os metadados e os arquivos.

- **Acesso à aba e aos players.** A extensão usa `activeTab`, `scripting` e um script restrito às redes suportadas para identificar o conteúdo escolhido.
- **Menu e downloads.** As permissões `contextMenus` e `downloads` permitem oferecer o atalho de botão direito e entregar os arquivos ao navegador.
- **Consultas opcionais.** O acesso ao serviço público do X e aos domínios de mídia usados na conversão depende da autorização correspondente.
- **Sessão do Instagram.** A consulta aos metadados usa sua sessão na própria origem do Instagram.
- **YouTube.** O acesso fica restrito a `youtube.com`, `www.youtube.com` e `m.youtube.com`. O acesso à CDN `googlevideo.com` é opcional, solicitado ao usar conversão ou streaming. Para SABR, um observador guarda em memória até dois corpos recentes do protocolo, de até 128 KiB cada, por até trinta minutos; não lê cookies da conta nem persiste tokens.
- **Aplicativo local.** A permissão Native Messaging conecta a extensão somente ao conector registrado para seu ID. O fluxo de mídia passa por um endpoint temporário em `127.0.0.1`, com chave aleatória. O último resultado do download é guardado na sessão do navegador, sem URLs ou tokens, para não desaparecer ao fechar a janela.

As consultas públicas do X e do Facebook são feitas sem cookies. A extensão opera sem servidor próprio e sem telemetria. Os dados de detecção ficam temporariamente em memória, e o navegador administra seu histórico de downloads.

## 🧩 Quando o vídeo não aparece

Reproduza o vídeo e use **Buscar novamente**. No Instagram, a busca também faz até três tentativas curtas para acompanhar o carregamento do player, com uma única consulta de metadados por publicação em cada busca.

Se a falha continuar, abra **Dados para diagnosticar esta busca**, quando disponível, e copie o resultado ao relatar o problema. Informe também o navegador e, se possível, um link público de exemplo. O diagnóstico mostra contagens, tipos de fonte e o resultado das etapas da busca.

### Limites da versão atual

| Recurso | Condição atual |
| --- | --- |
| Download de vídeo | Depende de uma fonte progressiva ou de streaming compatível disponível na publicação. |
| Conversão para MP3 | Arquivo de entrada de até **64 MB** e áudio de até **10 minutos**. O navegador precisa conseguir decodificar a faixa de áudio. |
| Memória durante a conversão | O áudio é decodificado em memória. O processamento usa um worker, encerrado ao terminar. |
| Áudio separado no Instagram | O vídeo salvo pode ficar sem som quando a plataforma fornece as faixas separadamente. |
| HLS | Conteúdo gravado sem criptografia, MPEG-TS ou MP4 fragmentado, com vídeo H.264, VP9 ou AV1 e áudio AAC. |
| SABR | Até 4K e 60 fps; H.264, VP9 ou AV1 com AAC. Depende da sessão e pode ser recusado pelo YouTube mesmo com o player reproduzindo. |
| Streaming MP4 | Um trabalho por vez, até 16 GiB e duas horas; processamento até duas horas. SABR pode precisar de espaço temporário de até aproximadamente duas vezes o arquivo estimado. |
| DASH, DRM, HDR e outros codecs | Indisponíveis nesta versão. |
| YouTube | Sem lives, resolução de desafios remotos do player ou acesso a conteúdo restrito. [Limitações verificadas](docs/youtube.md). |

## 🛠️ Para quem desenvolve

O projeto usa **TypeScript, WXT e Manifest V3**, com builds para Chrome e Firefox. A interface usa HTML, CSS e DOM nativos. A conversão MP3 usa `@breezystack/lamejs` em um worker carregado sob demanda.

O motor de streaming usa `googlevideo` e `mediabunny` sob demanda, com escrita incremental no armazenamento privado da extensão. As licenças acompanham o pacote. O Chrome requer versão 116 ou superior; o streaming em Firefox ainda precisa de validação manual.

```sh
npm ci
npm run check
npm test
npm run build
```

Os extratores relacionam a mídia à publicação, validam os domínios e limitam a análise dos dados da página. Nas três redes, a leitura dos dados do player pode ocorrer no contexto da página, com revalidação dos resultados pela extensão.

Os testes de navegador usam páginas controladas para reproduzir feeds, DMs, publicações, navegação interna, substituição do player e downloads. Para executá-los após o build, instale o Chromium do Playwright.

```sh
npx playwright install chromium
npm run test:e2e
```

O CI executa essa suíte em Linux com Node 24 e guarda traces de falhas. Os cenários controlados complementam a validação manual nos sites e nas sessões reais. O build de Firefox continua sendo gerado pela matriz, e a suíte de navegador desta etapa usa Chromium.

A prévia é descarregada ao fechar a janela, e os recursos temporários da conversão são liberados para coleta pelo navegador. As pastas de build, caches e perfis de teste ficam fora do versionamento.

Consulte o plano técnico e o registro de validação para acompanhar a arquitetura, os testes e os próximos marcos. [Plano técnico](SPEC.md) · [Validação inicial](docs/validacao-m1.md)

## 🗺️ Próximos passos

O roadmap completo organiza as próximas funções, melhorias e critérios de conclusão, da confiabilidade à beta pública e ao processamento de mídia. [Roadmap do Snagly](ROADMAP.md)

- [x] Download progressivo pelo gerenciador nativo.
- [x] Menu de contexto com prévia e seleção de resolução.
- [x] Conversão local para MP3.
- [x] Extratores para X, Instagram e Facebook.
- [ ] Ampliar a cobertura com testes em mais publicações e navegadores.
- [x] Implementar o motor HLS e SABR com união de faixas compatíveis.
- [ ] Ampliar a cobertura SABR e validar streaming no Firefox.
- [ ] Evoluir armazenamento e retomada de trabalhos.
- [ ] Preparar a distribuição nas lojas de extensões.

## 🤝 Contribuindo

Encontrou uma publicação que o Snagly não reconhece? Relate o navegador, o caminho usado para abrir o vídeo e o resultado da busca. Exemplos públicos ajudam a reproduzir o problema. Sugestões e pull requests também são bem-vindos.

O guia de contribuição explica branches, testes e revisão. O roteiro do GitHub acompanha a configuração manual de regras, permissões e segurança. [Como contribuir](CONTRIBUTING.md) · [Configurar o GitHub](docs/github-setup.md) · [Política de segurança](SECURITY.md)

## 📄 Licenças

O código do Snagly é distribuído sob a licença MIT. O codificador `@breezystack/lamejs` 1.2.7 é distribuído sob LGPL-3.0, com aviso incluído na extensão. Para substituir o codificador, altere a dependência e gere o build novamente. [Licença MIT](LICENSE) · [Aviso da biblioteca](public/LAMEJS-LICENSE.txt) · [Código-fonte da biblioteca](https://github.com/shijinyu/lamejs)
