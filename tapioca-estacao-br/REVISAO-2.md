# Estação da Tapioca — revisão 2.0

**Parecer: apresentação.** O React/Vite gera um cardápio estático. O cliente revisa o resumo e decide se envia pelo WhatsApp. Preservados o logotipo original, os 27 itens em cinco categorias, os pedidos agrupados por categoria e o frete de R$ 7,50 em Garanhuns.

| Critério | Situação, evidência e pendência |
|---|---|
| 1. Página 404 | Corrigido. `404.html` incluído no build com retorno ao cardápio. O status automático depende da hospedagem e do fallback na raiz do Pages compartilhado. |
| 2. CTA inicial | Verificado no smoke do Edge. Cardápio acessível na primeira tela. |
| 3. Título | Verificado em `index.html`; 404 tem título próprio. |
| 4. Descrição | Verificada. Inclui Garanhuns, endereço e canais de entrega fornecidos. |
| 5. Open Graph | Título, descrição, imagem e alt existentes. Prévia externa e URL canônica dependem do endereço definitivo. |
| 6. Favicon | Marca encontrada em `public/brand`. |
| 7. Indexação | Metatag noindex permanece. Regras robots são de responsabilidade do host compartilhado. |
| 8. Sitemap | Não aplicável à apresentação noindex. |
| 9. Alternativos e ativos | Testes verificam logotipo original e 27 imagens individuais WebP; leitura assistiva integral não testada. |
| 10. Responsividade | Smoke do Edge em 320, 360, 390, 430, 768, 1024, 1440 e 1920 px. |
| 11. CTA móvel | Navegação e carrinho verificados no smoke. |
| 12. Carregamento | Operação local sem API transacional. Mensagem preparada no próprio navegador. |
| 13. Erros e vazios | Validação de pedido, dados inválidos, estados e persistência cobertos por testes existentes. |
| 14. Confirmação | Checkout informa que abrir WhatsApp não envia nem confirma o pedido. Smoke intercepta a navegação externa. |
| 15. Privacidade | Inventário abaixo. Aprovação da política depende da operação real do estabelecimento. |
| 16. Termos | Pendente confirmar disponibilidade, cancelamento, horários e atendimento. |
| 17. Cookies e armazenamento | Carrinho local. Não foi adicionado banner nem rastreador. |
| 18. Analytics | Não habilitado. |
| 19. Contatos | Identidade e endereço fornecidos. `whatsappConfirmed: false` em `src/config.js`; validar com o responsável antes de operar. |
| 20. Validação | Lint, tipos, build, 20 testes de catálogo/ativos/pedido e smoke do Edge com pedido de R$ 63,00. |

## Segurança, dados e lançamento

| Controle | Evidência e risco residual |
|---|---|
| Dependências de desenvolvimento | Corrigido. npm audit sinalizou Vite 7.3.7 e cross-spawn 7.0.6 como críticos e semver 6.3.1 como moderado. Lockfile atualizado para 7.3.8, 7.1.2 e 6.3.2. Nova auditoria retornou zero avisos. O site publicado é estático; os avisos concerniam às ferramentas de desenvolvimento/build. |
| Dados e terceiros | Carrinho guarda itens e personalizações neste navegador. O resumo pode conter nome, endereço e observações, compartilhados com WhatsApp e o destinatário quando o cliente envia. Confirmar responsável, atendimento, retenção e descarte na operação real. |
| Entrada e saída | Testes cobrem limite de quantidade, normalização, rejeição de dados de carrinho inválidos e mensagem com acentos e preços. Totais são estimativas locais para encaminhamento. |
| Controles sem componente | Backend financeiro, sessão própria, autorização por registro, papéis, webhooks, banco de dados, RLS, SAML, GraphQL, OAuth, JWT, MFA, uploads, XML e IA não se aplicam ao componente estático. Login visual no portal não protege o cardápio público. |
| Perímetro e desempenho | Build com cerca de 71 kB gzip no JS e 5,4 kB no CSS. HTTP/2, CSP no CDN, HSTS, métricas de campo e auditoria de acessibilidade independente não validados nesta rodada. |

Texto de privacidade para revisão do estabelecimento: “O navegador guarda os itens e as personalizações do carrinho. Nome, endereço e observações são usados para montar o resumo. Se você continuar no WhatsApp, o resumo é encaminhado ao aplicativo para você revisar e enviar à Estação da Tapioca.” Antes de publicar a política, confirmar controlador, canal de contato, bases legais, prazos de retenção das conversas e como retirar ou corrigir dados.

Arquivos alterados: `404.html`, `vite.config.js`, `tests/browser-smoke.mjs` e `package-lock.json`. A página de recuperação usa a paleta preta e amarela existente. Nenhum pacote foi acrescentado. Revisão conduzida na sessão principal, com Edge emulado e dados fictícios, sem capturas comparativas ou envio de pedidos. Nada foi publicado.

Referências: [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [ANPD](https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes), [aviso do Vite](https://github.com/advisories/GHSA-p4f5-76q4-ffq7).
