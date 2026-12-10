# Loukos por Pizza — modelo de ameaças e operação financeira

Data: 10/12/2026. Escopo: avaliação inicial do código existente e requisitos para um serviço financeiro isolado de homologação. Esta análise é uma revisão de engenharia assistida por IA, não uma auditoria profissional independente, certificação PCI DSS ou parecer de conformidade LGPD.

## Estado observado e bloqueios

A aplicação atual é React/TypeScript/Vite estático. O README e `src/domain.ts` identificam explicitamente sabores, preços, tamanhos e bordas como demonstrativos. `Checkout.tsx` produz uma mensagem de WhatsApp de demonstração, sem criação de cobrança ou confirmação financeira. `domain.ts` valida opções e recalcula os preços para a experiência local, mas isso não estabelece uma fonte financeira confiável no servidor.

O portal atualmente publicado usa GitHub Pages. A própria documentação de `webforge` informa que seu acesso visual não protege arquivos. A alternativa Express/SQLite/Argon2id descrita em `webforge/README.md` não está em execução no Pages. O build em `webforge/scripts/build-pages.js` copia apenas o diretório `dist` de cada protótipo e injeta o gate de apresentação. Esse gate não deve ser reutilizado como autenticação do serviço financeiro.

| ID  | Severidade/contexto                                    | Evidência concreta                                                                                    | Impacto se pagamentos reais fossem ativados                                                         | Tratamento exigido                                                                                                                                                  |
| --- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01 | Alto, bloqueio comercial e financeiro                  | `src/domain.ts`: todos os itens possuem `demo: true`; README confirma catálogo fictício               | Cobrança por valores ou produtos não aprovados pela pizzaria                                        | Somente catálogo de teste em homologação. Produção exige catálogo oficial validado, frete e política de preço confirmados; isso não se resolve com um aviso na tela |
| A02 | Crítico se usado como controle financeiro              | README raiz e `webforge/README.md`: arquivos e gate públicos no Pages                                 | Senha de apresentação contornada; acesso indevido a dados reais e funções financeiras               | Não compartilhar sessões, senhas, base de dados ou chaves com o portal. API dedicada, autorização por pedido e administração separada                               |
| A03 | Alto se o total do navegador fosse aceito pelo gateway | `src/domain.ts`: preços e `cartSubtotal` no bundle; `localStorage` guarda o carrinho                  | Comprador manipula itens, totais ou estado de pagamento                                             | API recebe somente seleção validada; consulta catálogo de sua própria versão e recalcula tudo em centavos. Ignorar preço/total/status recebidos                     |
| A04 | Alto, limite de hospedagem                             | `vite.config.ts` e workflow `deploy-pages.yml`: geração e publicação estática                         | Não há local seguro para credenciais, banco durável, criação de cobrança ou webhook                 | Backend dedicado Node 24, banco privado persistente e origem de checkout isolada. Não tentar executar API no Pages nem publicar `.env`, banco ou backups em `dist`  |
| A05 | Alto, bloqueio de homologação externa                  | Não foram disponibilizados nem consultados segredos de gateway nesta revisão                          | Não é possível afirmar criação/aprovação Pix/cartão em sandbox real apenas com mocks locais         | Registrar separadamente teste local com gateway injetado e sandbox oficial com credenciais de teste inseridas no ambiente, sem fornecer valores no chat             |
| A06 | Informativo, preservação de comportamento              | `Checkout.tsx`: texto de demonstração, dados pessoais somente no formulário e `window.open` explícito | Remover avisos ou anunciar pedido pago antes da validação no servidor produziria confiança indevida | Preservar alternativa WhatsApp. Mensagem com estado financeiro deve usar exclusivamente a resposta autorizada do servidor; texto não comprova pagamento             |

Os itens A01–A05 são bloqueios para ativação comercial; A02–A04 descrevem o risco de estender incorretamente a arquitetura, não evidência de uma integração financeira já vulnerável. Não foram consultados arquivos de credenciais, bancos com dados reais ou serviços externos nesta avaliação. Ausência de uma varredura completa de segredos/histórico deve ser informada no relatório final, não interpretada como resultado limpo.

## Arquitetura e fronteiras de confiança

1. Navegador e armazenamento local: não confiáveis. O carrinho representa intenção de compra, não um registro financeiro.
2. Frontend de apresentação: assets públicos, catálogo ilustrativo e gate demonstrativo. Não recebe segredos financeiros nem acesso aos dados de pagamentos reais.
3. Checkout de homologação: utiliza componentes oficiais do Mercado Pago para Pix/cartão, sem formulário próprio que receba PAN/CVV. Chave pública somente se documentada como pública pelo gateway. O serviço recebe token e metadados estritamente necessários, nunca número de cartão, CVV, PIN ou dados de autenticação brutos.
4. API dedicada: valida schemas estritos, origem permitida, sessão de compra, limite de requisições, catálogo e regras comerciais; calcula o total, registra pedido e cria cobranças idempotentes.
5. Banco privado: pedidos e itens com snapshot de preço, tentativas, eventos, fila de webhooks, reconciliação e auditoria. Sem tabelas financeiras acessíveis pelo navegador.
6. Mercado Pago: origem externa. Uma notificação, retorno de checkout ou `approved` informado pelo navegador não é prova financeira; o backend consulta a API oficial e confere referência externa, valor, moeda, recebedor, método e modo de teste antes de atualizar o pedido.
7. Operador: utiliza o painel oficial do gateway para estornos e investigação. A API pública não oferece estornos administrativos. Manutenção/reconciliação por processo interno, sem depender de senha demonstrativa.

Não é suficiente mudar uma variável no frontend para separar ambientes. Pagamento real permanece desabilitado no servidor. A inicialização deve recusar combinações perigosas de modo/credencial/ambiente. Credencial de teste precisa ser configurada no ambiente de homologação e a resposta do gateway também deve comprovar modo de teste. Não aceitar `live_mode` indicado pelo cliente. A ativação comercial é um trabalho posterior sujeito a autorização e evidências de operação.

### Persistência de homologação

SQLite em Node 24 pode fornecer transações e restrições para uma instância local isolada. O arquivo, seus auxiliares WAL/SHM e backups devem ficar fora de `public`, `dist`, Pages e do Git, em volume persistente privado. Habilitar integridade referencial, migrações versionadas, unicidade das referências e idempotency keys, timeout de escrita e transações curtas. A conclusão financeira e o registro de seus eventos pertencem à mesma transação.

Esse desenho local não presume que um filesystem efêmero serverless seja durável nem permite múltiplas réplicas independentes com cópias do arquivo. Antes de produção, escolher infraestrutura compatível ou migrar para um PostgreSQL privado com locks/transações equivalentes. Se algum banco for exposto por Supabase, RLS deny-by-default deve existir e ser testada com papéis reais; o navegador não recebe service role. Não afirmar que RLS foi configurada para SQLite.

## Ativos e dados

- Valores em centavos, snapshots de itens, referência comercial, identificadores de tentativa e pagamento: integridade e rastreabilidade.
- Access token, segredo de webhook, segredo de sessão e segredos de banco: confidencialidade; somente configuração do servidor.
- Nome e endereço: dados pessoais necessários para a entrega de um pedido; não reproduzir em logs ou respostas de outro comprador.
- Token de cartão: transitório; não persistir em banco, `localStorage`, query string, logs ou eventos de auditoria. Não reaproveitar em outra tentativa financeira.
- Sessões de compra, hashes dos segredos de acesso e direitos de leitura: autenticação e autorização por recurso.
- Inbox de webhook e fila de reconciliação: disponibilidade e durabilidade. Conteúdo recebido deve ser limitado e minimizado.

## Matriz STRIDE

| Categoria              | Ameaça e superfície                                                                                       | Mitigação verificável                                                                                                                                                           | Evidência/teste necessário                                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spoofing               | Browser falsifica pagamento aprovado; webhook sem assinatura; sessão de outro cliente                     | Estado financeiro somente do gateway autenticado; assinatura conforme documentação atual e comparação em tempo constante; autorização de leitura por sessão vinculada ao pedido | `approved` forjado não libera cozinha; assinatura ausente/inválida é rejeitada; sessão A não consulta pedido B; senha do portal não funciona na API           |
| Tampering              | Alteração de total, moeda, frete, adicionais, parcelas, ID de produto ou referencial externo              | Schema fechado, rejeição de campos não aceitos, cotação server-side, centavos inteiros seguros, snapshot imutável, allowlist de métodos/parcelas                                | Produtos inexistentes, quantidade negativa/excessiva, preço falso, desconto e adicionais não cadastrados geram rejeição; usuário não envia estado financeiro  |
| Repudiation            | Cobrança ou atualização duplicada sem rastreio; disputa de estorno                                        | Chaves idempotentes persistidas, correlação pedido/tentativa/pagamento/evento; auditoria append-only minimizada; estorno no painel oficial                                      | Reenvio e chamadas simultâneas não geram segundo pagamento; eventos duplicados não duplicam liberação; decisões podem ser reconstruídas sem PAN/CVV           |
| Information disclosure | IDs enumerados, erro detalhado, credenciais em bundle, logs com token/cartão, banco servido como estático | Autorização por pedido, erros genéricos, respostas mínimas, logs por allowlist, storage privado, secret scan no código/histórico; acesso operacional restrito                   | Resposta 404/negação equivalente para recurso alheio; ausência de campos confidenciais em HTTP/bundle/logs; teste de caminhos de banco/backups não acessíveis |
| Denial of service      | Payload grande, brute force de sessão/status, polling agressivo, fila sem limite ou evento malformado     | Tamanho de corpo e timeout limitados; rate limit distribuído ou explicitamente monoinstância; TTL; polling com backoff; limites por sessão/origem e armazenamento               | Payload excessivo rejeitado antes do parse; 429 previsível; timeout não prende locks; expurgo não remove eventos pendentes silenciosamente                    |
| Elevation of privilege | Senha demo vira administração; mass assignment altera proprietário/status; rotas de estorno expostas      | Nenhum vínculo com demo; campos financeiros não aceitos; separação API/worker/operador; menor privilégio e MFA para administração real                                          | Tentativas de alterar sessão, recebedor, external reference, status ou realizar estorno pela API pública são negadas                                          |

## Webhooks, reconciliação e concorrência

- Validar assinatura, timestamp e identificadores seguindo exatamente a documentação oficial vigente. Não reconstruir algoritmo por memória nem afirmar autenticidade se faltar o segredo ou campos obrigatórios.
- A assinatura autentica a notificação; a situação do pagamento continua sendo obtida da API oficial. O browser não escolhe a URL de consulta ou da notificação. Endpoints do gateway são fixos e HTTPS, impedindo SSRF via parâmetros.
- Persistir o evento autenticado em inbox durável antes do ACK. Processar por worker com tentativas, backoff, lease recuperável e fila de falhas revisável. Não responder sucesso de processamento financeiro quando apenas aceito na fila.
- Deduplicar por identidade/autenticador do evento conforme os campos disponíveis. Assinaturas válidas repetidas não criam novo efeito; janela de timestamp sozinha não resolve replay.
- Conferir todas as associações: conta do recebedor, modo de teste, moeda BRL, total, referência externa e ID da tentativa. Divergência vai para revisão/quarentena; nunca libera preparação.
- Diferenciar estado do pagamento de estado do pedido. `pending`/`in_process` não viram `preparing`. `refunded`, reembolso parcial e chargeback são eventos distintos, não “pendente”. Evento antigo não deve reverter uma aprovação com base apenas no payload de notificação.
- Diante de timeout na criação, manter a mesma operação e idempotency key. Reconciliar por evidência do gateway; não iniciar automaticamente outra cobrança com nova chave.
- Reconciliação periódica interna deve localizar pagamentos aprovados sem pedido atualizado e sincronizar estornos/chargebacks. Uma chave secreta em URL pública de cron não é autenticação suficiente; preferir processo interno autenticado e armazenamento de cursor/retentativas.
- Nenhuma atualização de estado pode transformar um registro financeiro confirmado em histórico fictício. Corrigir por eventos compensatórios e manter snapshot original.

## Plano de testes de segurança e finanças

Registrar resultado esperado e observado, separando **teste local com gateway substituído/injetado** de **sandbox real do Mercado Pago**. Não chamar uma resposta local de aprovação Pix/cartão no sandbox. Sem credenciais de teste e configuração de webhook alcançável, os testes externos permanecem não executados.

Cobrir: Pix pendente/aprovado/expirado e aprovação tardia; cartão aprovado/recusado/em análise; falha/timeout do gateway; cobrança idempotente e corrida; webhook duplicado, replay, assinatura adulterada, ordem invertida e erro temporário de banco; divergência de valor/moeda/recebedor/referência; acesso cruzado a pedidos; entrada com campos adicionais e cartão bruto; SQL/XSS em observações; origem inválida e CSRF no mecanismo de sessão; limites de requisições e payload; reinício com eventos duráveis pendentes; reconciliação e estado refunded/chargeback. Nenhum teste ofensivo contra o gateway ou infraestrutura de terceiros.

Executar SAST, auditoria de dependências e detecção de segredos com ferramentas realmente disponíveis. Relatar ausência/limites de Semgrep, CodeQL, Gitleaks, DAST e inspeção do histórico; revisão manual não equivale ao scanner. Não exibir matches que contenham segredos em logs ou relatório. Uma credencial comprometida exige revogação/rotação e revisão do histórico, não somente exclusão do arquivo.

## Retenção, logs e privacidade

Em homologação, utilizar somente nomes, endereços, contas e cartões de teste. Proposta inicial: expirar sessões em até 24 horas, remover pedidos de teste sem valor de auditoria e dados pessoais em até 30 dias e preservar auditoria técnica minimizada por até 90 dias. Esses intervalos são uma política proposta, não retenção ativa se não houver job configurado nem prazo legal universal. Antes de produção, o responsável deve definir retenção legal/contábil aplicável e meios de atendimento aos titulares com avaliação especializada.

Logs por allowlist: data UTC, correlation ID, tipo de operação, ID interno, resultado categorizado e código sanitizado. Não registrar corpo bruto de requisição, cabeçalho de autorização/cookie, token de cartão, código Pix completo, CPF/documento ou endereço. Exceções do SDK não devem ser serializadas integralmente. Mesmo identificadores técnicos necessitam controle de acesso e retenção.

Compartilhamento: gateway recebe somente dados necessários ao pagamento; WhatsApp somente por escolha explícita recebe o texto da mensagem. Dados de cartão e tokens não entram na mensagem. Documento de privacidade e base legal para produção dependem da empresa e da avaliação jurídica; usar gateway certificado não comprova conformidade da aplicação.

## Backups e restauração

Para a instância local: backup consistente pela API de backup do SQLite ou procedimento documentado com escritores interrompidos; não copiar apenas o arquivo principal de um banco WAL em escrita. Guardar cópia em diretório privado distinto do volume de execução, com ACL mínima e criptografia conforme infraestrutura. Não enviar bancos e backups para GitHub/Pages ou compartilhar pelo chat.

Proposta operacional inicial, ainda não provisionada: backup diário, retenção de 7 diários e 4 semanais, objetivo RPO de 24 horas e RTO de 4 horas. Aprovar esses objetivos com a empresa; não declará-los garantidos. Para produção, a escolha depende do volume, provedor e exigência financeira.

Restauração: desabilitar novas cobranças, preservar o banco afetado; restaurar para ambiente isolado com credenciais de teste; executar `PRAGMA integrity_check` e `foreign_key_check`, verificar contagens/unicidade de pedidos/tentativas/eventos; reprocessar inbox e reconciliar com gateway antes de reabrir pagamentos. Teste de restore deve usar somente dados artificiais e registrar evidências. Um backup existente sem restore testado não é garantia de recuperação.

Rollback: reverter código/migrações somente quando compatíveis com o banco e com estados criados; nunca apagar cobranças no gateway ou truncar eventos para “desfazer” um deploy. Caso a migração não seja reversível, restaurar código compatível e aplicar migração corretiva. O catálogo e WhatsApp devem continuar disponíveis com o serviço financeiro desligado.

## Resposta a incidentes e chave de interrupção

1. Detectar pela reconciliação, erros, divergência de recebedor/valor, abuso ou relato do operador. Definir dono e canal de incidentes antes de produção.
2. Conter desabilitando criação de novas cobranças por configuração segura no servidor; manter leitura autorizada, ingestão de eventos e reconciliação quando possível. Não desligar todo o cardápio/WhatsApp por causa de uma falha financeira.
3. Preservar evidências minimizadas, snapshots privados e trilha de auditoria, com acesso restrito. Não publicar payloads nem dados pessoais em issues.
4. Para vazamento de chave: revogar/rotacionar no provedor e hosting, invalidar sessões afetadas e revisar histórico/artefatos/logs. Alterar apenas `.env` não revoga chave comprometida.
5. Para cobrança duplicada: interromper retentativas novas, consultar evidência real no gateway, identificar idempotency keys e reconciliar. Estorno somente por operador autorizado no painel oficial, com registro e posterior sincronização.
6. Para webhook indisponível: preservar fila e recuperar por reconciliação; não marcar pagamentos como aprovados por comprovante ou retorno do navegador.
7. Corrigir, testar em ambiente isolado, revisar dependências/configuração e obter autorização para reativação. Documentar impacto, causa, correção e reteste.
8. Avaliar comunicação aos responsáveis, clientes e autoridades conforme obrigações aplicáveis com apoio profissional. Não prometer prazos legais ou conclusão de conformidade nesta implementação.

## Riscos residuais e condição de liberação

- Não há catálogo comercial confirmado nem homologação financeira real comprovada nesta avaliação inicial.
- A aplicação continua sujeita a indisponibilidade do provedor, fraude, scripts de terceiros, comprometimento de hosting/dependências e erro operacional. Não existe segurança absoluta.
- SQLite monoinstância local e rate limit em memória não demonstram escala, durabilidade ou proteção distribuída de produção.
- HTTPS, CSP compatível com o SDK oficial, isolamento de origem, gestão de segredos, backup automatizado, monitoramento e alertas precisam ser verificados na infraestrutura efetiva; documentos e exemplos não significam controles ativos.
- Revisão de outra IA é uma camada adicional de qualidade, não auditoria externa profissional, avaliação PCI DSS ou validação LGPD.
- Bloquear produção até existir catálogo aprovado, conta comercial e recebedor corretos, sandbox externo executado, vulnerabilidades altas/críticas resolvidas, revisão operacional, auditoria profissional e autorização expressa. Não fazer merge, deploy ou cobrança real por inferência da aprovação para implementar.

Após o código financeiro ser produzido, realizar uma segunda revisão exclusivamente de segurança, com evidência por arquivo/linha, severidade, correção e reteste. Este documento não antecipa resultados dessa revisão.
