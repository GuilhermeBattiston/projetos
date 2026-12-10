# Operação de pagamentos — homologação isolada

Data de consulta: 10/12/2026. Este documento não autoriza produção, contratação de serviços ou cobranças reais. O catálogo continua demonstrativo. A conta recebedora deverá pertencer à Loukos por Pizza; a WEBFORGE não intermedeia valores.

## Arquitetura e implantação permitida nesta entrega

O cardápio React/Vite existente permanece. O serviço em `server/` usa Node 24, o SDK oficial Mercado Pago e um banco SQLite privado em disco persistente. Serve somente o build da Loukos. O portal e os demais projetos não são importados, nem suas senhas/sessões reutilizadas. O cliente recebe apenas a chave pública, resumo autorizado de seu próprio pedido e os dados necessários à interface.

GitHub Pages continua estático: não executa API nem protege dados financeiros com seu gate visual. Por padrão, o build de apresentação não carrega o gateway nem consulta uma API financeira. A configuração `VITE_PAYMENTS_SERVICE=isolated` habilita apenas a interface de homologação no build servido pela origem do backend. O controle efetivo fica no servidor e não depende dessa variável pública.

O SQLite desta implementação exige uma instância Node com disco persistente, acesso exclusivo da aplicação e backups. Não instalar em filesystem efêmero de funções serverless, não compartilhar com o portal e não escalar réplicas escrevendo cópias independentes. Adoção de PostgreSQL/serviços distribuídos exige migração, revisão de concorrência e novos testes; não é uma troca de variável de conexão.

O isolamento exposto exige **hostname dedicado**, além da origem própria. Cookies são separados por hostname, não por porta: usar duas portas no mesmo localhost não cria isolamento de cookie entre serviços locais. Nos testes locais somente dados fictícios são utilizados. Antes de qualquer serviço externo, revisar domínio, proxy TLS, ACLs, disco e segredos com o responsável. No Windows, permissões POSIX de arquivo não comprovam ACLs restritivas; a configuração do sistema operacional precisa ser conferida.

## Preparação local

Dentro de `loukos-por-pizza`:

```sh
npm ci
npm --prefix server ci
npm run lint
npm run typecheck
npm test
npm --prefix server run typecheck
npm --prefix server test
npm run build
node qa/security-check.mjs
```

O serviço nasce com `PAYMENT_MODE=off`. `npm --prefix server start` inicia a origem local indicada no `.env.example` do servidor. Para testar a interface integrada, faça um build com `VITE_PAYMENTS_SERVICE=isolated` e `WEBFORGE_BASE=/`, mantendo o frontend e a API na mesma origem. Consulte os nomes/configurações definitivos em `server/.env.example` e `server/README.md`.

**Não colocar chaves no chat, no Git, em `VITE_*`, no diretório `public`, em comandos de terminal ou no histórico do shell.** Copiar o exemplo para `.env` ignorado pelo Git, preencher em editor local protegido ou usar o painel de variáveis secretas do provedor. Restringir as permissões do arquivo e dos backups à conta operacional da aplicação.

Para gerar localmente os dois segredos novos, sem imprimi-los, execute na pasta privada do servidor uma única vez após revisar o `.env`:

```sh
node -e "const c=require('node:crypto'),f=require('node:fs');f.appendFileSync('.env','\nSESSION_SECRET='+c.randomBytes(32).toString('hex')+'\nDATA_ENCRYPTION_KEY='+c.randomBytes(32).toString('base64')+'\n')"
```

Evitar entradas duplicadas. A chave de criptografia deve permanecer estável entre reinícios, protegida separadamente do banco. Perder a chave impede recuperar os dados cifrados. Trocar uma chave sem migração não é rotação segura.

## Configurar Mercado Pago sem movimentar dinheiro real

1. O proprietário acessa sua conta e cria/seleciona a aplicação oficial. Seleciona o ambiente **Teste** antes de obter as credenciais. A documentação atual informa que credenciais de teste também podem começar por `APP_USR`; o prefixo não é comprovação do ambiente. [Credenciais oficiais](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/additional-content/your-integrations/credentials).
2. Insere Access Token, Public Key, collector ID e segredo de webhook somente nas variáveis do serviço isolado. Confere que são os dados da aplicação e conta corretas. A atestação de ambiente no servidor é uma etapa operacional adicional, não uma validação infalível da chave.
3. Habilita somente `PAYMENT_MODE=sandbox` no ambiente de homologação, com dados fictícios e frete de teste explicitamente configurado. O código não oferece um modo de produção. O SDK utiliza a opção oficial de token de teste; as respostas também precisam indicar `live_mode=false`.
4. Configura o endpoint HTTPS `/api/webhooks/mercadopago` na aplicação. Usa apenas o segredo gerado para esse endpoint. Não criar túnel público, domínio ou serviço pago sem autorização.
5. Testa Pix e cartão com os procedimentos e cartões oficiais, incluindo recusa e análise; nunca usar cartão pessoal nem comprovantes como confirmação. [Fluxo de testes](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/integration-test/test-payment-flow).
6. Confere transação, valor, moeda, recebedor, referência e status no painel oficial. O proprietário deverá testar estorno no painel; a aplicação não expõe uma rota administrativa de estorno ao comprador.

Sem essas credenciais configuradas e sem callback HTTPS autorizado, só é possível validar o fluxo local com gateway injetado nos testes. Isso **não** equivale a Pix/cartão aprovados no sandbox Mercado Pago.

## Controles e rotinas

O backend recalcula produtos/tamanhos/sabores/bordas a partir do catálogo do servidor. O snapshot associado à cobrança não muda quando o catálogo é editado. A chave idempotente é persistida antes da chamada ao gateway. Timeout é uma operação ambígua que exige consulta/reconciliação; não liberar um botão de “tentar de novo” que crie outra cobrança às cegas.

O controle `PAYMENT_MODE=off` desta versão pausa novas cobranças, recepção de webhooks (503) e o worker/reconciliação financeira; não promete processar eventos durante a pausa. O cardápio e WhatsApp continuam disponíveis. Ao retomar, manter as mesmas chaves, conferir retentativas e reconciliar pendências no gateway. A consulta periódica automática cobre os pedidos recentes conforme o limite de 90 dias do serviço; casos mais antigos ou em quarentena precisam de revisão operacional. Não iniciar cobrança nova para resolver uma operação ambígua.

Webhook assinado só é aceito com autenticação e janela temporal; o recebimento é registrado duravelmente e o processamento consulta o gateway. O worker precisa permanecer ativo, respeitar backoff e receber supervisão do processo. Confirmar pagamentos, estornos e chargebacks requer evidência do gateway, nunca uma URL de retorno ou mensagem WhatsApp. [Notificações oficiais](https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks).

Cartão usa componentes oficiais. Token e device ID são transitórios. O fluxo 3DS usa o componente oficial e não pode ser tratado como aprovado antes da confirmação do backend. Os scripts/iframes, a coleta antifraude e a CSP precisam ser validados no navegador contra o sandbox real. [Payment Brick](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/payment-brick/default-rendering), [3DS](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/how-tos/integrate-3ds), [Device ID](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/how-tos/improve-payment-approval/recommendations).

Manutenção: verificar falhas e divergências diariamente quando houver operação; revisar dependências e boletins semanalmente; exercitar restauração e cenários financeiros periodicamente e depois de alterações; controlar acesso de operadores com MFA no gateway e hospedagem. Registrar responsáveis e SLA antes de ativar qualquer ambiente comercial.

Não há monitoramento externo, alertas por e-mail/SMS nem agendamento de backups contratados/configurados nesta entrega. Os eventos locais e testes não substituem esses serviços. Antes da operação, configurar alertas de fila acumulada, reconciliação falhando, pagamentos divergentes, indisponibilidade, aumento de recusas/429 e falha de backup.

## Backup, restauração e incidentes

Usar o mecanismo consistente de backup do serviço; não copiar apenas o arquivo SQLite durante escrita em WAL. Manter cópia cifrada fora do disco principal, a chave separada e permissões mínimas. Testar restauração numa instância isolada sem acesso ao gateway real; verificar integridade, contagens, snapshots e relação entre pedidos, tentativas e eventos antes de promover o banco restaurado. O teste local de recuperação não comprova backup externo automatizado.

Objetivos propostos, ainda não contratados: backup diário com retenção de 30 dias, RPO de 24 h e RTO de 4 h para homologação. Para produção, estimar perda aceitável com o responsável, reduzir RPO conforme o negócio e validar restauração operacional. Registrar cada teste de restore, duração e falhas.

Incidente: desligar criação de pagamentos pelo controle **do servidor**, manter cardápio/WhatsApp, restringir serviço comprometido, preservar banco/eventos e evidências sem tokens/cartões, revogar credenciais no gateway, investigar e corrigir, restaurar em isolamento, reconciliar todas as transações ambíguas e só então reabrir após revisão. Não apagar registros para “corrigir” divergência. Vazamento de dados pessoais deve ser avaliado pelo responsável e assessoria quanto às obrigações aplicáveis; esta entrega não faz essa avaliação jurídica.

## Privacidade e escopo PCI

Dados de entrega e contato são usados apenas para o pedido e cifrados pelo serviço; precisam de política aprovada de retenção/exclusão e acesso operacional restrito. O gateway recebe dados necessários ao pagamento através de seus componentes/APIs. PAN, CVV, PIN e tokens não devem ser registrados em banco, logs, WhatsApp ou armazenamento do navegador. O portal não recebe informações financeiras. O cliente não precisa criar conta para comprar: a consulta é autorizada pela sessão do pedido.

Adoção de SDK, CSP e criptografia não constitui certificação. Validar inventário/autorização dos scripts de checkout, prevenção/detecção de alterações, contratos de operadores, direitos dos titulares e escopo do questionário PCI com profissionais responsáveis antes da operação. [Orientações do PCI SSC sobre páginas de pagamento](https://blog.pcisecuritystandards.org/new-information-supplement-payment-page-security-and-preventing-e-skimming), [materiais de segurança da ANPD](https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes).

## Custos separados

Nenhum recurso externo foi contratado; custo novo efetivamente incorrido nesta entrega: **nenhum**. Valores abaixo são planejamento, não orçamento de fornecedor nem recomendação de liberação:

| Item                        | Referência e situação                                                                                                                                                                           |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hospedagem Node persistente | Reserva estimada de US$ 10–40/mês para piloto pequeno; preço, capacidade, região e uso comercial devem ser cotados antes da contratação                                                         |
| Banco SQLite local          | Sem licença adicional; disco persistente, backup e operação não são gratuitos. Render, por exemplo, documenta discos pagos; não habilitados aqui. [Persistência](https://render.com/docs/disks) |
| Domínio .br                 | Preço público consultado: R$ 40/ano, sujeito às condições vigentes; não registrado. [Registro.br](https://registro.br/dominio)                                                                  |
| Monitoramento e alertas     | Reserva estimada de US$ 0–20/mês, conforme retenção/canais; nenhum provedor ativo                                                                                                               |
| Backup externo              | Reserva estimada de US$ 1–10/mês para volume pequeno; retenção/cifra/tráfego precisam ser cotados                                                                                               |
| Taxas do gateway            | Não confirmadas para a conta da pizzaria. Consultar taxas, prazo de recebimento e parcelas no painel do próprio estabelecimento; não confundir Pix/Point/link com contrato do Checkout          |
| Manutenção                  | Estimar 2–6 horas/mês após observar o piloto, multiplicadas pelo valor/hora contratado; incidentes e mudanças de escopo à parte                                                                 |
| Auditoria profissional      | Cotação independente por escopo; não incluída e não substituída pela revisão de IA                                                                                                              |

Não converter estimativas em dólar para reais sem cotação e impostos atuais. Não considerar plano gratuito adequado à produção sem examinar termos comerciais, persistência, disponibilidade, segurança e capacidade.
