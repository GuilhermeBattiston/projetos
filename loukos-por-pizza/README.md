# Loukos por Pizza · Plano Essencial WEBFORGE

Protótipo estático de cardápio e pedidos para apresentação comercial. O catálogo e a configuração de contato estão em `src/domain.ts`. O modal de seleção, o carrinho e a revisão do pedido usam React e TypeScript. O Vite gera arquivos estáticos.

## Executar

Use Node.js 24, em linha com o portal.

```sh
npm --prefix loukos-por-pizza ci
npm --prefix loukos-por-pizza run dev
```

Para conferir a versão estática, rode `npm --prefix loukos-por-pizza run build` e então `npm --prefix loukos-por-pizza run preview`.

A entrada em `webforge/prototypes.json` usa `draft: true`. O mecanismo de build do portal inclui rascunhos somente com `WEBFORGE_INCLUDE_DRAFTS=true`. Essa opção é para preparação local nesta entrega. O build integrado pressupõe dependências instaladas nos demais projetos selecionados. A associação de uma conta à empresa continua sob administração do portal existente. O acesso visual do GitHub Pages não protege arquivos. Para isolamento efetivo, use o portal de servidor existente com a configuração apropriada.

## Pesquisa e dados

Consulta em 9 de dezembro de 2026. O [Instagram oficial](https://www.instagram.com/loukosporpizza/) confirmou o nome, o slogan “A queridinha da cidade”, o telefone (87) 99655-1464 e a divulgação de entrega grátis sem condições públicas verificadas. A imagem de perfil pública foi usada provisoriamente como logotipo. A busca de endereço no Google Maps não retornou uma ficha verificável durante a pesquisa. O endereço indicado na página vem do briefing. A verificação do link wa.me retornou a interface genérica e não confirmou que o número recebe pedidos. A consulta ao iFood não retornou cardápio verificável.

Sabores, tamanhos, preços, bordas e quantidades são exemplos. As fotografias gastronômicas são ilustrativas, geradas com ImageGen e otimizadas em WebP. Barlow Condensed e DM Sans são servidas localmente e as licenças estão em `public/fonts`.

Pendências com a empresa: cardápio, preços, tamanhos, bordas, WhatsApp para pedidos, arquivo oficial da marca, fotos autorizadas, confirmação do endereço, horários, pagamentos, área e condições de entrega e retirada.

## Pedido e privacidade

O configurador permite um sabor no tamanho médio e até dois nos demais tamanhos demonstrativos. O cálculo usa centavos inteiros e, para meio a meio, cobra o maior preço. A opção `pricing.halfAndHalf` permite usar a média e é compartilhada pelo configurador, pelo carrinho e pela mensagem. Borda e quantidade entram no cálculo e o total dos produtos não inclui entrega.

O carrinho conserva as configurações no navegador e recalcula valores pelo catálogo ao restaurar. Dados do endereço e nome ficam no formulário, sem persistência. A prévia pode ser copiada ou compartilhada no WhatsApp por ação explícita. No protótipo o link abre sem destinatário predefinido. Abrir o aplicativo não confirma recebimento.

Exemplo: uma Grande meio a meio Calabresa e Frango com requeijão sem borda custa R$ 46,00 na política demonstrativa. Com Refrigerante 2 L, o total dos produtos é R$ 58,00. Entrega a confirmar.

## Verificar

```sh
cd loukos-por-pizza
npm run lint
npm run typecheck
npm run build
npm test
BASE_URL=http://localhost:5173 npm run test:e2e
```

O teste de navegador usa Chromium local. Informe `CHROMIUM_PATH` caso ele esteja em outro caminho. Os testes de WhatsApp interceptam a abertura e verificam o link, sem enviar mensagens.

## Demonstrar

Abra o cardápio, filtre as tradicionais e selecione Calabresa. Monte uma Grande meio a meio com Frango com requeijão, escolha a borda e adicione ao carrinho. Inclua uma bebida, altere uma quantidade e recarregue para demonstrar persistência. Finalize com dados fictícios e mostre a prévia agrupada.
