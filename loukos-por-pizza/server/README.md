# Serviço isolado de homologação — Loukos por Pizza

Node.js 24, TypeScript em strip-only, SQLite em disco persistente e SDK oficial Mercado Pago **3.7.0**. Este serviço não contém caminho de ativação de pagamentos reais. `PAYMENT_MODE` admite somente `off` e `sandbox`; `sandbox` com `NODE_ENV=production` é recusado. GitHub Pages continua sendo apenas apresentação estática, sem backend financeiro.

## Estado e limites

**Desenvolvimento local, não homologação validada no Mercado Pago.** Os testes executados usam um adaptador de gateway fictício injetado exclusivamente no teste; não há simulador de cobrança no servidor executável. Não houve credenciais, chamada financeira ao gateway, cobrança real, teste real de Pix/cartão, ativação de monitoramento ou provisionamento pago. Os preços do catálogo continuam demonstrativos. A taxa de homologação é escolhida explicitamente pelo operador e não declara frete comercial.

Sem credenciais de teste e infraestrutura TLS/webhooks, o fluxo remoto e 3DS permanecem não validados. Uma resposta `live_mode=true`, conta diferente, moeda diferente, valor diferente, método diferente, referência ou ID incompatível bloqueia confirmação e expõe revisão ao cliente, nunca QR/WhatsApp de confirmação.

O SDK usa `testToken:true` (opção documentada nos tipos oficiais, cabeçalho `X-Test-Token`) e o operador precisa atestar que selecionou **Teste** no painel (`TEST_CREDENTIALS_ATTESTATION=I_SELECTED_TEST_IN_MERCADO_PAGO`). O prefixo de um token não prova o ambiente. Isso não substitui conferir as credenciais na origem e testar a infraestrutura: erro do operador continua sendo risco residual, e esta versão não é candidata à produção.

## Executar sem pagamentos

```sh
cd loukos-por-pizza
npm ci
npm run build
cd server
npm ci
npm start
```

O serviço escuta **somente em 127.0.0.1**, porta 5180 por padrão, e serve apenas o `dist` da própria Loukos. Não há fallback para diretórios do portal ou de outras empresas. É preciso compilar o frontend com a configuração isolada indicada na documentação do frontend para habilitar a interface financeira; a compilação normal mantém o fluxo de WhatsApp.

`GET /health` não expõe dados privados. `GET /api/payments/config` fica em modo desligado, sem chave pública, quando pagamentos estão desativados. Sessões possuem cookie aleatório de 256 bits, HttpOnly, SameSite=Strict, oito horas e Secure quando `APP_ORIGIN` é HTTPS. Pedidos e estados persistem no servidor; somente seu dono pode consultá-los. O cliente não precisa criar conta.

## Configurar sandbox

1. O proprietário usa sua própria aplicação e conta comercial, seleciona **Teste** no painel Mercado Pago e obtém Public Key, Access Token, assinatura secreta e ID da conta recebedora. Nenhuma senha bancária deve ser compartilhada pelo chat.
2. Insira valores somente no `.env` ignorado ou no gerenciador de segredos da infraestrutura. Use `.env.example` para os nomes; não versione valores nem logs de erro do SDK.
3. Gere `SESSION_SECRET` aleatório de ao menos 32 caracteres e `DATA_ENCRYPTION_KEY` aleatória de 32 bytes em base64. Guarde as chaves em cofre separado do banco/backup. Mantenha as mesmas chaves ao desligar temporariamente pagamentos; substituí-las sem estratégia invalida sessões ou torna os dados cifrados irrecuperáveis.
4. Configure uma origem HTTPS própria do serviço isolado e proxy TLS confiável apontando para loopback. Não exponha a porta Node diretamente na internet. O proxy deve preservar o Host correto, limitar corpo/conexões e nunca registrar corpos/cookies. Cabeçalhos `Forwarded`/`X-Forwarded-For` não são confiados para autorização/rate limit; com proxy, o limite por IP será conservador e compartilhado, além dos limites por sessão.
5. Configure Webhooks **Payments** no painel oficial para `/api/webhooks/mercadopago`, com a assinatura secreta. A `notification_url` enviada nas cobranças pertence ao mesmo serviço. Notificações sem assinatura, antigas ou incompatíveis são recusadas. Eventos diferentes de `payment` não são aceitos.
6. Teste primeiro com dados fictícios e cartões de teste oficiais. Nunca utilize cartão pessoal ou credencial real. Verifique recebimento/consulta no painel oficial e os casos de teste antes de qualquer avaliação comercial.

O `SANDBOX_DELIVERY_CENTS` não pode vir do navegador; é obrigatório quando sandbox está ligado. `MERCADO_PAGO_COLLECTOR_ID` é conferido no início pelo SDK (`User.get`) e em toda evidência financeira. Métodos são conferidos na lista oficial do gateway: Pix (`bank_transfer`) e apenas `credit_card`. Parcelamento está fixo em uma parcela, sem autorização comercial para mais.

## Contrato HTTP

| Método/rota                                  | Entrada/saída                                                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| GET `/api/session`                           | Estabelece cookie; responde `{csrfToken}`                                                                   |
| GET `/api/payments/config`                   | `{enabled,mode,publicKey?}` sem segredos privados                                                           |
| POST `/api/orders`                           | `{requestId:UUID, items:CartItem[], details:CheckoutDetails}`; snapshot calculado pelo catálogo no servidor |
| GET `/api/orders/:id`                        | Snapshot somente do dono, atualização/reconciliação limitada                                                |
| POST `/api/orders/:id/payments`              | `{method:'pix'                                                                                              | 'card', deviceId?, formData:{token?,payment_method_id,payer:{email,identification?},issuer_id?,installments?:1}}` |
| POST `/api/webhooks/mercadopago?data.id=...` | Notificação autenticada e registrada antes de responder 202                                                 |

POST do cliente exige origem exata e `x-csrf-token`. Erros públicos têm `{error,code}` sem stack, dados pessoais ou mensagens do SDK. Não há CORS amplo ou rota de administração/estorno. Valores `transaction_amount`, descontos, taxas, preços, estado financeiro, PAN e CVV não são aceitos no corpo do cliente. Tokens de cartão precisam ter formato opaco esperado e só transitam em memória, nunca banco ou log. `deviceId` vem do SDK oficial e é necessário para criar cartão; ele não é persistido.

Snapshot: `{id,totalCents,productsCents,deliveryCents,currency,paymentStatus,orderStatus,createdAt,reviewRequired,paymentMethod?,gatewayPaymentId?,pix?,threeDS?,whatsappMessage?}`. O método passa a existir ao reservar a tentativa, mesmo após timeout. A interface deve parar de montar o Brick após essa reserva e consultar o estado. IDs não substituem autorização: cookie do dono é obrigatório.

`pix` contém `{qrCode,qrCodeBase64,expiresAt}` somente quando a API confirmou as evidências e o prazo ainda está válido. `threeDS` contém `{externalResourceURL,creq}` apenas da API, com URL HTTPS sem credenciais e formato/base64 limitado; `gatewayPaymentId` também só sai após consulta verificada. O cartão é criado com `three_d_secure_mode:'optional'`, sem possibilidade de o cliente desligar autenticação/antifraude. O método de pagamento rejeitado nunca é promovido por um callback de navegador.

## Integridade e falhas

O carrinho é validado por esquema estrito, com o mesmo catálogo e política de meio a meio. O servidor congela itens, descrição, preço unitário, quantidade, total e política no momento do pedido. A chave `requestId` é vinculada ao conteúdo e à sessão. Pedidos iguais ainda pendentes são reaproveitados por 30 minutos, mesmo com outro requestId, reduzindo duplicação acidental.

Uma transação SQLite grava uma única tentativa/chave de idempotência antes da chamada de rede. Cliques simultâneos não geram outra chamada. Em timeout, o serviço consulta a referência externa em vez de criar outro pagamento. O token não é persistido para tentar novamente automaticamente. Se a consulta não encontrar pagamento, o estado continua ambíguo: é necessário esperar/reconciliar e, se necessário, revisão humana. Essa escolha prioriza evitar cobrança duplicada em vez de liveness irrestrita.

O resultado de criação não basta: o serviço busca o recurso por ID e valida `live_mode=false`, BRL, valor em centavos, recebedor, referência, ID e tipo. A fila SQLite armazena somente IDs/controle de processamento, com leases, backoff e dead letters após dez falhas. `POST` de webhook falhando no banco não responde falso 202; responde 503. Banco/auditoria indisponíveis não fazem o catch HTTP lançar outra exceção; erros operacionais não incluem dados privados. A reconciliação roda por minuto, em lotes limitados, incluindo pagamentos aprovados dos últimos 90 dias para identificar estornos/chargebacks. Esse período é uma configuração de código a revisar conforme contrato/obrigações comerciais antes de produção.

Estados: pending, processing, approved, rejected, cancelled, expired, refunded, partially_refunded, charged_back, unknown. Estados do pedido são separados. Só `approved` verificado, sem revisão, produz `payment_confirmed`. Não há liberação automática para preparar pizza real neste serviço de testes. Resultado antigo não regride aprovação; aprovação tardia após expiração/cancelamento vai para revisão. Um Pix já aprovado não perde a confirmação porque o QR expirou depois. Estorno parcial/total e chargeback cancelam a liberação. Mudança divergente após estado terminal é sinalizada para revisão, nunca reabre o pedido.

Estornos são feitos pelo proprietário no **painel oficial do gateway**, com sua autenticação/MFA; a aplicação acompanha a API. Não existe endpoint de estorno acessível ao cliente. Mensagem de WhatsApp vem do snapshot imutável e do estado consultado, é marcada como homologação e não constitui prova de pagamento.

## Persistência, privacidade e backup

SQLite exige disco persistente local de uma única instância/processo de serviço, com WAL, transações imediatas, foreign keys, restrições, chaves únicas, sincronização FULL e migração versionada. **Não usar SQLite em filesystem efêmero de Functions/serverless ou em múltiplas réplicas não coordenadas.** Antes de escalar ou produzir, migrar para PostgreSQL gerenciado e retestar autorização, concorrência, locks e recuperação. Não há tabela pública ou API direta ao banco.

Detalhes de cliente, observações/snapshot e conteúdo Pix/3DS são cifrados com AES-256-GCM. Sessões são armazenadas por HMAC do token; cartão/CVV/PAN/token bruto/email/documento do pagador não são persistidos. O domínio do pagamento exige dados mínimos temporários do pagador para o gateway. Logs persistem apenas eventos e correlações, sem corpo do webhook/SDK ou dados de cliente. Criptografia de volume e ACLs/backup externo dependem da infraestrutura real; `chmod` não substitui ACL do Windows.

```sh
npm run backup -- create backups/fixture.sqlite
npm run backup -- verify backups/fixture.sqlite
npm run backup -- restore backups/fixture.sqlite data/restored.sqlite
```

O comando usa `VACUUM INTO` para cópia consistente e verifica integridade, chaves estrangeiras, versão, application_id e estrutura das tabelas. Bancos de outra aplicação, mesmo com user_version=1, são recusados. Configuração e CLI recusam banco/backup dentro de dist ou public, incluindo pais redirecionados por symlink/junction. Restaura para **arquivo novo**, nunca sobrescreve banco. Trocar o serviço para o banco restaurado exige parar instância, testar com a mesma chave, preservar evidências e só então reiniciar. Um teste restaura efetivamente o snapshot e a fila em arquivo novo. Não houve backup agendado externo ou restauração de infraestrutura real. Sugestão operacional para homologação: cópia diária cifrada fora do host, retenção de sete cópias diárias e quatro semanais, RPO 24h/RTO 4h estimados a validar, revisão semanal de restauração em ambiente isolado. Dados fictícios podem ser descartados ao encerrar a homologação; retenção comercial, LGPD e obrigações fiscais requerem avaliação do estabelecimento.

## CSP e fronteiras não validadas

Há no-sniff, anti-framing, referrer sem dados, permissões mínimas e HSTS quando HTTPS. O backend não coleta cartão bruto: usa tokens dos Bricks oficiais. A CSP permite script em SDK Mercado Pago e recurso estático oficial, conexões limitadas a API/telemetria oficial e frames limitados a hosts MP. Não há `unsafe-eval`; somente estilos inline em modo sandbox, porque Bricks injeta estilos. Frontend desligado tem CSP mais restrita.

**CSP de Bricks/3DS não foi validada com credenciais reais de teste.** Um ACS de emissor fora dos hosts permitidos pode ser bloqueado: não se abriu `https:*` para mascarar esse problema. A homologação com desafio 3DS precisa observar/validar hosts oficiais e ajustar somente a lista necessária. A fixture testa o payload oficial `status=pending,status_detail=pending_challenge`; isso não prova autenticação 3DS no gateway. Não se afirma conformidade LGPD/PCI DSS nem segurança absoluta.

## Operação e incidentes

Para desligamento emergencial, defina `PAYMENT_MODE=off` no servidor e reinicie, conservando as chaves e o banco; cardápio e WhatsApp continuam. Revogue/rotacione Access Token e assinatura no painel oficial se houver suspeita de vazamento, preserve logs não sensíveis e banco cifrado, bloqueie a origem comprometida, reconcilie evidências no gateway antes de qualquer mudança manual. Fraude, duplicidade ou divergência exige revisão pelo proprietário e avaliação de comunicação jurídica/privacidade competente, não aprovação automática por mensagem.

Não existe monitoramento externo ativo. Configurar alertas reais para `/health` degradado, `payment_review_required`, `financial_mismatch`, fila `dead`, reconciliação e `audit_unavailable` antes de produção. Acesso operacional via SSH/infraestrutura com MFA e menor privilégio; não reutilizar o login demonstrativo loukos/loukos123. Ainda são necessários observabilidade, backups automatizados, revisão de infraestrutura, conta comercial autorizada, catálogo/preços reais e auditoria profissional independente.

## Verificações executadas

`npm test`: **21 testes locais** aprovados com gateway fictício injetado, cobrindo manipulação de preços/opções, BOLA, CSRF/origem/Host, payload grande, campos brutos, idempotência/concorrrência, timeout, reinício, fila/replay/HMAC, estados antigos, expiração/tardia, refunds/chargeback, 3DS/nulls e backup/restauração. `npm run typecheck`: aprovado. ESLint do frontend para `server/src` com configuração dedicada: aprovado. `npm audit --audit-level=high`: zero vulnerabilidades encontradas na consulta de 10/12/2026. Um smoke executou **src/main.ts real em strip-only**, com `.env.example` de campos vazios, config off e `/health` 200, sem credenciais.

Nenhum teste real do Mercado Pago, varredura ofensiva de terceiros ou cobrança foi feito. Ausência de alertas não é prova de ausência de falhas. A revisão por outro agente não substitui auditoria profissional independente.

## Referências verificadas em 10/12/2026

- [Credenciais atuais](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/additional-content/your-integrations/credentials)
- [Pix e idempotência](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/payment-brick/payment-submission/pix)
- [Cartão e idempotência](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/payment-brick/payment-submission/cards)
- [Assinatura Webhooks](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/additional-content/your-integrations/notifications/webhooks)
- [3DS](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/how-tos/integrate-3ds)
- [Antifraude/Device ID](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/how-tos/improve-payment-approval/recommendations)
- [SDK oficial Node](https://github.com/mercadopago/sdk-nodejs), versão e opções verificadas nos tipos/fonte do pacote instalado.
