# Zenifra CLI

CLI oficial da Zenifra para autenticar, selecionar organizacao, listar projetos e disparar deployments.

## Uso local

Instale pelo npm:

```bash
npm install -g @zenifra/cli
zenifra --help
```

Para desenvolvimento local:

```bash
npm link
zenifra --help
zenifra help project logs
```

Ou sem link:

```bash
node bin/zenifra.mjs --help
```

Cada comando tem ajuda especifica com exemplos de uso e retorno:

```bash
zenifra project logs --help
zenifra help project env add
```

## Comandos

```bash
zenifra auth login
zenifra auth login --profile staging --code 123456
zenifra auth login --oauth --no-browser --profile vm --org <org-id>
zenifra auth api-key --key znf_sua_chave
zenifra auth api-key --profile prod --key znf_sua_chave
zenifra auth logout
zenifra auth logout --revoke
zenifra profile list
zenifra profile show
zenifra profile add --name staging --description Homologacao --api-base https://api.example.test/v1 --mode api-key --key znf_sua_chave
zenifra profile use staging
zenifra profile edit staging --description "Homologacao interna"
zenifra profile remove staging
zenifra whoami
zenifra orgs
zenifra org set
zenifra plans
zenifra plans --type http
zenifra plans --type database
zenifra plans --type analytics
zenifra plans --type cache
zenifra plans --type queue
zenifra plans --type storage --json
zenifra git providers
zenifra git runtimes
zenifra git connections
zenifra git repositories resolve --connection <connection-id> --path equipe/aplicacao
zenifra git branches --connection <connection-id> --repository <repository-id>
zenifra plans --type jobs
zenifra create project
zenifra create project --name <name> --plan free --payment-mode hourly --config @examples/http-project.json
zenifra create project --name <name> --plan basic --payment-mode hourly --config @examples/http-github-project.json
zenifra create project --name <name> --plan basic --payment-mode hourly --config @examples/http-git-project.json
zenifra create project --name <name> --plan premium --payment-mode hourly --config @examples/http-autoscaling-project.json
zenifra create project --name <name> --plan db-basic --payment-mode monthly --config @examples/postgresql-project.json
zenifra create project --name <name> --plan db-basic --payment-mode monthly --config @examples/mariadb-project.json
zenifra create project --name <name> --plan analytics-starter --payment-mode hourly --config @examples/clickhouse-project.json
zenifra create project --name <name> --plan db-starter --payment-mode hourly --config @examples/key-value-project.json
zenifra create project --name <name> --plan cache-free --payment-mode hourly --config @examples/cache-project.json
zenifra create project --name <name> --plan queue-free --payment-mode hourly --config @examples/queue-project.json
zenifra create project --name nightly-report --plan job-basic --payment-mode per_minute --config @examples/job-project.json
zenifra projects --type http --page 1 --limit 15
zenifra projects --type key-value --page 1 --limit 15
zenifra project info --project <project-id>
zenifra project stop --project <project-id>
zenifra project resume --project <project-id>
zenifra project delete --project <project-id> --yes
zenifra database status --project <project-id>
zenifra database connection --project <project-id>
zenifra database credentials rotate --project <project-id>
zenifra database credentials rotate --project <project-id> --wait
zenifra database credentials status --project <project-id> --operation <operation-id>
zenifra storage status
zenifra storage create
zenifra storage buckets
zenifra storage buckets create --bucket fotos
zenifra storage files --bucket fotos --prefix 2026/
zenifra storage files upload --bucket fotos --file ./logo.png
zenifra storage files download --bucket fotos --key logo.png
zenifra storage files share --bucket fotos --key logo.png
zenifra storage keys create --name deploy --buckets fotos --access read_write
zenifra storage usage
zenifra vm plans
zenifra vm images
zenifra vm create --name minha-vm --plan 2vcpu-4gib --image ubuntu-24.04 --ssh-key-file ~/.ssh/id_ed25519.pub
zenifra project url --project <project-id>
zenifra project logs --project <project-id> --instance <instance-id>
zenifra project runs --project <project-id> --page 1 --limit 20
zenifra project runs cancel --project <project-id> --run <run-id>
zenifra project runs logs --project <project-id> --run <run-id>
zenifra project metrics --project <project-id> --instance <instance-id>
zenifra project metrics capabilities --project <project-id>
zenifra project network --project <project-id> --view summary
zenifra project image set --project <project-id> --image ghcr.io/zenifra/app:tag
zenifra project github --project <project-id>
zenifra project github deploy-settings set --project <project-id> --mode branch
zenifra project source --project <project-id>
zenifra project source branches --project <project-id>
zenifra project source deploy-settings set --project <project-id> --mode branch
zenifra project github deploy-settings set --project <project-id> --mode tag --tag-pattern "v*"
zenifra project github deploy-settings set --project <project-id> --mode release --tag-pattern "v*" --include-prereleases true
zenifra project envs --project <project-id>
zenifra project env add --project <project-id> --name NODE_ENV --value production
zenifra project env update --project <project-id> --name NODE_ENV --value staging
zenifra project env remove --project <project-id> --name NODE_ENV
zenifra project autoscaling --project <project-id>
zenifra project autoscaling set --project <project-id> --min 2 --max 8 --cpu 70 --memory 80
zenifra project autoscaling disable --project <project-id>
zenifra project autoscaling events --project <project-id> --direction scale_up --page 1 --limit 10
zenifra project billing usage --project <project-id> --from 2026-06-01T00:00:00Z --limit 20
zenifra project instances --project <project-id>
zenifra project instances set --project <project-id> --count 3
zenifra builds --project <project-id>
zenifra builds logs --project <project-id> --build <build-id>
zenifra builds logs --project <project-id> --build <build-id> --follow
zenifra deployments --project <project-id>
zenifra deploy --project <project-id> --branch main
zenifra deploy watch --project <project-id> --build <build-id>
```

## Armazem (armazenamento de objetos)

O Armazem e o armazenamento de objetos da Zenifra (endpoint `https://armazem.zenifra.com`, regiao `br-sp1`). Cada organizacao tem um Armazem, com buckets, arquivos e chaves de acesso. O grupo `zenifra storage` tem o alias `zenifra armazem`.

O Armazem esta disponivel para todas as organizacoes cobradas em reais (BRL). Limites padrao por organizacao: 10 buckets, 50 GB guardados e arquivos de ate 20 GB; precisa de mais, fale com o suporte. A transferencia para a internet e gratis ate 20/12/2026 e custa R$ 0,80 por GB a partir de 21/12/2026.

```bash
zenifra storage status
zenifra storage create
zenifra storage buckets
zenifra storage buckets create --bucket fotos
zenifra storage buckets delete --bucket fotos --yes
zenifra storage files --bucket fotos --prefix 2026/
zenifra storage files --bucket fotos --prefix 2026/ --continuation-token <token>
zenifra storage files upload --bucket fotos --file ./logo.png --key 2026/
zenifra storage files download --bucket fotos --key 2026/logo.png --output ./logo.png
zenifra storage files info --bucket fotos --key 2026/logo.png
zenifra storage files share --bucket fotos --key 2026/logo.png
zenifra storage files delete --bucket fotos --key 2026/logo.png --yes
zenifra storage files upload --bucket site --file ./banner.jpg --public
zenifra storage files public --bucket site --key banner.jpg --yes
zenifra storage files private --bucket site --key banner.jpg
zenifra storage keys
zenifra storage keys create --name deploy --buckets fotos --access read_write --allowed-ips 203.0.113.7
zenifra storage keys revoke --access-key <access-key-id> --yes
zenifra storage usage
zenifra storage usage --month 2026-09
```

- Envio e download vao direto para o Armazem por links assinados, em streaming, sem passar pela API e sem carregar o arquivo inteiro na memoria. Cada arquivo pode ter ate 20 GiB.
- `files` lista um nivel de pasta por vez; use `--prefix pasta/` para entrar em uma pasta e o `--continuation-token` mostrado para a proxima pagina.
- `files share` gera um link de download valido por 7 dias. Qualquer pessoa com o link consegue baixar o arquivo.
- Tudo no Armazem e privado por padrao: buckets sao sempre privados e todo arquivo enviado nasce privado. `files upload --public` e `files public --yes` tornam um arquivo publico, com endereco fixo `https://<bucket>.armazem.zenifra.com/<arquivo>`; `files private` volta o arquivo para privado. A lista de arquivos do bucket nunca e publica, e enviar de novo um arquivo com o mesmo nome deixa o arquivo privado.
- `buckets delete` remove somente bucket vazio. Um bucket com arquivos so pode ser removido pelo console, com codigo de verificacao.
- `keys create` mostra o segredo da chave uma unica vez. O CLI nao grava o segredo em arquivo nem em log: guarde-o em um cofre de segredos. `--access` aceita `read`, `read_write` ou `full`; sem `--buckets`, a chave vale para todos os buckets.
- `usage` mostra o consumo do mes atual ou de um dos 12 meses anteriores, em reais; no `--json`, os valores vem em centavos.

## Maquinas virtuais

O CLI cria, lista, mostra, liga, desliga e apaga as VMs da organizacao. Se a criacao direta ainda nao estiver liberada para a sua organizacao, a VM nasce junto com o agente de IA: no console, ao criar o agente, marque "Criar VM para utilizacao com Docker".

```bash
zenifra vm plans
zenifra vm images
zenifra vm create --name minha-vm --plan 2vcpu-4gib --image ubuntu-24.04 --ssh-key-file ~/.ssh/id_ed25519.pub
zenifra vm create --name desktop --plan 2vcpu-4gib --image ubuntu-24.04-desktop --ssh-key-file ~/.ssh/id_ed25519.pub --storage ephemeral --disk 20
zenifra vm list
zenifra vm status --project <project-id>
zenifra vm stop --project <project-id>
zenifra vm start --project <project-id>
zenifra vm restart --project <project-id>
zenifra vm delete --project <project-id> --yes
```

- A VM tem acesso so interno: o agente e os apps da organizacao chegam nela pelas Conexoes, no endereco interno `<nome-da-vm>.<id-da-org>.zenifra.local`. `vm status` mostra esse endereco (`-` ate a primeira Conexao), o disco e o trafego do mes.
- Apagar, parar ou retomar o agente faz o mesmo com a VM dele.
- `vm plans` mostra os precos por hora, mes e ano (no anual voce paga 11 meses e leva 12). Nenhum plano inclui disco: o disco e cobrado a parte, inteiro, por GB (de 20 a 1024 GiB).
- `vm create` usa um plano de `vm plans` e uma imagem de `vm images` (sem `--image`, a imagem marcada como padrao). `create project` nao aceita planos de VM e aponta para `vm create`.
- Informe ao menos uma chave SSH publica com `--ssh-key "ssh-ed25519 AAAA..."` ou `--ssh-key-file ~/.ssh/id_ed25519.pub` (as duas podem se repetir, ate 10 chaves). So a imagem com Claude Code dispensa a chave, porque tambem entra pelo console no navegador. O CLI recusa arquivo de chave privada antes de enviar qualquer coisa.
- `--storage` escolhe o disco: `ephemeral` (temporario, apagado ao desligar), `local` (um servidor, o padrao) ou `replicated` (tres copias). `--disk` define o tamanho, inteiro, de 20 a 1024 GiB. `--payment-mode` aceita `hourly` (padrao), `monthly` ou `yearly`.
- A resposta traz a senha do console uma unica vez: guarde-a em um cofre de senhas. O CLI nao grava a senha em disco e ela nao aparece de novo (para trocar, gere outra no console). `--json` imprime a resposta da API, com a senha.
- Cada criacao envia uma `Idempotency-Key` gerada pelo CLI. Se a conexao cair no meio do pedido, repita o mesmo comando com a `--idempotency-key` mostrada no erro para nao criar duas VMs.
- `vm delete` apaga a VM e o disco dela e exige `--yes`.
- Console no navegador, tela da maquina e reinstalacao ficam no console da Zenifra.

## Metricas de bancos Key Value, Cache e Queue

O comando `zenifra project metrics` mostra as metricas do projeto e, para bancos Key Value, Cache e Queue, o snapshot da instancia selecionada:

```bash
zenifra project metrics --project <project-id> --instance instance-1
```

A saida legivel inclui:

- recursos: CPU e memoria da instancia;
- capacidade: memoria usada, pico, limite e fragmentacao;
- clientes conectados e bloqueados;
- atividade: operacoes por segundo e trafego de entrada/saida;
- ciclo de vida: chaves expiradas e removidas;
- uptime e perfil (`cache`, `key-value` ou `queue`);
- confiabilidade: replicacao e persistencia, quando disponiveis.

Perfis especificos podem incluir:

- `cache`: hits, misses e hit ratio;
- `key-value`: total de chaves e chaves com expiracao;
- `queue`: metricas comuns, sem estimar profundidade quando ela nao esta disponivel.

Para consultar o nivel de acesso e os grupos disponiveis antes de buscar um snapshot:

```bash
zenifra project metrics capabilities --project <project-id>
zenifra project metrics capabilities --project <project-id> --json
```

`--json` preserva a resposta publica da API. Valores ausentes sao exibidos como `indisponivel` no modo legivel; `0` continua sendo um valor valido. O historico nao esta disponivel neste momento.

---

## Builds e deployments Git

Use `zenifra builds` para listar o historico de builds e `zenifra builds logs` para ler os logs de um build de projeto com origem Git.

```bash
zenifra builds --project <project-id>
zenifra builds logs --project <project-id> --build <build-id>
zenifra builds logs --project <project-id> --build <build-id> --follow
zenifra deploy --project <project-id> --branch main
zenifra deploy watch --project <project-id> --build <build-id>
```

Fluxos:

- `zenifra project logs`: logs da aplicacao em execucao
- `zenifra builds logs`: logs do build Git
- `zenifra deploy`: dispara o build/deploy Git e retorna o `build_id`
- `zenifra deploy watch`: usa esse `build_id` para acompanhar o build em tempo real e imprimir os logs incrementais ate o fim

Para criar um projeto HTTP com uma origem Git Forgejo, primeiro uma pessoa proprietaria da organizacao cria a conexao no Console. A CLI lista e usa conexoes existentes; ela nao solicita nem exibe credenciais do provedor.

Use os catalogos para conferir provedores, capacidades e runtimes, depois resolva o caminho explicito do repositorio. O ID opaco retornado pertence a essa conexao e deve ser usado com ela ao listar branches:

```bash
zenifra git providers --json
zenifra git runtimes
zenifra git connections --json
zenifra git repositories resolve --connection <connection-id> --path equipe/aplicacao --json
zenifra git branches --connection <connection-id> --repository <repository-id>
```

Use os IDs confirmados em `config.source` e `config.build`, como no arquivo `examples/http-git-project.json`, para criar o projeto. Esse exemplo contem valores ilustrativos e nao credenciais:

```bash
zenifra create project --name api-web --plan basic --payment-mode hourly --config @examples/http-git-project.json
zenifra project source --project <project-id> --json
zenifra project source branches --project <project-id>
zenifra project source deploy-settings set --project <project-id> --mode branch
zenifra deploy --project <project-id> --branch main
zenifra deploy watch --project <project-id> --build <build-id>
```

O deploy manual retorna um ID de build para acompanhar com `zenifra deploy watch`. Para ativar deploy por tag ou release, use `zenifra project source deploy-settings set --project <project-id> --mode tag --tag-pattern "v*"` ou o modo `release`; prereleases podem ser habilitadas somente no modo `release`. O comando preserva a origem e as configuracoes de build e confirma a alteracao com uma leitura posterior. A API nao oferece precondicao de revisao para essa atualizacao; evite alterar a origem ao mesmo tempo pelo Console ou por outro cliente. Projetos com configuracao GitHub legada continuam usando `zenifra project github` e `zenifra project github deploy-settings set`.

Em APIs antigas que ainda nao anunciam as rotas Git neutras, a CLI usa as rotas anteriores somente quando consegue confirmar a origem GitHub legada do projeto. Essa verificacao pode exigir permissao de leitura do projeto. Se a API negar essa leitura, a CLI encerra o comando sem tentar a rota antiga; projetos Forgejo ou com outra origem generica nunca sao tratados como GitHub.

Alguns builds antigos podem disponibilizar somente um resumo terminal. Nesse caso, a saida legivel avisa que eventos detalhados nao estavam disponiveis; `--json` preserva a resposta recebida da API.

### Modos de deploy GitHub

Consulte a configuracao publica atual e escolha exatamente um modo de deploy:

```bash
zenifra project github --project <project-id>
zenifra project github deploy-settings set --project <project-id> --mode manual
zenifra project github deploy-settings set --project <project-id> --mode branch
zenifra project github deploy-settings set --project <project-id> --mode tag --tag-pattern "v*"
zenifra project github deploy-settings set --project <project-id> --mode release --tag-pattern "v*" --include-prereleases false
```

Os modos aceitos sao `manual`, `branch`, `tag` e `release`. `tag` e `release` exigem `--tag-pattern`, que aceita curingas `*` e `?`. O padrao de prereleases e `false`; a opcao so esta disponivel no modo `release`. A CLI le a configuracao salva de volta antes de confirmar uma alteracao. O comando `zenifra deploy --project <project-id> --branch <branch>` continua disponivel para iniciar um deploy manual.

Para criar um projeto HTTP com deploy por tag ou release, use `examples/http-github-tag-project.json` (padrao exato `v1.2.3`) ou `examples/http-github-release-project.json` (padrao `v*`).

Antes de uma mutacao, confirme o perfil, a API e a organizacao ativa. Para criacoes, confirme tambem o catalogo, plano, pagamento, exposicao, dominio, origem do deploy, porta, instancias e ambientes. Depois, leia o projeto de volta e acompanhe o build/deployment ate um estado terminal.

O dominio principal e um dominio personalizado sao campos diferentes. Nao repita o dominio principal em `config.custom_domains`; depois de adicionar um dominio personalizado, valide DNS/TLS e leia a URL final antes de considerar a operacao concluida.

Se voce rodar apenas `zenifra deploy`, a CLI mostra a ajuda especifica do comando com uso, flags, exemplos e exemplo de retorno.

## Login pelo navegador (OAuth)

Enderecos em `example.test` sao ficticios; substitua pela API autorizada do seu ambiente.

Use uma API com o login OAuth da CLI habilitado. O comando abre o Console para voce
entrar, concluir a verificacao de seguranca e aprovar o acesso da CLI a sua conta:

```bash
zenifra auth login --oauth --profile staging --api-base https://api.example.test/v1
zenifra orgs
zenifra org set --org <id>
zenifra projects
```

Para executar a copia local deste repositorio, substitua `zenifra` por
`node bin/zenifra.mjs`. Para uma API local, use seu endereco loopback, por exemplo
`--api-base http://127.0.0.1:3000/v1`. Enderecos externos exigem HTTPS.

- `--read-only` solicita somente leitura; as permissoes da sua organizacao continuam valendo.
- `--no-browser` mostra o endereco para abrir manualmente, sem tentar abrir um navegador.
- Por SSH ou em um terminal sem navegador, use `--no-browser` e abra o endereco no navegador de qualquer computador. Se o navegador estiver em outro computador, ele vai mostrar erro em `127.0.0.1` depois de voce aprovar: copie o endereco inteiro da barra e cole no terminal, no campo `Endereco de retorno>`. A CLI confere se o endereco e desta tentativa de login (o `state`) antes de aceitar; tambem e possivel colar so o `code`.
- Se o navegador estiver na mesma maquina, o retorno chega sozinho pela porta local e nao precisa colar nada.
- Sem terminal interativo (stdin redirecionado, automacoes), nao ha campo para colar: so o retorno local em `127.0.0.1` e aceito.
- O retorno usa uma porta local temporaria em `127.0.0.1`; nao precisa cadastrar uma porta fixa.
- O login aguarda ate tres minutos (dez minutos quando o campo para colar esta ativo). Use `Ctrl+C` para cancelar.
- Logo apos o login, a CLI escolhe a organizacao: `--org <id>` escolhe direto; com uma organizacao so, ela e escolhida sozinha; com varias, o terminal pergunta. Sem terminal interativo e sem `--org`, o login fica salvo e a CLI lista as organizacoes para voce escolher com `zenifra org set --org <id>`.
- `--profile <nome>` salva o login nesse perfil sem trocar o perfil ativo (ele so vira ativo se ainda nao houver perfil ativo). Use `--activate` para torna-lo ativo.
- Os tokens ficam no perfil local privado e sao renovados automaticamente antes de expirar.
- Nao altere `--api-base` ou `ZENIFRA_API_URL` para reutilizar o token em outra API: crie outro perfil.
- `ZENIFRA_API_KEY` continua tendo prioridade e gera um aviso quando substitui um perfil OAuth.

```bash
zenifra auth logout                    # remove apenas a autenticacao local
zenifra auth logout --revoke           # revoga somente a conexao OAuth deste perfil
```

Sem `--oauth`, `auth login` mantem o login por email, senha e verificacao.
Uma falha ao renovar a sessao exige novo login; a CLI nao repete automaticamente
operacoes de alteracao. Se um comando for encerrado abruptamente e deixar
`profiles.lock`, verifique o PID indicado nesse arquivo e remova o lock somente
depois de confirmar que o comando terminou.

## Configuracao

- API padrao: `https://api.zenifra.com/v1`
- Override de API: `ZENIFRA_API_URL=https://api.example.test/v1`
- API key global: `ZENIFRA_API_KEY=znf_sua_chave`
- Timeout padrao de cada request HTTP: 5 minutos (`ZENIFRA_HTTP_TIMEOUT_MS=300000`). A variavel permite ajustar esse limite.
- Store local de perfis: `~/.config/zenifra-cli/profiles.json`
- Override do diretorio local: `ZENIFRA_CONFIG_DIR=/path/custom`
- Perfil da execucao sem trocar o perfil ativo: `ZENIFRA_PROFILE=<nome>` ou `--profile <nome>`

Todos os comandos de listagem aceitam `--json`. `zenifra projects` e paginado por padrao com 15 itens por pagina; use `--page <n>` e `--limit <n>` para navegar.

Para comparar custo antes de criar um projeto, use:

```bash
zenifra plans
zenifra plans --type http
zenifra plans --type database
zenifra plans --type analytics
zenifra plans --type jobs
zenifra plans --type queue
zenifra plans --type cache
zenifra plans --type storage --json
```

Os grupos de `--type` são os mesmos do console: `http` (aplicações), `database` (PostgreSQL, MariaDB e Key Value), `analytics` (ClickHouse), `jobs` (jobs agendados), `queue`, `cache` e `storage` (armazenamento das aplicações).

`zenifra plans` funciona sem autenticacao e mostra os catalogos publicos de HTTP, banco, armazenamento, Jobs agendados, Key Value, Cache e Queue. Use `--type job` para consultar Jobs agendados ou `--type key-value`, `--type cache` e `--type queue` para consultar cada perfil.

Para planos HTTP, a saida legivel tambem mostra as capacidades disponiveis, como logs, metricas, verificacao de saude, auto-scaling, subdominio personalizado e acesso de rede. Use `--json` quando precisar consumir o catalogo sem formatacao.

Valores de variaveis de ambiente sao mascarados por padrao, inclusive em `--json`.
Use `--show-values` apenas quando precisar inspecionar os valores completos.

## Perfis

A CLI agora trabalha com um perfil ativo. Cada perfil pode ter:

- `name`: identificador tecnico usado nos comandos
- `description`: descricao livre
- `apiBaseUrl`: API da Zenifra para aquele ambiente
- credencial:
  - `api_key` para automacao organizacional
  - `access_token` para login pessoal, com `selectedOrganizationId`
  - `oauth` para login pelo navegador, com renovacao automatica e organizacao selecionada

Exemplos:

```bash
zenifra profile add --name prod --description Producao --api-base https://api.zenifra.com/v1 --mode api-key --key znf_sua_chave
zenifra profile add --name staging --description Homologacao --api-base https://api.example.test/v1 --mode login
zenifra profile list
zenifra profile show staging
zenifra profile use prod
```

Regras de precedencia:

- `ZENIFRA_API_KEY` sobrescreve a credencial do perfil ativo apenas para a execucao atual
- `ZENIFRA_API_URL` sobrescreve a API base do perfil ativo apenas para a execucao atual
- `--profile <name>` em qualquer comando (ou `ZENIFRA_PROFILE=<name>` no ambiente) usa outro perfil so naquela execucao, sem trocar o perfil ativo; `--profile` tem prioridade sobre `ZENIFRA_PROFILE`. Os comandos `profile ...` ignoram as duas opcoes e recebem o nome do perfil como argumento
- `auth login` e `auth api-key` operam no perfil ativo por padrao
- `auth login --profile <name>` e `auth api-key --profile <name>` atualizam ou criam outro perfil sem trocar o perfil ativo, para nao mudar o perfil das automacoes. O perfil so vira ativo se ainda nao houver perfil ativo ou com `--activate`; a CLI avisa qual perfil continua ativo
- `zenifra profile use <name>` troca o perfil ativo
- `auth logout` remove somente a autenticacao local; `auth logout --revoke` revoga somente a conexao do perfil OAuth, ou as sessoes do usuario para login por senha
- `auth logout --revoke` exige um perfil autenticado por login e nao revoga API keys

Migracao:

- se existir `session.json` legado e ainda nao existir `profiles.json`, a CLI migra automaticamente a sessao antiga para um perfil `default` e remove o arquivo legado

## Automacao com API key

Crie uma API key global no painel da organizacao e use-a em jobs, pipelines e scripts:

```bash
export ZENIFRA_API_KEY=znf_sua_chave
zenifra projects --type http --page 1 --limit 15
zenifra deploy --project <project-id> --branch main
```

Tambem e possivel salvar a chave localmente no perfil ativo:

```bash
zenifra auth api-key --key znf_sua_chave
```

API keys globais ja sao vinculadas a uma organizacao, entao comandos como `projects`, `deploy`, `builds`, `builds logs` e `deployments` nao precisam de `org set`. Comandos pessoais como `orgs` e `org set` continuam exigindo `zenifra auth login` em um perfil com token de usuario.

Para reduzir impacto de vazamento, configure IPs permitidos na criacao da API key sempre que a automacao tiver origem fixa.

## Exemplos de projetos

Use os arquivos em `examples/` como base para `zenifra create project`:

- `examples/http-project.json`: projeto HTTP com imagem OCI publica
- `examples/http-github-project.json`: projeto HTTP com build via GitHub
- `examples/http-github-tag-project.json`: projeto HTTP com deploy por tag e padrao exato
- `examples/http-github-release-project.json`: projeto HTTP com deploy por release e padrao `v*`
- `examples/http-git-project.json`: projeto HTTP com origem Git por conexao configurada no Console/API
- `examples/http-autoscaling-project.json`: projeto HTTP pago criado com auto-scaling
- `examples/postgresql-project.json`: projeto PostgreSQL
- `examples/mariadb-project.json`: projeto MariaDB
- `examples/clickhouse-project.json`: projeto ClickHouse com Native TLS e armazenamento persistente
- `examples/key-value-project.json`: banco Key Value com armazenamento persistente
- `examples/cache-project.json`: banco Cache sem armazenamento persistente
- `examples/queue-project.json`: banco Queue com armazenamento persistente
- `examples/job-project.json`: Job agendado com cron UTC, imagem e armazenamento efêmero

Se voce rodar apenas `zenifra create project`, a CLI abre um wizard interativo estilo `npm init` e pergunta todos os campos guiados. Cada pergunta mostra:

- se o campo e obrigatorio ou opcional
- exemplos de valores aceitos
- link da documentacao relacionada

O wizard atual cobre:

- projetos `http` com origem `github` ou `oci`
- projetos `postgresql`
- projetos `mariadb`
- bancos Key Value, Cache e Queue (`type_project: valkey`, perfis `key_value`, `cache` e `queue`)
- Jobs agendados com uma imagem OCI pronta

Projetos `clickhouse` usam atualmente o fluxo nao interativo com `--config`, como em `examples/clickhouse-project.json`.

`zenifra create project` nao assume valores default para `--plan` e `--payment-mode`, exceto para Jobs, que usam `per_minute` automaticamente.
Configs HTTP nao interativas tambem devem informar `config.exposure`; use `public` para criar rota/dominio publico ou `private` para manter a aplicacao sem exposicao na internet.
Antes de escolher um plano com o usuario, compare os catalogos com `zenifra plans` para evitar suposicoes sobre custo.

Valores aceitos:

- `payment_mode`: `hourly`, `monthly`, `yearly`, `per_minute` (somente Jobs)
- `type_project` no `config`: `http`, `postgresql`, `mariadb`, `valkey`, `clickhouse`, `job`
- `exposure` no `config` HTTP: `public`, `private`
- `plan`: consulte `zenifra plans` para os planos atuais; ClickHouse usa `analytics-*`; Key Value usa `db-*`, Cache usa `cache-*` e Queue usa `queue-*`
- `config.profile` em Key Value, Cache e Queue: `key_value`, `cache` ou `queue`
- `config.version` em Key Value, Cache e Queue: opcional; sem ela, a CLI usa a versão retornada por `zenifra plans --type database` (Key Value), `--type cache` ou `--type queue`. Se informada, precisa ser essa mesma versão
- `config.storage` em Key Value, Cache e Queue: obrigatório e persistente para Key Value/Queue; omitido para Cache
- `config.github.runtime` (quando houver GitHub em projeto HTTP): `nodejs`, `python`, `bun`, `go`, `java` ou `php`
- `config.github.auto_deploy`: use `true` para o modo `branch`; mantenha `false` ao habilitar `version_deploy`
- `config.github.version_deploy`: use `enabled: true`, `event: "tag"` ou `"release"` e um `tag_pattern` explicito; `include_prereleases` e opcional e padrao `false`
- `config.source` e `config.build` (quando houver origem Git por conexao): use os IDs retornados pela configuracao segura no Console/API; nao informe credenciais Git nesses campos
- `config.autoscaling` (somente HTTP pago): `enabled: true`, `max_instances` maior ou igual a `config.instances` e alvos opcionais de CPU/memoria entre 1 e 100
- `config.job` (somente Jobs): cron com cinco campos em UTC; o wizard usa a imagem OCI pronta e nao pergunta comando, argumentos, URL, exposicao, porta ou instancias

Observacoes do wizard:

- conflitos entre documentacao e API sao validados pelo contrato real aceito pela API
- o wizard oferece auto-scaling apenas quando o plano selecionado informa essa disponibilidade
- no modo GitHub, o wizard permite escolher entre `manual`, `branch`, `tag` e `release`; modos por versao exigem um padrao de tags
- na criacao com auto-scaling, `config.instances` e o minimo inicial e `config.autoscaling.max_instances` e o maximo
- em projetos de banco, o wizard nao pergunta `username`, `password` nem `database name`
- em projetos de banco, a CLI preenche apenas campos tecnicos minimos exigidos pela validacao atual da API
- em Key Value, Cache e Queue, a capacidade é definida pelo plano e a CLI não pergunta instâncias, imagem, variáveis de ambiente ou exposição HTTP
- em Jobs, a imagem OCI pronta é obrigatória, o cron usa cinco campos em UTC, a cobrança é por minuto inteiro e a CLI não pergunta origem GitHub, tipo de pagamento, comando, argumentos, exposição HTTP, porta ou instâncias
- a conexão mascarada pode ser consultada a qualquer momento; a credencial completa aparece apenas na criação ou em uma rotação concluída, podendo ser salva em arquivo privado com `--connection-file <path>`
- `database credentials rotate` renova a senha de PostgreSQL, MariaDB e ClickHouse e mostra a nova senha uma única vez; se a troca demorar, o comando espera e informa a operação, que pode ser consultada por 15 minutos com `database credentials status`; em Key Value, Cache e Queue retorna uma operação assíncrona: use `--wait` ou `database credentials status` para acompanhar
- `database status`, `database connection` e `database credentials` identificam o tipo do banco pelo projeto; projetos HTTP e Jobs não são bancos

Exemplo de entrega segura para automação local:

```bash
zenifra database credentials rotate --project <project-id> --connection-file /caminho/privado/database-url.txt --json
zenifra database credentials rotate --project <project-id> --wait --connection-file /caminho/privado/database-url.txt --json
```

O arquivo é criado com permissão privada (modo 600); a conexão e a senha não aparecem na saída do comando quando essa opção é usada. O CLI nunca grava a senha no perfil nem em log.

## Execuções de Jobs agendados

Consulte o histórico de execuções e os logs de uma execução específica:

```bash
zenifra project runs --project <project-id>
zenifra project runs cancel --project <project-id> --run <run-id>
zenifra project runs logs --project <project-id> --run <run-id>
```

`project runs cancel` cancela somente a execução selecionada. O cron do projeto continua agendando novas execuções; use `zenifra project stop --project <project-id>` para pausar o projeto e interromper execuções futuras.

O cancelamento aguarda até 30 segundos pela finalização segura e pode forçar o encerramento depois desse período. Se uma execução antiga não puder ser cancelada com segurança, o comando informa o problema e você deve aguardar que ela termine ou alcance o limite de tempo.

## Regressao manual de auto-scaling em staging

O teste de staging cria projetos, gera trafego, consulta consumo e remove somente os projetos criados pela propria execucao. Ele exige uma API de teste explicita, rejeita a API de producao e exige habilitacao explicita das mutacoes. O exemplo abaixo usa uma API local de teste.

```bash
export ZENIFRA_API_URL_STG=http://127.0.0.1:3000/v1
export ZENIFRA_API_KEY_STG=znf_sua_chave_de_staging
export ZENIFRA_STAGING_ALLOW_MUTATIONS=1
npm run test:staging:autoscaling
```

Use `ZENIFRA_STAGING_SKIP_HOURLY_WAIT=1` para pular a espera pelo fechamento da janela horaria. Quando a espera esta habilitada, o teste verifica moeda, totais de computacao e armazenamento, instancia-horas e armazenamento persistente faturavel. A execucao pode consumir capacidade e gerar custos no ambiente de staging; o resumo redigido fica em `artifacts/`, que nao e versionado.

## Publicacao no npm

Este pacote e publicado pelo GitHub Actions usando npm Trusted Publishing. O pacote precisa existir no npm antes de configurar Trusted Publishing.

### Primeiro publish

Como `@zenifra/cli` e um pacote scoped publico, faca o primeiro publish autenticado no npm:

```bash
npm login
npm publish --access public
```

### Releases seguintes

1. Em npmjs.com, configure o pacote `@zenifra/cli` com Trusted Publisher:
   - Organization/user: `zenifra`
   - Repository: `zenifra-cli`
   - Workflow filename: `publish.yml`
   - Environment: `npm`
   - Allowed action: `npm publish`
2. Garanta que o repositorio GitHub esteja publico para gerar provenance automatica.
3. Crie uma release tag semver:

```bash
npm version patch
git push origin main --follow-tags
```

Tags `v*` disparam `.github/workflows/publish.yml`, que roda `npm ci`, `npm run check`, `npm test`, `npm pack --dry-run` e `npm publish --access public`.

### Pacotes alias

`aliases/zenifra` e `aliases/zenifra-cli` reservam os nomes sem escopo no npm. Ambos instalam o mesmo comando `zenifra` e dependem de `@zenifra/cli >=0.7.1`, entao so precisam ser republicados se o proprio alias mudar. O publish e manual:

```bash
npm login
(cd aliases/zenifra && npm publish)
(cd aliases/zenifra-cli && npm publish)
npm deprecate zenifra-cli "Use @zenifra/cli: npm install -g @zenifra/cli"
```
