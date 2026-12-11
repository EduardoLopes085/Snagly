# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Pessoas que querem salvar um vídeo ou extrair áudio enquanto navegam no X,
Instagram, Facebook e YouTube. O usuário principal deste projeto usa Chrome
no Windows e valoriza rapidez, baixo consumo de recursos e segurança.

## Product Purpose

O Snagly identifica a mídia escolhida e oferece os formatos compatíveis para
download. Sucesso é encontrar o vídeo correto, escolher uma qualidade e saber
se o arquivo está sendo transferido, processado ou salvo, com recuperação clara
quando uma etapa falha.

## Operating Context

- Extensão WXT com TypeScript e APIs de navegador; sem framework de interface.
- Entrada pelo ícone da extensão ou menu de contexto em sites suportados.
- Popup compacto e janela dedicada de aproximadamente 960 × 680 px.
- Selecionar uma qualidade inicia o download automaticamente. O usuário confirmou
  explicitamente que esse comportamento deve permanecer no redesenho.
- Downloads continuam em segundo plano quando a interface fecha.
- O Snagly Local é um conector externo em Rust, com yt-dlp e FFmpeg, usado no YouTube.

## Capabilities and Constraints

- Vídeo MP4 e conversão de áudio MP3, conforme as fontes disponíveis.
- No YouTube, limites de resolução de 144p até 2160p, até 60 fps; não são criadas
  qualidades que não existem na fonte.
- No modo padrão, faixas separadas são baixadas e processadas localmente antes
  de o navegador receber o arquivo pronto com tamanho conhecido.
- Envio incremental ao navegador é uma opção, com total possivelmente desconhecido.
- Permissões de detecção por rede são concedidas por site/CDN.
- Sites e contextos diferentes têm limites de detecção; não há suporte universal
  a todos os sites ou conteúdo protegido.
- Chrome e Firefox recebem builds; integração nativa real foi validada no Chrome.
- O redesenho deve preservar os motores e suas garantias de validação, limpeza
  e tratamento de dados; não introduzir permissões para fins meramente visuais.
- Temas, responsividade, fluidez, animações e erros fazem parte do pedido atual.
  O redesenho implementado usa uma biblioteca de mídia em verde profundo, com temas claro e escuro e miniatura ao lado das opções em janelas largas. Essa decisão de implementação não representa uma escolha visual expressa do usuário.

## Brand Commitments

Nome: Snagly. Linguagem direta e compreensível, prioritariamente em português
brasileiro. Mensagens não devem prometer velocidade, cobertura ou qualidades
que os dados disponíveis não comprovam.

## Evidence on Hand

Código, testes automatizados e documentação em `docs/`, `native/README.md`
e `README.md`. Miniaturas e títulos vêm da mídia identificada. Capturas de teste
e amostras sintéticas não devem ser apresentadas como conteúdo real do usuário.

## Product Principles

1. O vídeo escolhido tem prioridade sobre candidatos vizinhos em feeds e DMs.
2. A escolha da qualidade deve exigir poucos passos e iniciar o download.
3. Progresso e erros devem representar o estado real, incluindo tamanho estimado.
4. A interface deve ser leve, acessível por teclado e respeitar movimento reduzido.
5. Preferências e configurações devem ajudar sem ocupar a tarefa principal.
