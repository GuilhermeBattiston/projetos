# Revisão independente de código — pagamentos Loukos por Pizza

Data: 10/12/2026. Revisão assistida por IA por agente que não implementou o backend. Não equivale a auditoria profissional independente nem certificação de conformidade. O agente revisor inspecionou o código separadamente durante a implementação. O agente principal consolidou abaixo os retestes finais após a revisão; o ambiente externo e a auditoria profissional permanecem pendentes.

## Escopo inicial

Arquivos inspecionados: `server/src/config.ts`, `validation.ts`, `store.ts`, `gateway.ts`, `service.ts` e `server/migrations/001_initial.sql`. HTTP/entrada e testes finais foram incluídos na consolidação. Retenção, automação externa, CSP real do gateway e infraestrutura não estão validadas para produção. Nenhuma credencial foi lida ou impressa. Nenhuma cobrança ou teste ofensivo externo foi feito.

### Controles observados

- Configuração aceita somente `off` e `sandbox`, desativa o serviço por padrão e recusa sandbox sob `NODE_ENV=production`.
- Catálogo recalculado no servidor pela mesma implementação de domínio; navegador não pode enviar preço/total/status em schemas fechados. O catálogo continua demonstrativo: apropriado somente para homologação, não validação comercial.
- Pedido limitado a 30 linhas, 20 unidades por linha, sabores/tamanho/borda validados, subtotal positivo e até R$ 5.000,00; entrega de homologação separada e limitada.
- Token de cartão e CPF/CNPJ transitórios no schema de pagamento; não constam da estrutura persistida do pedido/tentativa. Dados brutos de cartão não são aceitos pelo schema fechado.
- SQLite privado com FK, unicidade de chave de idempotência/ID do pagamento/requisição por sessão, `BEGIN IMMEDIATE`, WAL e `synchronous=FULL`.
- Snapshot do pedido e código Pix cifrados com AES-256-GCM, IV aleatório de 12 bytes. Chave de dados persistente obrigatória quando sandbox está habilitado.
- Tokens de sessão aleatórios de 32 bytes; banco recebe HMAC, não cookie bruto. Autorização `owned` consulta a sessão proprietária, resposta financeira não devolve o snapshot/PII indiscriminadamente.
- Evidência de gateway exige `live_mode=false`, BRL, conta recebedora/referência/valor/método compatíveis e consulta independente depois de criar. A existência desses checks não demonstra que testes externos do gateway foram executados.
- Assinatura de webhook com HMAC e comparação de tamanho fixo em tempo constante, timestamp, inbox persistida, lease recuperável e retentativas. Algoritmo e semântica do cabeçalho de teste ainda dependem da conferência documental oficial e da homologação real.

## Achados

| ID  | Severidade                                        | Estado inicial                                                            | Local                                                                                       | Impacto                                                                                                                                     |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| R01 | Alto — integridade do estado do pedido            | Corrigido e retestado localmente                                          | `server/src/service.ts`, `apply`, condição `status==='approved'` e cálculo de `orderStatus` | Pix já confirmado revertia para `awaiting_payment` depois que o horário de expiração passava                                                |
| R02 | Médio — disponibilidade/execução                  | Corrigido e retestado localmente                                          | `server/src/validation.ts`, construtor de `ApiError`; scripts `start`/`test` do serviço     | Sintaxe de parâmetro-propriedade impedia importar o serviço com o modo strip-only declarado no Node 24                                      |
| R03 | Alto — disponibilidade de autenticação financeira | Mapeamento corrigido e retestado; renderização real pendente              | `gateway.ts`, `financialStatus`; `service.ts`, persistência/leitura de `three_ds_info`      | Resposta oficial `pending/pending_challenge` era mapeada como pending e perdia o desafio 3DS, pois o serviço só o persistia para processing |
| R04 | Médio — falha no caminho de erro                  | Corrigido e retestado com falhas de banco e auditoria                     | `http.ts`, bloco catch com `store.audit` não protegido                                      | Falha do banco pode provocar segunda exceção na auditoria e escapar do callback HTTP assíncrono                                             |
| R05 | Médio — reconciliação financeira                  | Corrigido/retestado com quarentena; transição real específica não alegada | `service.ts`, bloqueio de mudanças a partir de refunded/charged_back                        | Evidência mais nova com outro estado terminal é descartada, podendo deixar o estado interno divergente sem revisão explícita                |
| R06 | Médio — recuperação do pedido                     | Corrigido e retestado em nova aba e referência expirada                   | `src/OnlinePayment.tsx`, ID somente em sessionStorage                                       | Fechar a aba sem restaurá-la perde a identificação do pedido em acompanhamento, embora a sessão de compra continue válida                   |

### R01 — passagem do relógio invalida confirmação anterior

**Condição:** pagamento Pix aprovado antes da expiração, pedido `payment_confirmed`, `review_required=0`; um polling/reconciliação posterior volta a aplicar o mesmo pagamento depois de `date_of_expiration`.

`apply` aceita `updated_at` igual ao último observado e marca revisão quando uma resposta `approved` tem expiração anterior a `Date.now()`, sem distinguir o pedido anteriormente confirmado. O cálculo seguinte de `orderStatus` retorna `awaiting_payment` para approved com revisão, revertendo uma confirmação válida por mera passagem do tempo.

**Evidência executada:** teste local com SQLite `:memory:`, produtos e pessoa fictícios, sessão interna nova e chamada direta a `apply`. Nenhuma chamada de gateway. A primeira aplicação usou Pix `approved` com expiração no futuro. Depois `Date.now` foi avançado localmente e a mesma evidência reaplicada.

```text
Esperado após reaplicação: approved / payment_confirmed / review=0
Observado antes:           approved / payment_confirmed / review=0
Observado depois:          approved / awaiting_payment / review=1
```

O teste de evidência foi executado com `node --experimental-transform-types --input-type=module` apenas para ultrapassar R02 nesta verificação; isso não recomenda alterar o modo de execução do produto. A reprodução não constitui Pix aprovado em sandbox real.

**Correção recomendada:** preservar confirmação anterior ao reaplicar a mesma evidência; tratar aprovação nova após expiração com base em evidência temporal e/ou transição anterior, sem reclassificar um pedido já confirmado apenas porque o prazo do QR expirou. Manter a revisão conservadora para pagamento efetivamente aprovado depois de expiração/cancelamento.

**Reteste necessário:** aplicar approved antes da expiração; reaplicar com relógio após expiração; conferir invariância. Em cenário distinto, expirar pending e depois receber aprovação tardia; conferir quarentena/revisão e ausência de liberação automática. Também conferir que refund/chargeback continuam sendo processados.

**Reteste executado após correção:** com strip-only, SQLite em memória e gateway injetado, a mesma evidência e uma evidência approved mais nova conservaram `payment_confirmed/review=0` depois da expiração. Em outro pedido, pending expirado seguido de approved permaneceu em revisão e não foi confirmado. Resultado: aprovado para a regressão R01. Isso não substitui homologação do Pix real de teste.

### R02 — sintaxe incompatível com o comando executável

**Evidência executada:** importar `service.ts` com `node --experimental-strip-types --input-type=module`, conforme a estratégia de execução do serviço, falhou antes de acessar banco ou gateway:

```text
SyntaxError [ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX]:
TypeScript parameter property is not supported in strip-only mode
validation.ts: constructor(public status:number, public code:string, ...)
Node.js v24.20.0
```

**Correção recomendada:** declarar os campos da classe explicitamente e atribuí-los no corpo do construtor, mantendo TypeScript apagável por strip-only; ou adotar build executável coerente, sem apenas ocultar a falha no teste.

**Reteste necessário:** importar/rodar o serviço pelo mesmo comando declarado em `package.json` e executar os testes, sem precisar do flag de transformação usado apenas na reprodução de R01.

**Reteste executado após correção:** `ApiError` passou a declarar e atribuir os campos explicitamente. Importação de `service.ts` e testes independentes R01/HTTP executaram com `node --experimental-strip-types --input-type=module`, sem transformação adicional. Resultado: aprovado para R02.

### R03 — desafio 3DS descartado

A [documentação oficial de 3DS com Checkout Bricks](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/how-tos/integrate-3ds) apresenta `status=pending` com `status_detail=pending_challenge` e os campos `three_ds_info` necessários para o Status Screen. A inspeção inicial mostrou que o serviço só persistia esses campos no estado interno processing, enquanto a resposta pending era mapeada para pending. A correção passou a mapear o challenge para processing.

**Reteste local executado:** uma evidência artificial com o formato oficial, incluindo a URL ACS Mastercard do exemplo, agora retorna `paymentStatus=processing`, challenge disponível e pedido ainda `awaiting_payment`. Resultado: o backend conserva e devolve os dados necessários, sem aprovar o pedido. A renderização, CSP, fingerprint e conclusão efetiva do desafio pelo SDK ainda requerem navegador e sandbox oficial; este teste não as valida.

### R04 — auditoria não pode esconder a falha primária

No caminho de erro de `http.ts`, uma exceção não conhecida é seguida por `store.audit(...)` fora de um try de contenção. Se o erro original for indisponibilidade do banco ou disco cheio, a auditoria também pode lançar e escapar do callback async de `createServer`. A análise inicial foi de código. O reteste independente e a suíte final injetaram falha no banco e na própria auditoria: resposta genérica controlada, processo vivo e nenhum falso aceite do webhook. Recomenda-se resposta sanitizada e auditoria best-effort no erro, registrando a limitação de persistência sem expor payloads ou segredos.

### R05 — estados terminais e chargeback

A [tabela oficial de resultados da Payments API](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/response-handling/query-results?scope=prod) distingue devolução e contestação e apresenta detalhes com sentidos financeiros diferentes no chargeback. Não foi localizada nesta revisão uma garantia documental da transição específica refunded para charged_back; não se afirma que tal cenário foi observado no gateway.

O código, contudo, ignora qualquer outro estado depois de refunded/charged_back mesmo quando a evidência tem `date_last_updated` posterior. Recomenda-se uma política explícita que mantenha o pedido cancelado e coloque mudanças inesperadas em revisão, preservando metadados mínimos do estado/detail verificados. A auditoria não deve descartar silenciosamente evidência financeira mais nova nem reabrir a preparação por esse motivo.

### R06 — retorno após fechar a aba

`sessionStorage` conserva o ID durante recarga da mesma aba, mas não é uma garantia de recuperação depois de fechar a aba/navegador sem restaurar a sessão de navegação. O cookie de compra pode continuar válido por oito horas, enquanto a interface perde o ID. O requisito inclui retorno após fechamento, portanto não declarar esse cenário aprovado apenas com teste de reload. Alternativas: persistir somente ID não secreto/TTL, mantendo autorização no cookie HttpOnly, ou consultar por endpoint autorizado o último pedido ativo da sessão. Não persistir token de cartão, CPF, endereço ou segredos no navegador.

## Testes independentes adicionais executados

Com HTTP loopback efêmero, SQLite `:memory:`, dados fictícios e nenhuma chamada externa:

| Cenário                                                        | Esperado                                            | Observado                                                                       |
| -------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Cookie da sessão local                                         | HttpOnly e SameSite=Strict; Secure somente em HTTPS | Aprovado para atributos do HTTP local; HTTPS não executado                      |
| CSP básica e CORS                                              | frame-ancestors none; sem wildcard de CORS          | Aprovado para cabeçalhos retornados; compatibilidade real com Bricks pendente   |
| POST com origem diferente / CSRF incorreto                     | 403                                                 | 403 / 403                                                                       |
| Ordem com total acrescentado pelo cliente                      | 400                                                 | 400                                                                             |
| Pedido válido                                                  | 201 e dados mínimos                                 | 201; nome/endereço não ecoados no resumo                                        |
| Consulta pela sessão proprietária / outra sessão / sem sessão  | 200 / 404 / 401                                     | 200 / 404 / 401                                                                 |
| PAN/CVV em campos brutos do pagamento                          | Rejeitar antes do gateway                           | 400; zero chamadas ao gateway                                                   |
| Corpo de aproximadamente 40 KB                                 | 413                                                 | 413                                                                             |
| Resposta de criação com recebedor divergente ou live_mode true | Quarentena, sem confirmação                         | Ambos `reviewRequired=true`, sem liberação; consulta adicional nem foi iniciada |

Os testes de criação divergente usaram gateway injetado. Uma criação local substituída não comprova que o Mercado Pago foi contactado ou que Pix/cartão funcionam em sandbox oficial.

## Questões operacionais a verificar (sem classificação como vulnerabilidade comprovada)

- Reserva persistida da tentativa antes da chamada ao gateway evita cobrança duplicada. Um crash entre reserva e envio deixa uma operação sem pagamento conhecido; busca com zero resultados é mantida como ambígua. Isso é conservador financeiramente, mas exige procedimento de revisão/recuperação. Não iniciar nova cobrança com nova chave sem evidência de ausência de cobrança anterior.
- Sessão de compra expira em oito horas e é o único vínculo autorizado observado para consulta. Documentar retomada/atendimento de pagamentos pendentes ou Pix pagos depois desse intervalo; não resolver recuperação expondo o pedido apenas por UUID.
- Deduplicação por digest de carrinho pode retornar pedido anterior sem persistir o novo `requestId` como alias. Definir e testar a semântica de idempotência quando esse novo identificador for reutilizado com payload diferente.
- AES-GCM protege confidencialidade/autenticidade do blob, mas não vincula explicitamente o ciphertext ao ID do pedido com AAD. Vinculação por recurso é defesa adicional contra substituição de blobs em um banco comprometido; não substitui controle de acesso ao banco/chave.
- O lease de webhook e `finish` precisam ser avaliados no limite de uma única instância de worker documentada. Se múltiplos processos forem suportados, usar posse/versão de lease para impedir conclusão por worker antigo.
- A chave de interrupção não deve impedir recepção durável/reconciliação quando o objetivo é suspender novas cobranças. Verificar a semântica exata implementada no serviço e descrevê-la sem prometer eventos processados quando a ingestão está desligada.
- Origem/CSRF, BOLA, tamanho de corpo e alguns cabeçalhos foram testados conforme a tabela acima. Secure em HTTPS, integração do SDK/CSP no browser e infraestrutura efetiva continuam pendentes; os testes HTTP locais não aprovam esses cenários por extrapolação.

## Consolidação final local

Não recomendar liberação comercial ou afirmar homologação externa. Os achados foram comunicados cedo ao agente principal para correção. R01 e R02 foram corrigidos e retestados; R03 possui correção de dados/mapeamento testada, com integração visual ainda pendente. Os retestes adicionais e os limites estão consolidados abaixo.

## Retestes finais consolidados pelo agente principal

- R04: suíte backend testa falha simultânea de banco/auditoria, erro sanitizado e webhook sem falso202; passou.
- R05: evidência terminal divergente mais nova põe o pedido em revisão e mantém cancelamento; teste local passou. Não se alegou observar essa transição no Mercado Pago real.
- R06: 12 testes de interface com adaptadores locais passaram, incluindo fechar a aba e abrir outra com a referência, sem tokens/PII no storage; referência expirada e401/404 bloqueiam nova cobrança. Somente ID local não secreto, versão e prazo persistem. O cookieHttpOnly continua responsável pela autorização.
- R07 (Médio, configuração): banco e backup poderiam ficar na árvore pública por erro do operador. Guardas canônicas, incluindo symlink/junction, agora recusam dist/public; teste passou.
- R08 (Médio, recuperação): um SQLite de outra aplicação com user_version1 ou comFKórfã poderia ser aceito como backup. Verificação exige application_id, versão, tabelas/colunas, integridade eFKs; testes de rejeição e restauração real em arquivo novo passaram.
- R09 (Baixo, disponibilidade): campos vazios de.env.example podiam impedir inicialização em off. Defaults foram corrigidos; config e executável real iniciaramoff comhealth200 e sem credenciais.

Backend:21testes passaram. Frontend:8testes de domínio,12cenáriosUI de contrato e regressão original em7larguras passaram; build padrãoOFF não consultaAPI nemcarregaSDK. Um teste adicional ligou Reactreal,HTTP/CSRF/sessões reais,SQLiteprivado,webhookHMAC duplicado efila/worker: uma única criação simulada, um evento persistido, outro usuário negado e confirmação somente após consulta servidor. O gateway e os camposBricks foram substituídos somente no teste. Nenhum desses resultados comprova homologação remota do MercadoPago,3DS/CSP real,PCI DSS ouLGPD.

Não há achado alto local conhecido sem correção nos caminhos exercitados. Isto não é declaração de ausência de vulnerabilidades. Produção permanece bloqueada por catálogo demonstrativo, ausência de homologação oficial, infraestrutura/segredos não avaliados e auditoria profissional pendente.
