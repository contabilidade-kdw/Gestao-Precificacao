# Atrativa — Gestão e precificação

Aplicação de controle de estoque, composição e rateio de custos, simulação de orçamentos, vendas, despesas, histórico, chat e permissões por perfil. A autenticação usa Firebase Authentication; os dados, Storage e políticas RLS usam Supabase. O modo demonstração continua disponível sem conexão externa.

Baixe o [guia de configuração do Supabase e WhatsApp Cloud API](./guia-conexao-supabase-whatsapp.pdf).

## Executar localmente

Para usar o sistema conectado ao Supabase, configure o arquivo `.env` conforme a seção **Conectar um projeto Supabase** e rode:

```sh
npm install
npm run dev
```

Para testar pelo Live Server, gere a versão desejada e abra `dist/index.html` com **Open with Live Server**:

```sh
npm run build:demo # modo demonstração, sem Supabase
# ou, após configurar o .env:
npm run build:live # versão conectada ao Supabase
```

O Live Server já está configurado para servir a pasta `dist`. Após alterar o código, gere a compilação novamente e recarregue a página. Para desenvolvimento com atualização automática, use `npm run dev`.

### Modo demonstração (opcional)

Use `npm run build:demo` somente para testar sem conexão com o Supabase. A demonstração entra como administrador, carrega registros de exemplo e guarda as alterações no `localStorage` do navegador. Use **Restaurar dados de exemplo** para recomeçar. Os acessos locais são `admin@prisma.local` e `darlan@prisma.local`; qualquer senha com pelo menos seis caracteres é aceita. A demonstração não envia WhatsApp e seus dados não são transferidos para o sistema conectado.

## Conectar Firebase Authentication e Supabase

### 1. Criar e configurar o projeto

1. Crie um projeto no [Firebase Console](https://console.firebase.google.com/), adicione um app Web e habilite **Authentication → Sign-in method → Email/Password**. Cadastre os domínios de desenvolvimento e produção em **Authentication → Settings → Authorized domains**.
2. Crie ou use um projeto no [Supabase](https://supabase.com/dashboard). Em **Authentication → Sign In / Providers → Third-Party Auth**, configure a integração Firebase com o Project ID do Firebase. O Supabase valida o JWT do Firebase para aplicar RLS; credenciais e sessões de usuário são gerenciadas pelo Firebase.
3. Copie a configuração do app Web Firebase e a **Project URL** e chave pública **anon / publishable** do Supabase. Na raiz do projeto, copie `.env.example` para `.env` e preencha:

   ```dotenv
   VITE_SUPABASE_URL=https://seu-projeto.supabase.co
   VITE_SUPABASE_ANON_KEY=sua-chave-publica
   VITE_FIREBASE_API_KEY=
   VITE_FIREBASE_AUTH_DOMAIN=
   VITE_FIREBASE_PROJECT_ID=
   VITE_FIREBASE_STORAGE_BUCKET=
   VITE_FIREBASE_MESSAGING_SENDER_ID=
   VITE_FIREBASE_APP_ID=
   ```

4. Reinicie o servidor ou gere novamente a compilação depois de editar `.env`. Se `VITE_DEMO_MODE=true` estiver definido, remova-o ou defina-o como `false` para usar os serviços conectados.

As variáveis `VITE_*` são públicas e ficam incluídas no frontend compilado; isso inclui a configuração pública do Firebase e a chave Supabase anon. **Nunca** use a chave `service_role`, credenciais de conta de serviço Firebase ou segredos do WhatsApp em `VITE_*`, no navegador ou no repositório.

### Publicar na Hostinger

O workflow `.github/workflows/deploy.yml` é acionado por push na branch `main`, executa `npm ci` e `npm run build` com Node.js 20 e publica o conteúdo de `dist` na branch `deploy`. Configure em **GitHub → Settings → Secrets and variables → Actions** os secrets Firebase e Supabase listados no próprio workflow. Os valores `VITE_*` são incluídos no JavaScript compilado; use somente a chave Supabase `anon`/`publishable`, nunca a chave `service_role`.

Para hospedar na raiz do domínio, configure `base: '/'` em `vite.config.js` e envie o conteúdo da branch `deploy` para a pasta `public_html` da Hostinger. O arquivo `public/.htaccess` é copiado para `dist` e direciona rotas SPA para `index.html`. Adicione o domínio final à lista de domínios autorizados do Firebase.

Os registros da demonstração ficam no `localStorage` do navegador e **não são transferidos automaticamente** para o Supabase. Depois da publicação oficial, os novos cadastros e alterações serão gravados no Supabase, respeitando o perfil, as permissões e as políticas RLS.

### 2. Aplicar o banco e as políticas

Instale a [Supabase CLI](https://supabase.com/docs/guides/cli) (no Windows, pode usar `scoop install supabase`), autentique e associe a pasta ao projeto:

```sh
supabase login
supabase link --project-ref SEU_PROJECT_REF
supabase db push
```

`supabase db push` aplica as migrações pendentes em `supabase/migrations/`. As migrações criam:

- perfis de usuário com cadastro pendente por padrão; os IDs são Firebase UIDs em colunas `text`;
- registros de produtos, despesas, orçamentos, vendas, estoque, DRE, auditoria e chat em Postgres;
- políticas Row Level Security (RLS) baseadas nos perfis e telas autorizadas;
- catálogo de módulos e solicitações de acesso em `usuario_modulos` e `solicitacoes_modulos`, com consulta do próprio usuário e escrita de permissões restrita a administradores;
- RPCs transacionais para movimentação/importação de estoque e efetivação de orçamento;
- bucket privado `dre-reports`, com políticas de acesso e limite de 10 MB;
- publicação Realtime para os dados usados pela interface.

Depois de conectar as credenciais, rode `npm run dev` para testar o login, ou `npm run build:live` para gerar a versão conectada para o Live Server. Para publicação no GitHub Pages, use `npm run build`.

### 3. Liberar o primeiro administrador

Após o primeiro cadastro, localize o Firebase UID da conta em Firebase Console → Authentication → Users. Como ainda não há administrador para aprová-lo, faça o bootstrap inicial no **SQL Editor** do Supabase, substituindo `FIREBASE_UID`:

```sql
update public.profiles p
set role = 'admin',
    active = true,
    permissions = array['painel', 'produtos', 'estoque', 'orcamentos', 'vendas',
      'despesas', 'historico', 'chat', 'perfis']
where p.id = 'FIREBASE_UID';
```

Depois, saia e entre novamente no app. O administrador pode ativar usuários e atribuir telas em **Perfis e acessos**. Faça o bootstrap somente para a conta administrativa correta.

IDs UUID antigos de perfis são convertidos para texto pela migração, mas não correspondem automaticamente aos Firebase UIDs. Antes de liberar o acesso de usuários existentes, associe cada perfil ao UID correspondente (ou migre seus privilégios) no banco.

## Importar estoque e DRE

Na tela **Controle de estoque**, use **Adicionar manualmente** para cadastrar um produto e, opcionalmente, seu saldo inicial; **Movimentar estoque** continua disponível para entradas e saídas posteriores. O lápis na tabela de movimentações abre os detalhes de produtos manuais e importados, e permite salvar alterações. A exclusão de um produto importado também remove suas movimentações do relatório, sem alterar o saldo operacional.

Use **Importar movimentação Êxitho (XLS)** para revisar e importar relatórios `.xls` ou `.xlsx` do ERP. Produtos são identificados pelo código e movimentações repetidas são deduplicadas. A gravação é feita em lotes, e as movimentações importadas aparecem junto às manuais com filtros por tipo, movimento, código, produto, origem/finalidade, data e valor. Os dados do relatório permanecem separados do saldo operacional dos produtos.

Na tela **Despesas e DRE**, anexe relatórios `.csv` ou `.pdf` com até 10 MB. O CSV aceita UTF-8 ou Windows-1252; o PDF precisa ter texto selecionável. Os meses e contas detalhadas são lidos para revisão, com sugestões de classificação direta/indireta e seleção do rateio.

Cadastre despesas indiretas manualmente ou importe-as do DRE. Configure as horas produtivas mensais, o faturamento médio e o método padrão de rateio por hora ou por percentual sobre a venda; os indicadores são atualizados automaticamente. Apenas o DRE selecionado entra no rateio. As contas diretas ficam disponíveis para conferência e não são somadas automaticamente aos custos unitários. O arquivo original é guardado no bucket privado `dre-reports`.

A migração `20261211120000_indirect_expense_allocation.sql` cria `despesas_indiretas` e `parametros_rateio`, protegidas por RLS e associadas ao UID do Firebase em `user_id`; aplique-a no Supabase antes de usar esses recursos em produção. Despesas legadas em `app_records` sem UID não são atribuídas nem copiadas automaticamente: recadastre-as na nova lista usando a conta correta.

A migração `20261211145000_usuario_modulos.sql` cria as permissões e solicitações do hub KWD TECH. Ela concede inicialmente o módulo `precificacao` a perfis ativos existentes que já possuam permissões de tela ou papel de administrador. Novos módulos devem ser ativados em `usuario_modulos` por um administrador; pedidos enviados no portal ficam registrados em `solicitacoes_modulos`.

## Chat interno

O chat interno grava as mensagens e as conversas no Postgres do Supabase usando a função SQL `send_chat_message`, com validação dos perfis autorizados. Ele não depende de Edge Functions, credenciais da Meta ou configuração do WhatsApp. A migração `20261126090000_internal_chat.sql` precisa estar aplicada para enviar mensagens no ambiente Supabase.

## Configurar WhatsApp Cloud API (opcional)

Esta integração é opcional e não é necessária para o chat interno. Configure-a apenas se quiser enviar ou receber mensagens pelo WhatsApp.

O app usa duas Supabase Edge Functions:

- `send-chat-message`: exige JWT válido, valida perfil e consentimento, registra a mensagem no chat e tenta o envio pela Meta;
- `whatsapp-webhook`: valida o token de verificação e a assinatura HMAC da Meta, atualiza os status e registra as respostas recebidas.

### 1. Guardar os segredos

No Supabase Dashboard, abra **Edge Functions → Secrets** e configure estes nomes:

- `FIREBASE_PROJECT_ID`: Project ID usado para validar os Firebase ID tokens na Edge Function;
- `META_WHATSAPP_TOKEN`: token de acesso da Cloud API;
- `META_PHONE_NUMBER_ID`: ID do número remetente (não é o ID da conta WhatsApp Business);
- `META_APP_SECRET`: App Secret da aplicação Meta;
- `META_VERIFY_TOKEN`: valor aleatório criado por você e repetido na configuração do webhook.

Alternativamente, mantenha os valores em `supabase/.env.local` (arquivo ignorado pelo Git) e envie-os sem colocá-los no histórico do terminal:

```sh
supabase secrets set --env-file supabase/.env.local
```

As variáveis `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` são disponibilizadas pelo ambiente das Edge Functions. Não as copie para o frontend.

### 2. Publicar as funções

```sh
supabase functions deploy send-chat-message
supabase functions deploy whatsapp-webhook --no-verify-jwt
```

A função de webhook não usa JWT porque a Meta assina as requisições com `META_APP_SECRET`. A função de envio valida o Firebase ID token e confere no banco se o perfil está ativo e autorizado ao chat.

### 3. Registrar e validar o webhook na Meta

No painel do app Meta/WhatsApp, configure como callback:

```text
https://SEU_PROJECT_REF.supabase.co/functions/v1/whatsapp-webhook
```

Informe o mesmo `META_VERIFY_TOKEN` e assine o evento/campo `messages`. Depois:

1. Publique as duas funções e confirme que os quatro segredos foram salvos.
2. Ative o acesso ao chat para os usuários em **Perfis e acessos**.
3. Cada destinatário deve informar telefone válido com DDI e marcar explicitamente o consentimento para receber mensagens pelo WhatsApp.
4. Envie uma mensagem pelo chat e responda pelo WhatsApp; confira os status no chat e a entrada no histórico.

A integração envia texto. A Meta pode exigir um modelo aprovado fora da janela de atendimento de 24 horas; esta versão ainda não envia modelos. Erros de entrega permanecem visíveis no status da mensagem. A resposta recebida é associada à conversa ativa mais recente do contato identificado pelo telefone.

Consulte os logs das Edge Functions em **Supabase Dashboard → Edge Functions → Logs**.

## Migração de dados existentes

O app anterior estava em modo de demonstração e não havia um projeto Firebase configurado neste workspace. A mudança cria um banco Supabase novo; não converte automaticamente dados de uma instalação Firebase já existente. Se houver dados reais no Firebase, exporte-os e planeje uma migração separada antes de desativar o projeto anterior.

## Regras de negócio mantidas

- O custo direto soma compra/matéria-prima, mão de obra, embalagem e outros custos diretos.
- Despesas indiretas mensais habilitadas são rateadas proporcionalmente ao custo direto multiplicado pelo volume mensal.
- O preço sugerido é o custo completo multiplicado por `1 + margem / 100`.
- Um orçamento precisa ser aprovado antes da venda; orçamentos vencidos não podem ser aprovados nem registrados. Registrar a venda verifica e baixa o estoque numa transação no Postgres.
- A tela e o PDF de orçamentos exibem quem criou e aprovou cada registro; a tela apresenta os responsáveis na última coluna. A migração `20261126140000_quote_approval_name.sql` grava o nome do aprovador e atualiza os registros aprovados existentes.
- Orçamentos pendentes podem ser recusados; os recusados podem gerar uma nova versão pendente, preservando o registro anterior, ou ser excluídos. Somente orçamentos recusados podem ser excluídos.
- Orçamentos aprovados ou com venda registrada podem receber cancelamento excepcional com justificativa obrigatória. Se a NF já estiver validada, o faturamento alerta que ela deve ser cancelada; caso contrário, impede sua validação e informa o cancelamento. A migração `20261128115000_exceptional_quote_cancellation.sql` aplica essa regra também no banco.
- O desconto do orçamento reduz o preço unitário e o total; a venda registra o valor líquido e conserva o percentual/valor do desconto.
- O preço sugerido é calculado por custo completo + margem, pode ser editado antes de salvar e fica registrado no orçamento. Pix é sempre à vista; Cartão e Boleto aceitam de 1 a 12 parcelas.
- Após a aprovação, o orçamento pode ser exportado como PDF; orçamentos já convertidos em venda também mantêm essa opção.
- A validade é calculada a partir da data de cadastro, com opções de 7, 15, 30 ou 60 dias. Preparar e-mail abre uma mensagem preenchida no aplicativo de e-mail do usuário; o envio depende da confirmação nesse aplicativo.
- O resumo do orçamento pode ser enviado a um membro autorizado pelo chat interno, onde fica gravado junto à conversa.
- O chat sinaliza mensagens não lidas no menu e na conversa. A presença online é sincronizada pelo Supabase Realtime; o modo demonstração não simula presença entre usuários.
- Venda abaixo do custo exige justificativa com pelo menos 10 caracteres, consultável no painel de gestão.
- O administrador acessa todas as telas; os demais perfis acessam apenas as telas autorizadas.
