# Loukos por Pizza — revisão 2.0

**Parecer: homologação.** O cardápio demonstrativo está separado do servidor Node 24 e SQLite. O servidor recalcula pedidos e confirma o resultado no SDK do Mercado Pago. A configuração aceita apenas modo desligado ou sandbox. O painel de comandas permanece local. A barreira do portal é visual e não protege dados privados.

| Critério | Situação, evidência e pendência |
|---|---|
| 1. Página 404 | Corrigido. `404.html` com volta ao cardápio. Servidor respondeu 404 por GET e HEAD; API mantém JSON. No Pages compartilhado, o tratamento automático de URL inexistente depende do fallback da raiz. |
| 2. CTA inicial | Verificado pelo smoke do Edge. Cardápio e pedido acessíveis a partir da abertura. |
| 3. Título | Verificado em `index.html`. A tela 404 tem título próprio. |
| 4. Descrição | Verificada em `index.html`. Identifica a versão demonstrativa. |
| 5. Open Graph | Corrigido: descrição, imagem com base do build e texto alternativo. Prévia externa e URL canônica dependem do domínio definitivo. |
| 6. Favicon | Verificado no HTML. Usa a marca já disponível. |
| 7. Indexação | Verificado: metatag noindex permanece. Regras robots para o host dependem da configuração compartilhada do Pages. |
| 8. Sitemap | Não aplicável à prévia noindex. |
| 9. Alternativos | Revisão de código e carregamento das imagens no smoke. Fotos continuam identificadas como ilustrativas. |
| 10. Responsividade | Smoke no Edge em 320, 360, 390, 430, 768, 1024, 1440 e 1920 px. Sem validação em dispositivo físico. |
| 11. CTA móvel | Carrinho e navegação verificados pelo smoke. |
| 12. Carregamento | Checkout simulado cobre envio duplo e timeout. Não houve medição de pico. |
| 13. Erros e vazios | 404 e recuperação de sessões/pagamentos cobertas pelo teste HTTP e pelo contrato de UI. |
| 14. Confirmação | Servidor exige evidência do gateway; abertura do WhatsApp não confirma venda. |
| 15. Privacidade | Inventário abaixo. Minuta pública aguarda dados operacionais. |
| 16. Termos | Inconclusivo. Entrega, cancelamento, reembolso e atendimento exigem regras do estabelecimento. |
| 17. Cookies e armazenamento | Sessão e armazenamento de carrinho/referência inventariados. SDK externo só no checkout sandbox. |
| 18. Analytics | Não habilitado. Nenhum rastreador ou evento novo. |
| 19. Contatos | Catálogo demonstrativo. Validar endereço, horário, preços, contato de pedidos e condições de entrega com a pizzaria. |
| 20. Validação | Lint, tipos, build, 8 testes de domínio, smoke em 8 larguras, 21 testes do servidor, 12 contratos de interface com gateway simulado e verificação HTTP 404. npm audit sem avisos no frontend e servidor nesta execução. |

## Segurança, dados e lançamento

| Controle | Evidência e risco residual |
|---|---|
| Sessão e autorização | `server/tests/payments.test.ts` cobre cookie, dono, origem e CSRF. Painel depende do isolamento local e não deve ser exposto como área administrativa pública. |
| Integridade financeira | Suíte do servidor cobre preço, moeda, conta, referência, idempotência, concorrência, timeout, replay, expiração, estorno e chargeback por simulação. |
| Pix, cartão e webhook | Histórico deste chat registra cartão aprovado, QR Pix pendente e 202 do simulador. Não foram criadas novas transações nesta revisão. Aprovação de Pix, 3DS real e estorno no sandbox seguem sem nova evidência externa. |
| Chaves, banco e cópias | Git ignora o .env e SQLite. Testes verificam separação das pastas públicas, backup e restauração. Varredura integral do histórico, ACLs da máquina de produção e operação de backups não verificadas. |
| HTTP, cache e perímetro | 404 de navegação preserva JSON das APIs, e o servidor envia no-store para HTML. Proxy, HSTS, limites de HTTP/2 e comportamento entre intermediários dependem da hospedagem definitiva. |
| Dados do pedido | Nome e endereço, complementos e observações entram no snapshot cifrado. Gateway recebe valor, referência e dados necessários ao pagamento, com tokenização oficial para cartão. Cliente pode compartilhar resumo pelo WhatsApp. Retenção, descarte, contatos de direitos e responsáveis precisam ser definidos. |
| Controles sem componente | SAML, OAuth/OIDC, GraphQL, MFA, JWT, RLS, uploads, XML, fidelidade, assinaturas e IA não são componentes deste checkout. |
| Capacidade | Sem SLO aprovado, medição de tráfego, Lighthouse, axe, carga ou estimativa de custo nesta revisão. Build isolado mediu cerca de 85 kB gzip no JS inicial e 4,3 kB no código próprio do componente financeiro. O SDK remoto é separado. |

Texto de privacidade para revisão do estabelecimento: “Na homologação, use dados fictícios. O carrinho e a referência do pedido ficam no navegador. O servidor de teste recebe os dados de entrega para registrar o pedido e usa o Mercado Pago para processar o pagamento de teste. Ao compartilhar o resumo, o WhatsApp abre com os dados do pedido.” Antes de publicar a política de produção, confirmar controlador, canal de contato, bases legais, prazos e procedimentos de descarte, cópias, fornecedores e direitos dos titulares.

Arquivos alterados: `404.html`, `public/not-found.css`, `index.html`, `vite.config.ts`, `server/src/http.ts` e `qa/browser-smoke.mjs`. O 404 usa a paleta, marca e linguagem atuais. Nenhuma dependência nova. A revisão foi conduzida na sessão principal, sem parecer externo ou capturas comparativas. Os testes usaram Edge emulado, Node e dados fictícios. Nada foi publicado.

Referências: [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [Mercado Pago](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/integration-test/test-payment-flow), [ANPD](https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes).
