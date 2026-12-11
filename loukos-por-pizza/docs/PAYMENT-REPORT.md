# Relatório de implementação — Loukos por Pizza

10/12/2026 · branch local `feat/loukos-secure-payments` · sem merge, push, deploy, contratação ou cobrança real.

## Estado de liberação

**Desenvolvimento incompleto para homologação externa.** A integração local está implementada e testada; o fluxo real no sandbox Mercado Pago não foi executado por ausência de credenciais de teste configuradas e de um endpoint HTTPS autorizado. Não é homologação funcional comprovada no gateway, nem candidato à produção.

O catálogo existente continua demonstrativo. Pagamentos reais não possuem modo de ativação neste código. O site publicado e os outros protótipos não foram alterados. O login de apresentação não autoriza acesso financeiro.

## Arquitetura entregue

React/TypeScript/Vite preservados. Componentes oficiais Mercado Pago carregam sob demanda apenas na interface isolada de teste. Um serviço Node 24 separado serve o build da Loukos e a API na mesma origem. Banco SQLite privado, persistente e separado do portal; snapshots e informações de entrega/Pix cifrados com AES-GCM.

O servidor valida a seleção, recalcula preços em centavos, registra o pedido e uma tentativa idempotente antes da chamada ao SDK. Dados brutos do cartão não são campos aceitos pela API. O navegador não escolhe valor, moeda, recebedor, referência externa, estado financeiro ou proprietário.

O webhook autentica HMAC/timestamp, registra o evento antes do aceite e o worker consulta o gateway para verificar valor, moeda, recebedor, referência, método, ID e ambiente de teste. Estados financeiros e do pedido são separados. Reconciliação, expiração, aprovação tardia, respostas antigas, reembolsos e chargebacks têm tratamento explícito. Não existe rota pública de estorno ou administração; o painel oficial é o caminho operacional previsto.

Sessões usam cookies HttpOnly/SameSite e Secure sob HTTPS, autorização por pedido e CSRF nas escritas. Referência local de retomada contém somente UUID do pedido, versão e prazo; não contém valores, aprovação, dados pessoais, token de cartão ou credenciais. Essa referência não concede autorização: a API exige a sessão proprietária. Um pedido ambíguo ou uma referência expirada não é descartado para liberar outra cobrança automaticamente.

Pix mostra código e imagem devolvidos pelo gateway, total e expiração. Cartão usa Payment Brick; o desafio 3DS usa Status Screen. Aprovação e resumo de WhatsApp dependem do estado verificado pelo servidor. O fluxo original de WhatsApp permanece disponível e não envia mensagens automaticamente.

## Dependências e arquivos

Dependências adicionadas e justificadas:

| Pacote                             | Versão instalada  | Finalidade                                                             |
| ---------------------------------- | ----------------- | ---------------------------------------------------------------------- |
| `@mercadopago/sdk-react`           | 1.2.0             | Bricks oficiais, tokenização e Status Screen; carregamento condicional |
| `mercadopago`                      | 3.7.0             | SDK oficial do servidor, pagamentos, consulta e idempotência           |
| `zod`                              | 4.6.7             | Schemas fechados e validação runtime de entradas/evidências            |
| TypeScript / tipos Node no serviço | conforme lockfile | Verificação estática do serviço isolado                                |

O módulo SQLite é do Node 24; não foi provisionado Supabase, PostgreSQL ou outro serviço. A escolha é apropriada ao laboratório persistente de uma instância. Não colocar o arquivo em filesystem efêmero de função serverless. Produção exige decisão explícita de infraestrutura e revisão de persistência, disponibilidade e backups.

Arquivos criados:

- `server/src/config.ts`, `validation.ts`, `store.ts`, `gateway.ts`, `service.ts`, `http.ts`, `main.ts`, `backup.ts`.
- `server/migrations/001_initial.sql`, `server/tests/payments.test.ts`, configurações/lockfile/README/`.env.example` do serviço.
- `src/OnlinePayment.tsx`, `src/GatewayBrick.tsx`, `.env.example` público sem segredos.
- `qa/payments-ui.mjs`, `qa/payment-service-e2e.mjs`, `qa/security-check.mjs`, `qa/server-eslint.config.mjs`.
- Os documentos de ameaças, revisão, operação e este relatório.
- `.github/workflows/loukos-payments.yml` e `.github/codeql/loukos.yml`.

Arquivos existentes modificados: checkout, estilos e tipos do frontend; pacote/lockfile; `.gitignore`, ESLint e README da Loukos. A comparação de clipboard do teste original passou a normalizar CRLF do Windows para LF, preservando a comparação integral do conteúdo. O domínio do cardápio, a identidade, os produtos e os demais protótipos foram preservados.

## Testes efetivamente executados

| Comando ou verificação                                                               | Resultado observado                                                                                                                                        |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`                                                                       | Aprovado no frontend e arquivos QA                                                                                                                         |
| `npm run typecheck`                                                                  | Aprovado no frontend                                                                                                                                       |
| `npm test`                                                                           | 8 testes de domínio aprovados                                                                                                                              |
| `npm run build`                                                                      | Aprovado; build padrão deixado com pagamentos desligados                                                                                                   |
| `npm --prefix server run typecheck`                                                  | Aprovado                                                                                                                                                   |
| `npm --prefix server test`                                                           | 21 testes aprovados, zero falhas ou skips                                                                                                                  |
| `npx --no-install eslint server/src --config qa/server-eslint.config.mjs`            | Aprovado                                                                                                                                                   |
| `npm run test:payments-ui` no frontend isolado local                                 | 12 cenários de contrato aprovados com respostas HTTP/SDK substituídas apenas no teste                                                                      |
| Mesmo teste em `PAYMENTS_UI_MODE=off`                                                | 1 cenário aprovado: zero API financeira, zero SDK externo e WhatsApp preservado                                                                            |
| `npm run test:e2e` no build estático                                                 | Regressão aprovada em 320, 360, 390, 430, 768, 1024 e 1440 px, com imagens, configurador, carrinho, clipboard e WhatsApp                                   |
| `node --experimental-strip-types qa/payment-service-e2e.mjs`                         | Fluxo completo local aprovado: React real → HTTP/CSRF/sessões reais → SQLite privado → gateway substituído → webhook HMAC duplicado → worker → confirmação |
| `node qa/security-check.mjs`                                                         | Verificação focada de padrões de credenciais e arquivos privados no build aprovada                                                                         |
| `npm audit --audit-level=high` em frontend e servidor                                | Zero vulnerabilidades reportadas na consulta desta execução                                                                                                |
| Inicialização real de `server/src/main.ts` com campos vazios do exemplo e modo `off` | Health 200, sem credenciais e sem chamadas financeiras                                                                                                     |
| Backup/restauração em arquivo novo                                                   | Executados; snapshot e fila recuperados. Banco alheio, FK inválida e destinos públicos rejeitados                                                          |

Nos navegadores locais foi utilizado o Opera GX já instalado via Playwright. Os testes bloqueiam tráfego externo e usam somente dados fictícios. O Pix visual de teste usa uma imagem artificial não pagável; não deve ser apresentado como QR Code bancário emitido pelo Mercado Pago.

No teste completo local, R$ 12,00 de produto e R$ 1,00 de frete **de teste** resultaram em R$ 13,00 recalculados no servidor. Duas submissões simultâneas geraram uma única criação no adaptador; duas notificações idênticas geraram um evento durável. Outra sessão recebeu 404. A confirmação apareceu somente após consulta da evidência pelo worker. Nenhuma operação financeira externa foi feita.

## Matriz de segurança e comportamento

| Cenário local                                                           | Resultado esperado                                | Resultado observado                                                        |
| ----------------------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------- |
| Preço/total/desconto/status acrescentado pelo cliente                   | Rejeição; preço do servidor prevalece             | Rejeitado por schema; total calculado por catálogo                         |
| Quantidade negativa/excessiva, produto/tamanho/borda inválidos          | Não criar cobrança                                | Rejeitados antes do gateway                                                |
| PAN/CVV ou campos arbitrários                                           | Não aceitar nem persistir                         | Rejeitados antes do gateway; token não persistido                          |
| Outra sessão consulta pedido / ausência de sessão                       | 404 / 401                                         | 404 / 401                                                                  |
| Origem diferente / CSRF incorreto                                       | 403                                               | 403                                                                        |
| Corpo excessivo                                                         | 413                                               | 413                                                                        |
| Cliques e chamadas simultâneas                                          | Uma tentativa e chave persistida                  | Uma criação; nenhuma duplicação financeira local                           |
| Timeout após operação ambígua                                           | Consultar antes de outra cobrança                 | Reconciliação pela referência; sem criação nova                            |
| Assinatura ausente/incorreta, timestamp antigo ou ID divergente         | Não aceitar webhook                               | Rejeitados                                                                 |
| Webhook duplicado, reinício e falha transitória                         | Não duplicar; evento durável e recuperável        | Fila/deduplicação/retentativa passaram                                     |
| Valor, moeda, recebedor, referência, método, ID ou ambiente divergentes | Quarentena sem confirmação                        | Conferências passaram                                                      |
| Pix expirado e aprovação tardia                                         | Sem QR vencido; revisão da aprovação tardia       | Passou                                                                     |
| Pix já aprovado e relógio passa da expiração                            | Preservar confirmação anterior                    | Regressão corrigida e passou                                               |
| Cartão recusado, análise e estado desconhecido                          | Não liberar pedido                                | Passou com evidência local substituída                                     |
| `pending_challenge` e dados 3DS                                         | Preservar desafio, sem aprovar                    | Mapeamento e contrato visual passaram; desafio bancário real não executado |
| Reembolso parcial/total, chargeback e eventos antigos                   | Estados distintos; sem regressão indevida         | Passou com evidências locais                                               |
| Falha de banco e auditoria                                              | Erro genérico; não declarar webhook registrado    | Passou, sem falso 202                                                      |
| Retorno em nova aba / referência expirada                               | Recuperar por sessão; não criar cobrança às cegas | Passou; não há PII/token no storage                                        |

Isso não é um teste ofensivo de infraestrutura externa nem comprovação de conformidade. Semgrep, Gitleaks, TruffleHog, ZAP e CodeQL não estavam instalados para execução local. O scanner focado não é apresentado como substituto equivalente. CodeQL com consultas estendidas e verificações reproduzíveis foram configurados no workflow novo, com ações fixadas por SHA e sem job de deploy. **GitHub Actions/CodeQL não foram executados nesta branch local.** O workflow de publicação dos outros projetos permaneceu intacto.

## Auditoria, correções e limites

A modelagem STRIDE identifica ativos, fronteiras, ameaças, mitigação e risco residual em [PAYMENT-THREATS.md](PAYMENT-THREATS.md). Um agente separado revisou o backend e reproduziu falhas. O responsável principal consolidou as correções e os retestes em [PAYMENT-REVIEW.md](PAYMENT-REVIEW.md).

Falhas altas encontradas no código local: confirmação Pix revertida por expiração e perda do desafio 3DS pendente. Ambas tiveram correção de lógica e testes locais. Também foram corrigidas incompatibilidade do comando Node strip-only, falha dupla em auditoria, tratamento de transições terminais divergentes, retomada em nova aba, caminhos públicos para dados, validação insuficiente de backup e campos vazios de configuração. Severidade foi qualitativa e contextual; não foi inventada pontuação CVSS.

Riscos residuais relevantes:

- Catálogo, frete e regras comerciais não aprovados para cobrança real.
- Pix/cartão e cartões oficiais de teste não exercitados no Mercado Pago; ausência de credenciais configuradas.
- CSP, hosts ACS/3DS, Device ID, antifraude, TLS/proxy e infraestrutura real não verificados. Não se abriu `https:*` nem se desativou antifraude para contornar testes.
- Serviço local é monoinstância; SQLite, leases, recursos e rate limits não foram validados para escala distribuída.
- Origem pública deverá usar hostname dedicado; outra porta no mesmo host não isola cookies.
- Operações ambíguas, sessões expiradas, divergências/quarentena e eventos antigos exigem atendimento e revisão no painel oficial, sem gerar cobrança nova por tentativa cega.
- Monitoramento, alertas, retenção comercial e backups externos agendados não estão ativos. Os testes locais de restauração não validam recuperação da infraestrutura externa.
- Não há certificação PCI DSS/LGPD ou auditoria profissional. O uso do SDK não resolve sozinho essas obrigações.

## Próxima etapa segura

O proprietário deverá configurar credenciais **Teste** da aplicação da Loukos em arquivo privado/gerenciador de segredos, sem enviá-las pelo chat, e autorizar uma origem HTTPS de homologação para webhooks. Depois, executar os cenários oficiais de Pix/cartão, 3DS, notificações e estornos e revisar os resultados no painel do estabelecimento. Não usar contas da WEBFORGE para receber pagamentos.

Configuração, variáveis, custos separados, manutenção, resposta a incidentes, recuperação e gates de produção: [PAYMENT-OPERATIONS.md](PAYMENT-OPERATIONS.md) e [server/README.md](../server/README.md).

Skills utilizadas: backend/arquitetura, boas práticas React e Sites no modo de checkout local. O guia Marketplace foi consultado; não foi provisionado serviço externo nem trocado o catálogo por outro provedor, em respeito ao Mercado Pago indicado e à preservação da aplicação. Ferramentas: Git local, documentação oficial via pesquisa, npm/TypeScript/ESLint/audit, Node/SQLite, Playwright e revisão por subagentes. A revisão de IA não substitui auditoria profissional independente.
