#!/usr/bin/env node

import { randomUUID } from 'node:crypto';
import { readFile, rm, stat } from 'node:fs/promises';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { homedir } from 'node:os';
import process from 'node:process';
import readline from 'node:readline/promises';
import { oauthLogin, openBrowser, validateOAuthProfile, refreshOAuth, revokeOAuth } from './lib/oauth.mjs';
import { withProfileLock, atomicPrivateWrite } from './lib/profile-store.mjs';
import { normalizeCustomDomains, writeConnectionFile } from './lib/public-ux.mjs';

const DEFAULT_API_BASE_URL = 'https://api.zenifra.com/v1';
const DOCS_BASE_URL = 'https://docs.zenifra.com/pt';
const DOCS_RUNTIME_URL = `${DOCS_BASE_URL}/docs/runtime`;
const DOCS_CREATE_HTTP_URL = `${DOCS_BASE_URL}/docs/how-use-zenifra/http/how-to-create-a-http-project-at-zenifra-via-console`;
const DOCS_CREATE_POSTGRESQL_URL = `${DOCS_BASE_URL}/docs/how-use-zenifra/database/how-to-create-a-postgresql-project-at-zenifra-via-console`;
const DOCS_CREATE_MARIADB_URL = `${DOCS_BASE_URL}/docs/how-use-zenifra/database/how-to-create-a-mariadb-project-at-zenifra-via-console`;
const DOCS_CREATE_MANAGED_DATABASE_URL = `${DOCS_BASE_URL}/docs/managed-services/valkey`;
const DOCS_CONFIGURATION_URL = `${DOCS_BASE_URL}/docs/configuration`;
const DOCS_DATABASE_CONFIGURATION_URL = `${DOCS_BASE_URL}/docs/database/configuration/configuration`;
const DOCS_PAYMENTS_URL = `${DOCS_BASE_URL}/docs/payments/payments`;
const SESSION_DIR = process.env.ZENIFRA_CONFIG_DIR || join(homedir(), '.config', 'zenifra-cli');
const SESSION_FILE = join(SESSION_DIR, 'session.json');
const PROFILES_FILE = join(SESSION_DIR, 'profiles.json');
const PROFILE_STORE_VERSION = 1;
const DEFAULT_PROFILE_NAME = 'default';
const DEFAULT_HTTP_TIMEOUT_MS = 300_000;
const OCI_IMAGE_REFERENCE_PATTERN = /^[a-z0-9._-]+\/(?:[a-z0-9._-]+\/)*[a-z0-9._-]+(?::[a-z0-9._-]+|@sha256:[a-f0-9]{64})$/;
const OCI_IMAGE_REFERENCE_MIN_LENGTH = 8;
const OCI_IMAGE_REFERENCE_MAX_LENGTH = 256;
const KNOWN_FLAG_NAMES = new Set([
  'activate',
  'apiBase',
  'access',
  'accessKey',
  'allowedIps',
  'bucket',
  'buckets',
  'contentType',
  'continuationToken',
  'file',
  'month',
  'output',
  'prefix',
  'oauth',
  'readOnly',
  'noBrowser',
  'branch',
  'build',
  'challengeToken',
  'code',
  'connectionFile',
  'connection',
  'commitSha',
  'config',
  'count',
  'cpu',
  'cursor',
  'description',
  'direction',
  'disk',
  'email',
  'exposure',
  'follow',
  'from',
  'help',
  'image',
  'includePrereleases',
  'idempotencyKey',
  'instance',
  'interval',
  'json',
  'key',
  'limit',
  'max',
  'memory',
  'min',
  'mode',
  'name',
  'org',
  'operation',
  'page',
  'password',
  'path',
  'paymentMode',
  'plan',
  'profile',
  'project',
  'public',
  'repository',
  'revoke',
  'run',
  'runId',
  'showValues',
  'sshKey',
  'sshKeyFile',
  'status',
  'storage',
  'tagPattern',
  'timeout',
  'to',
  'totp',
  'type',
  'value',
  'view',
  'wait',
  'yes',
]);
const ALLOWED_PLAN_VALUES = new Set([
  'free',
  'static',
  'basic',
  'premium',
  'premium_plus',
  'business',
  'deep_learning_basic',
  'deep_learning_premium',
  'db-free',
  'db-starter',
  'db-basic',
  'db-premium',
  'db-enterprise',
  'analytics-sandbox',
  'analytics-starter',
  'analytics-production',
  'analytics-enterprise',
  'cache-free',
  'cache-starter',
  'cache-basic',
  'cache-premium',
  'cache-enterprise',
  'queue-free',
  'queue-starter',
  'queue-basic',
  'queue-premium',
  'queue-enterprise',
]);
const ALLOWED_PAYMENT_MODE_VALUES = new Set(['hourly', 'monthly', 'yearly', 'per_minute']);
const ALLOWED_TYPE_PROJECT_VALUES = new Set(['http', 'postgresql', 'mariadb', 'valkey', 'clickhouse', 'job']);
const ALLOWED_RUNTIME_VALUES = new Set(['nodejs', 'python', 'bun', 'go', 'java', 'php']);
const ALLOWED_GITHUB_VERSION_DEPLOY_EVENTS = new Set(['tag', 'release']);
const ALLOWED_GITHUB_VERSION_DEPLOY_FIELDS = new Set(['enabled', 'event', 'tag_pattern', 'include_prereleases']);
const GITHUB_TAG_PATTERN_BLOCKED_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\[\]{}\\]/u;
const GITHUB_PUBLIC_CONFIG_FIELDS = [
  'repository_owner',
  'repository_name',
  'branch',
  'runtime',
  'version',
  'auto_deploy',
  'start_command',
  'pre_build_command',
  'build_command',
];
const GITHUB_PUBLIC_VERSION_DEPLOY_FIELDS = ['enabled', 'event', 'tag_pattern', 'include_prereleases'];
const GIT_BUILD_SETTINGS_FIELDS = [
  'runtime',
  'version',
  'start_command',
  'pre_build_command',
  'build_command',
  'dockerfile_path',
  'context_path',
];
const ALLOWED_EXPOSURE_VALUES = new Set(['public', 'private']);
const ALLOWED_POSTGRESQL_VERSIONS = ['15', '16', '17', '18'];
const ALLOWED_MARIADB_VERSIONS = ['10', '11'];
const DEFAULT_HTTP_NETWORK_ACCESS = {
  ingress_white_list: [{ cidr: '0.0.0.0/0', description: 'Allow all' }],
  ingress_black_list: [],
};
const WIZARD_HTTP_PLAN_OPTIONS = [
  'free',
  'static',
  'basic',
  'premium',
  'premium_plus',
  'business',
  'deep_learning_basic',
  'deep_learning_premium',
];
const WIZARD_DATABASE_PLAN_OPTIONS = [
  'db-basic',
  'db-premium',
  'db-starter',
  'db-enterprise',
  'db-free',
];
const WIZARD_PAYMENT_MODE_OPTIONS = ['hourly', 'monthly', 'yearly'];
const WIZARD_JOB_PLAN_OPTIONS = [...WIZARD_HTTP_PLAN_OPTIONS.filter((plan) => plan !== 'free').map((plan) => `job-${plan}`), 'job-starter'];
const WIZARD_TYPE_PROJECT_OPTIONS = ['http', 'postgresql', 'mariadb', 'key-value', 'cache', 'queue'];
const WIZARD_MANAGED_DATABASE_PROFILES = { 'key-value': 'key_value', cache: 'cache', queue: 'queue' };
const WIZARD_HTTP_EXPOSURE_OPTIONS = ['public', 'private'];
let promptInterface;
let pipedInputPromise;
let pipedInputIndex = 0;
const ANSI = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  cyan: '\u001b[36m',
  green: '\u001b[32m',
  yellow: '\u001b[33m',
  red: '\u001b[31m',
};

class CliError extends Error {
  constructor(message, exitCode = 1, httpStatus) {
    super(message);
    this.exitCode = exitCode;
    if (httpStatus !== undefined) this.httpStatus = httpStatus;
  }
}

function usage() {
  return `Zenifra CLI

Usage:
  zenifra help <command>
  zenifra auth login [--profile <name>] [--activate] [--org <id>] [--api-base <url>] [--code <code>] [--oauth] [--read-only] [--no-browser]
  zenifra auth api-key --key <znf_key> [--profile <name>] [--activate] [--api-base <url>]
  zenifra auth logout [--profile <name>] [--revoke]
  zenifra profile list [--json]
  zenifra profile show [<name>] [--json]
  zenifra profile add [--name <name>] [--description <text>] [--api-base <url>] [--mode <api-key|login>] [--key <znf_key>] [--json]
  zenifra profile edit <name> [--description <text>] [--api-base <url>] [--json]
  zenifra profile use <name> [--json]
  zenifra profile remove <name> [--json]
  zenifra whoami [--json]
  zenifra orgs [--json]
  zenifra org set [--org <id>]
  zenifra plans [--type <all|http|database|analytics|jobs|queue|cache|storage>] [--json]
  zenifra git providers [--json]
  zenifra git runtimes [--json]
  zenifra git connections [--json]
  zenifra git repositories resolve --connection <id> --path <owner/repo> [--json]
  zenifra git branches --connection <id> --repository <opaque-id> [--json]
  zenifra create project
  zenifra create project --name <name> --plan <plan> [--payment-mode <mode>] --config <json|@file> [--description <text>] [--org <id>] [--json]
  zenifra projects [--json] [--org <id>] [--type <http|postgresql|mariadb|clickhouse|key-value|cache|queue|job|vm>] [--page <n>] [--limit <n>]
  zenifra database status --project <id> [--json]
  zenifra database connection --project <id> [--json]
  zenifra database credentials rotate --project <id> [--wait] [--idempotency-key <key>] [--interval <seconds>] [--timeout <seconds>] [--connection-file <path>] [--json]
  zenifra database credentials status --project <id> --operation <id> [--connection-file <path>] [--json]
  zenifra storage status [--json]
  zenifra storage create [--name <name>] [--json]
  zenifra storage buckets [--json]
  zenifra storage buckets create --bucket <name> [--json]
  zenifra storage buckets delete --bucket <name> --yes [--json]
  zenifra storage files --bucket <name> [--prefix <folder/>] [--continuation-token <token>] [--limit <n>] [--json]
  zenifra storage files upload --bucket <name> --file <path> [--key <key>] [--content-type <type>] [--public] [--json]
  zenifra storage files download --bucket <name> --key <key> [--output <path>] [--yes] [--json]
  zenifra storage files delete --bucket <name> --key <key> --yes [--json]
  zenifra storage files share --bucket <name> --key <key> [--json]
  zenifra storage files info --bucket <name> --key <key> [--json]
  zenifra storage files public --bucket <name> --key <key> --yes [--json]
  zenifra storage files private --bucket <name> --key <key> [--json]
  zenifra storage keys [--json]
  zenifra storage keys create --name <name> [--buckets <a,b|*>] [--access <read|read_write|full>] [--allowed-ips <ip,cidr>] [--json]
  zenifra storage keys revoke --access-key <id> --yes [--json]
  zenifra storage usage [--month <YYYY-MM>] [--json]
  zenifra vm list [--page <n>] [--limit <n>] [--json]
  zenifra vm status --project <id> [--json]
  zenifra vm start --project <id> [--json]
  zenifra vm stop --project <id> [--json]
  zenifra vm restart --project <id> [--json]
  zenifra vm delete --project <id> --yes [--json]
  zenifra vm plans [--json]
  zenifra vm images [--json]
  zenifra vm create --name <name> --plan <vm-plan> [--image <id>] [--ssh-key <key>|--ssh-key-file <file>]... [--storage <ephemeral|local|replicated>] [--disk <GiB>] [--payment-mode <hourly|monthly|yearly>] [--description <text>] [--org <id>] [--idempotency-key <key>] [--json]
  zenifra project info --project <id> [--json]
  zenifra project stop --project <id> [--json]
  zenifra project resume --project <id> [--json]
  zenifra project delete --project <id> --yes [--json]
  zenifra project url --project <id> [--json]
  zenifra project logs --project <id> [--instance <id>] [--json]
  zenifra project runs --project <id> [--page <n>] [--limit <n>] [--json]
  zenifra project runs cancel --project <id> --run <id> [--json]
  zenifra project runs logs --project <id> --run <id> [--json]
  zenifra project metrics --project <id> [--instance <id>] [--json]
  zenifra project metrics capabilities --project <id> [--json]
  zenifra project healthcheck get --project <id> [--json]
  zenifra project healthcheck set --project <id> --path /health [--json]
  zenifra project healthcheck disable --project <id> [--json]
  zenifra project healthcheck failures --project <id> [--page <n>] [--limit <n>] [--json]
  zenifra project network --project <id> [--view <summary|status-codes|routes|user-agents|request-events|source-ips>] [--json]
  zenifra project image set --project <id> --image <image> [--json]
  zenifra project github --project <id> [--json]
  zenifra project github deploy-settings set --project <id> --mode <manual|branch|tag|release> [--tag-pattern <pattern>] [--include-prereleases <true|false>] [--json]
  zenifra project source --project <id> [--json]
  zenifra project source branches --project <id> [--json]
  zenifra project source deploy-settings set --project <id> --mode <manual|branch|tag|release> [--tag-pattern <pattern>] [--include-prereleases <true|false>] [--json]
  zenifra project exposure set --project <id> --exposure <public|private> [--json]
  zenifra project envs --project <id> [--json] [--show-values]
  zenifra project env add --project <id> --name <name> --value <value> [--json]
  zenifra project env update --project <id> --name <name> --value <value> [--json]
  zenifra project env remove --project <id> --name <name> [--json]
  zenifra project autoscaling --project <id> [--json]
  zenifra project autoscaling set --project <id> --min <n> --max <n> [--cpu <percent>] [--memory <percent>] [--json]
  zenifra project autoscaling disable --project <id> [--json]
  zenifra project autoscaling events --project <id> [--direction <scale_up|scale_down>] [--from <iso>] [--to <iso>] [--page <n>] [--limit <n>] [--json]
  zenifra project billing usage --project <id> [--from <iso>] [--to <iso>] [--page <n>] [--limit <n>] [--json]
  zenifra project instances --project <id> [--json]
  zenifra project instances set --project <id> --count <n> [--json]
  zenifra builds --project <id> [--page <n>] [--limit <n>] [--branch <name>] [--status <status>] [--json]
  zenifra builds logs --project <id> --build <id> [--cursor <n>] [--limit <n>] [--follow] [--interval <seconds>] [--timeout <seconds>] [--json]
  zenifra deployments --project <id> [--page <n>] [--limit <n>] [--branch <name>] [--status <status>] [--json]
  zenifra deploy --project <id> [--branch <name>] [--commit-sha <sha>] [--json]
  zenifra deploy watch --project <id> --build <id> [--interval <seconds>] [--timeout <seconds>] [--json]

Global options:
  --profile <name>    Run this command with another profile without changing the active one.

Environment:
  ZENIFRA_API_URL     Override API base URL.
  ZENIFRA_CONFIG_DIR  Override local profile directory.
  ZENIFRA_API_KEY     Use a global organization API key for automation.
  ZENIFRA_PROFILE     Same as --profile <name> for every command in this shell.

Aliases:
  zenifra armazem ...  Same as "zenifra storage ...".

Run "zenifra help <command>" or "zenifra <command> --help" for command-specific usage, examples, and output.
`;
}

const HELP_SPECS = [
  {
    command: 'auth',
    usage: 'zenifra auth\n  zenifra auth login [--profile <name>] [--activate] [--org <id>] [--api-base <url>] [--code <code>] [--oauth] [--read-only] [--no-browser]\n  zenifra auth api-key --key <znf_key> [--profile <name>] [--activate] [--api-base <url>]\n  zenifra auth logout [--profile <name>] [--revoke]',
    description: 'Gerencia a autenticacao dos perfis locais da CLI.',
    examples: ['zenifra auth', 'zenifra auth login --profile staging', 'zenifra auth api-key --profile prod --key znf_0123456789abcdef01234567_abcd...'],
    output: 'Zenifra CLI - auth',
    notes: ['Use "zenifra help auth login", "zenifra help auth api-key" ou "zenifra help auth logout" para detalhes de cada subcomando.'],
  },
  {
    command: 'auth login',
    usage: 'zenifra auth login [--profile <name>] [--activate] [--org <id>] [--api-base <url>] [--code <code>] [--oauth] [--read-only] [--no-browser]',
    description: 'Autentica um usuario Zenifra no perfil ativo ou em um perfil especifico.',
    flags: [
      '--oauth           Entra pelo navegador usando OAuth e PKCE.',
      '--read-only       Solicita somente leitura com --oauth.',
      '--no-browser      Mostra o endereco sem abrir o navegador com --oauth e aceita colar o endereco de retorno no terminal.',
      '--profile <name>  Atualiza ou cria o perfil informado sem trocar o perfil ativo (vira ativo so se ainda nao houver um).',
      '--activate        Torna o perfil informado o perfil ativo.',
      '--org <id>        Escolhe a organizacao do perfil logo apos o login.',
      '--api-base <url>  Usa uma API diferente da producao.',
      '--code <code>     Informa o codigo de desafio sem prompt interativo.',
    ],
    examples: ['zenifra auth login', 'zenifra auth login --profile staging --code 123456', 'zenifra auth login --oauth --no-browser --profile vm --org org_1'],
    output: 'Login realizado com sucesso.\nOrganizacao ativa: org_1',
    notes: [
      'Exige email, senha e, quando habilitado, codigo de desafio.',
      'Por SSH ou num terminal sem navegador, use --oauth --no-browser: abra o endereco no navegador de qualquer computador. Se o navegador estiver em outro computador, ele vai mostrar erro em 127.0.0.1; copie o endereco inteiro da barra e cole no terminal. Sem terminal interativo, so o retorno local em 127.0.0.1 e aceito.',
      'Com uma organizacao, ela e escolhida sozinha; com varias, o terminal pergunta. Sem terminal interativo e sem --org, o login e salvo e a CLI lista as organizacoes para escolher com "zenifra org set --org <id>".',
      'Os comandos usam o perfil ativo. Para usar outro perfil sem troca-lo: --profile <name> em qualquer comando ou ZENIFRA_PROFILE=<name>.',
    ],
  },
  {
    command: 'auth api-key',
    usage: 'zenifra auth api-key --key <znf_key> [--profile <name>] [--activate] [--api-base <url>]',
    description: 'Salva uma API key organizacional no perfil ativo ou em um perfil especifico.',
    flags: ['--key <znf_key>      API key organizacional.', '--profile <name>  Atualiza ou cria o perfil informado sem trocar o perfil ativo (vira ativo so se ainda nao houver um).', '--activate        Torna o perfil informado o perfil ativo.', '--api-base <url>   Usa uma API diferente da producao.'],
    examples: ['zenifra auth api-key --key znf_0123456789abcdef01234567_abcd...', 'zenifra auth api-key --profile prod --key znf_0123456789abcdef01234567_abcd...'],
    output: 'API key salva com sucesso. Ela sera usada em comandos de automacao.',
    notes: ['API keys ja carregam a organizacao e nao exigem "zenifra org set".'],
  },
  {
    command: 'auth logout',
    usage: 'zenifra auth logout [--profile <name>] [--revoke]',
    description: 'Remove a autenticacao do perfil ativo ou do perfil informado.',
    flags: ['--profile <name>  Limpa outro perfil sem trocar o perfil ativo.', '--revoke          Revoga a conexao OAuth deste perfil, ou as sessoes do login por senha, antes de limpar o perfil.'],
    examples: ['zenifra auth logout', 'zenifra auth logout --profile staging', 'zenifra auth logout --revoke'],
    output: 'Autenticacao removida do perfil active.',
    notes: ['Sem --revoke, remove somente a credencial local. A revogacao invalida as sessoes de login do usuario e nao se aplica a API keys.'],
  },
  {
    command: 'profile',
    usage: 'zenifra profile\n  zenifra profile list [--json]\n  zenifra profile show [<name>] [--json]\n  zenifra profile add [--name <name>] [--description <text>] [--api-base <url>] [--mode <api-key|login>] [--key <znf_key>] [--json]\n  zenifra profile edit <name> [--description <text>] [--api-base <url>] [--json]\n  zenifra profile use <name> [--json]\n  zenifra profile remove <name> [--json]',
    description: 'Gerencia perfis de ambiente locais, incluindo API base, descricao e credenciais.',
    examples: ['zenifra profile', 'zenifra profile list', 'zenifra profile add --name staging --description Homologacao --api-base https://api.example.test/v1 --mode api-key --key znf_0123...'],
    output: 'Zenifra CLI - profile',
    notes: ['Use "zenifra help profile <subcomando>" para detalhes de list, show, add, edit, use e remove.'],
  },
  {
    command: 'profile list',
    usage: 'zenifra profile list [--json]',
    description: 'Lista os perfis locais configurados e indica o perfil ativo.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra profile list', 'zenifra profile list --json'],
    output: 'Nome      Tipo         API base                      Ativo  Descricao\nprod      api_key      https://api.zenifra.com/v1    yes    Producao\nstaging   access_token https://api.example.test/v1 no     Homologacao',
    jsonOutput: '[{"name":"prod","auth_mode":"api_key","api_base_url":"https://api.zenifra.com/v1","active":true}]',
  },
  {
    command: 'profile show',
    usage: 'zenifra profile show [<name>] [--json]',
    description: 'Mostra os detalhes do perfil ativo ou de um perfil especifico.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra profile show', 'zenifra profile show staging --json'],
    output: 'Nome: prod\nDescricao: Producao\nTipo: api_key\nAPI base: https://api.zenifra.com/v1\nAPI key: znf_0123...FGHI',
    jsonOutput: '{"name":"prod","description":"Producao","auth_mode":"api_key","api_base_url":"https://api.zenifra.com/v1","active":true}',
  },
  {
    command: 'profile add',
    usage: 'zenifra profile add [--name <name>] [--description <text>] [--api-base <url>] [--mode <api-key|login>] [--key <znf_key>] [--json]',
    description: 'Cria um novo perfil e opcionalmente autentica via API key ou login de usuario.',
    flags: ['--name <name>          Nome do perfil.', '--description <text>   Descricao opcional.', '--api-base <url>       API base do perfil.', '--mode <mode>          api-key ou login.', '--key <znf_key>        API key para modo api-key.', '--json                 Imprime a resposta em JSON.'],
    examples: ['zenifra profile add --name staging --description Homologacao --api-base https://api.example.test/v1 --mode api-key --key znf_0123...', 'zenifra profile add'],
    output: 'Perfil staging salvo e definido como ativo.',
    jsonOutput: '{"name":"staging","auth_mode":"api_key","active":true}',
  },
  {
    command: 'profile edit',
    usage: 'zenifra profile edit <name> [--description <text>] [--api-base <url>] [--json]',
    description: 'Atualiza descricao e API base de um perfil existente.',
    flags: ['--description <text>  Nova descricao.', '--api-base <url>      Nova API base.', '--json                Imprime a resposta em JSON.'],
    examples: ['zenifra profile edit staging --description Homologacao interna', 'zenifra profile edit prod --api-base https://api.zenifra.com/v1 --json'],
    output: 'Perfil staging atualizado.',
    jsonOutput: '{"name":"staging","description":"Homologacao interna"}',
  },
  {
    command: 'profile use',
    usage: 'zenifra profile use <name> [--json]',
    description: 'Define o perfil ativo para os proximos comandos.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra profile use staging', 'zenifra profile use prod --json'],
    output: 'Perfil ativo: staging',
    jsonOutput: '{"active_profile":"staging"}',
  },
  {
    command: 'profile remove',
    usage: 'zenifra profile remove <name> [--json]',
    description: 'Remove um perfil local que nao esteja ativo.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra profile remove staging'],
    output: 'Perfil staging removido.',
    jsonOutput: '{"removed":"staging"}',
  },
  {
    command: 'org',
    usage: 'zenifra org\n  zenifra org set [--org <id>]',
    description: 'Agrupa comandos relacionados a organizacao ativa da sessao de usuario.',
    examples: ['zenifra org', 'zenifra org set', 'zenifra org set --org 507f1f77bcf86cd799439011'],
    output: 'Zenifra CLI - org',
    notes: ['Use "zenifra help org set" para detalhes do seletor de organizacao.'],
  },
  {
    command: 'orgs',
    usage: 'zenifra orgs [--json]',
    description: 'Lista organizacoes disponiveis para o usuario autenticado.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra orgs', 'zenifra orgs --json'],
    output: 'ID                        Nome        Role   Status\n507f1f77bcf86cd799439011  Minha org   owner  active',
    jsonOutput: '[{"id":"507f1f77bcf86cd799439011","name":"Minha org","role":"owner","status":"active"}]',
  },
  {
    command: 'whoami',
    usage: 'zenifra whoami [--json]',
    description: 'Mostra o perfil ativo e a organizacao selecionada para os proximos comandos.',
    flags: ['--json  Imprime a identificacao em JSON.'],
    examples: ['zenifra whoami', 'zenifra whoami --json'],
    output: 'Perfil: staging\nAPI base: https://api.zenifra.com/v1\nAutenticacao: access_token\nOrganizacao: Minha organizacao (507f1f77bcf86cd799439011)',
    jsonOutput: '{"profile":"staging","api_base_url":"https://api.zenifra.com/v1","authentication_mode":"access_token","selected_organization_id":"507f1f77bcf86cd799439011","organization_name":"Minha organizacao"}',
    notes: ['Nenhuma credencial e exibida. Quando nao houver organizacao selecionada, use "zenifra org set" ou informe --org no comando.'],
  },
  {
    command: 'org set',
    usage: 'zenifra org set [--org <id>]',
    description: 'Seleciona a organizacao ativa para comandos com sessao de usuario.',
    flags: ['--org <id>  Define a organizacao sem prompt interativo.'],
    examples: ['zenifra org set', 'zenifra org set --org 507f1f77bcf86cd799439011'],
    output: 'Organizacao ativa: 507f1f77bcf86cd799439011',
  },
  {
    command: 'plans',
    usage: 'zenifra plans [--type <all|http|database|analytics|jobs|queue|cache|storage>] [--json]',
    description: 'Lista os catalogos publicos de preco de planos HTTP, banco, armazenamento, Key Value, Cache, Queue e Jobs agendados.',
    flags: ['--type <type>  Filtra o catalogo: all, http, database (PostgreSQL, MariaDB e Key Value), analytics, jobs, queue, cache ou storage.', '--json         Imprime a resposta em JSON.'],
    examples: ['zenifra plans', 'zenifra plans --type http', 'zenifra plans --type database', 'zenifra plans --type analytics', 'zenifra plans --type jobs --json'],
    output: 'HTTP\nPlano  Hora     Mes      Ano      Recursos\nfree   R$ 0,00  R$ 0,00  R$ 0,00  1 GB Armazenamento Efemero',
    jsonOutput: '{"http":[{"plan":"free","prices":{"hourly":0,"monthly":0,"yearly":0},"features":["1 GB Armazenamento Efemero"]}],"database":[],"storage":[]}',
  },
  {
    command: 'git',
    usage: 'zenifra git\n  zenifra git providers [--json]\n  zenifra git runtimes [--json]\n  zenifra git connections [--json]\n  zenifra git repositories resolve --connection <id> --path <owner/repo> [--json]\n  zenifra git branches --connection <id> --repository <opaque-id> [--json]',
    description: 'Consulta provedores, runtimes, conexoes e repositorios Git disponiveis na organizacao.',
    examples: ['zenifra git providers', 'zenifra git connections', 'zenifra git repositories resolve --connection conn-1 --path equipe/aplicacao'],
    output: 'Zenifra CLI - git',
    notes: ['A conexao Forgejo e criada no Console por uma pessoa proprietaria da organizacao. A CLI lista e usa conexoes existentes.'],
  },
  {
    command: 'git providers',
    usage: 'zenifra git providers [--json]',
    description: 'Lista provedores Git e as capacidades disponiveis para a organizacao selecionada.',
    flags: ['--json  Imprime a resposta publica da API em JSON.'],
    examples: ['zenifra git providers', 'zenifra git providers --json'],
    output: 'Provedor  Disponivel  Descoberta  Deploy por branch  Deploy por versao\nforgejo   sim         nao          sim                sim',
    jsonOutput: '{"status":"success","data":{"api_version":1,"providers":[{"id":"forgejo","available":true,"capabilities":{"repositoryDiscovery":false,"pushDeploy":true,"nativePreviews":false,"versionDeploy":true}}]}}',
  },
  {
    command: 'git runtimes',
    usage: 'zenifra git runtimes [--json]',
    description: 'Lista runtimes e versoes disponiveis para builds de repositorios Git.',
    flags: ['--json  Imprime a resposta publica da API em JSON.'],
    examples: ['zenifra git runtimes', 'zenifra git runtimes --json'],
    output: 'Runtime  Versao padrao  Versoes\nNode.js  24             26, 24, 22, 20\nBun      1.4            1.4, 1.3, 1.2',
    jsonOutput: '{"status":"success","data":[{"id":"nodejs","label":"Node.js","default_version":"24","default_port":3000,"default_start_command":"npm start","default_build_command":null,"versions":[{"id":"24","label":"24"}]}]}',
  },
  {
    command: 'git connections',
    usage: 'zenifra git connections [--json]',
    description: 'Lista as conexoes Git disponiveis para a organizacao selecionada.',
    flags: ['--json  Imprime as conexoes publicas em JSON.'],
    examples: ['zenifra git connections', 'zenifra git connections --json'],
    output: 'ID           Provedor  Nome          Status\nconnection-1 forgejo   Forgejo team  active',
    jsonOutput: '{"status":"success","data":[{"id":"connection-1","provider_id":"forgejo","display_name":"Forgejo team","status":"active","capabilities":{"repositoryDiscovery":false,"pushDeploy":true,"nativePreviews":false,"versionDeploy":true}}]}',
    notes: ['A conexao precisa ter sido criada por uma pessoa proprietaria no Console. As credenciais nao aparecem na resposta.'],
  },
  {
    command: 'git repositories',
    usage: 'zenifra git repositories resolve --connection <id> --path <owner/repo> [--json]',
    description: 'Agrupa comandos para resolver repositorios por caminho explicito.',
    examples: ['zenifra git repositories resolve --connection conn-1 --path equipe/aplicacao'],
    output: 'Zenifra CLI - git repositories',
  },
  {
    command: 'git repositories resolve',
    usage: 'zenifra git repositories resolve --connection <id> --path <owner/repo> [--json]',
    description: 'Valida e resolve o caminho explicito de um repositorio na conexao selecionada.',
    flags: ['--connection <id>    ID da conexao Git da organizacao.', '--path <owner/repo>  Caminho explicito do repositorio.', '--json               Imprime o resultado em JSON.'],
    examples: ['zenifra git repositories resolve --connection conn-1 --path equipe/aplicacao --json'],
    output: 'ID             Caminho           Branch padrao  Privado\nrepo_opaque_1  equipe/aplicacao   main           sim',
    jsonOutput: '{"status":"success","data":{"id":"repository-id","path":"equipe/aplicacao","default_branch":"main","private":true}}',
    notes: ['Use o ID opaco retornado somente com a mesma conexao.'],
  },
  {
    command: 'git branches',
    usage: 'zenifra git branches --connection <id> --repository <opaque-id> [--json]',
    description: 'Lista branches de um repositorio resolvido pela conexao informada.',
    flags: ['--connection <id>   ID da conexao Git da organizacao.', '--repository <id>  ID opaco retornado por git repositories resolve.', '--json              Imprime a resposta em JSON.'],
    examples: ['zenifra git branches --connection conn-1 --repository repository-id'],
    output: 'Branch  Commit\nmain    abc123',
    jsonOutput: '{"status":"success","data":[{"name":"main","commit_sha":"<commit-sha>"}]}',
  },
  {
    command: 'database',
    usage: 'zenifra database\n  zenifra database status --project <id> [--json]\n  zenifra database connection --project <id> [--json]\n  zenifra database credentials rotate --project <id> [--wait] [--idempotency-key <key>] [--interval <seconds>] [--timeout <seconds>] [--connection-file <path>] [--json]\n  zenifra database credentials status --project <id> --operation <id> [--connection-file <path>] [--json]',
    description: 'Consulta bancos gerenciados (PostgreSQL, MariaDB, ClickHouse, Key Value, Cache e Queue) e gerencia suas conexoes e credenciais.',
    examples: ['zenifra database status --project proj_1', 'zenifra database connection --project proj_1', 'zenifra database credentials rotate --project proj_1 --wait'],
    output: 'Zenifra CLI - database',
    notes: ['O comando identifica o tipo do banco pelo projeto. Projetos HTTP e Jobs nao sao bancos.', 'A credencial completa aparece somente na criacao ou em uma renovacao.'],
  },
  {
    command: 'database status',
    usage: 'zenifra database status --project <id> [--json]',
    description: 'Mostra o estado do banco: status, plano, instancias e capacidade; para Key Value, Cache e Queue, tambem perfil, versao e persistencia.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra database status --project proj_1'],
    output: 'Campo       Valor\n----------  ----------\nTipo        PostgreSQL\nStatus      running\nPlano       db-basic\nInstancias  2 de 2 prontas',
  },
  {
    command: 'database connection',
    usage: 'zenifra database connection --project <id> [--json]',
    description: 'Mostra os dados de conexao do banco sem revelar a credencial.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra database connection --project proj_1'],
    output: 'Campo    Valor\n-------  ---------------------------------------------------\nHost     db.example.test\nPorta    5432\nUsuario  app\nConexao  postgresql://app:********@db.example.test:5432/app',
    notes: ['Use a credencial recebida na criacao ou em uma renovacao concluida.'],
  },
  {
    command: 'database credentials',
    usage: 'zenifra database credentials\n  zenifra database credentials rotate --project <id> [--wait] [--idempotency-key <key>] [--interval <seconds>] [--timeout <seconds>] [--connection-file <path>] [--json]\n  zenifra database credentials status --project <id> --operation <id> [--connection-file <path>] [--json]',
    description: 'Agrupa comandos de renovacao e acompanhamento de credenciais de bancos.',
    examples: ['zenifra database credentials rotate --project proj_1', 'zenifra database credentials status --project proj_1 --operation operation_1'],
    output: 'Zenifra CLI - database credentials',
  },
  {
    command: 'database credentials rotate',
    usage: 'zenifra database credentials rotate --project <id> [--wait] [--idempotency-key <key>] [--interval <seconds>] [--timeout <seconds>] [--connection-file <path>] [--json]',
    description: 'Renova a credencial do banco. PostgreSQL, MariaDB e ClickHouse mostram a nova senha uma unica vez, e o comando espera quando a troca demora; Key Value, Cache e Queue retornam uma operacao acompanhavel.',
    flags: ['--project <id>           ID do projeto.', '--wait                   Key Value, Cache e Queue: aguarda a conclusao.', '--idempotency-key <key>  Key Value, Cache e Queue: chave para repetir a mesma solicitacao.', '--interval <seconds>     Intervalo entre as consultas durante a espera. Padrao: 2.', '--timeout <seconds>      Tempo maximo de espera. Padrao: 900.', '--connection-file <path> Salva a conexao com a nova credencial em arquivo privado (modo 600).', '--json                   Imprime a resposta em JSON.'],
    examples: ['zenifra database credentials rotate --project proj_1', 'zenifra database credentials rotate --project proj_1 --connection-file ./db.env', 'zenifra database credentials rotate --project proj_1 --wait --timeout 120'],
    output: 'Credencial renovada. Guarde a nova senha agora: ela nao sera exibida novamente.\nSenha: <nova-senha>',
    notes: ['Aplicacoes que usam a senha antiga precisam receber a nova.', 'O CLI nao grava a senha no perfil nem em log.'],
  },
  {
    command: 'database credentials status',
    usage: 'zenifra database credentials status --project <id> --operation <id> [--connection-file <path>] [--json]',
    description: 'Consulta o estado de uma renovacao de credencial. Em PostgreSQL, MariaDB e ClickHouse, mostra a nova senha uma unica vez quando a troca termina.',
    flags: ['--project <id>           ID do projeto.', '--operation <id>         ID da operacao.', '--connection-file <path> Salva a conexao concluida em arquivo privado.', '--json                   Imprime a resposta em JSON.'],
    examples: ['zenifra database credentials status --project proj_1 --operation rotation_123'],
    output: 'Operacao: rotation_123\nEstado: completed',
    notes: ['Em PostgreSQL, MariaDB e ClickHouse, a operacao aparece quando a troca demora, e a nova senha fica disponivel por 15 minutos.'],
  },
  {
    command: 'storage',
    usage: 'zenifra storage\n  zenifra storage status [--json]\n  zenifra storage create [--name <name>] [--json]\n  zenifra storage buckets [--json]\n  zenifra storage buckets create --bucket <name> [--json]\n  zenifra storage buckets delete --bucket <name> --yes [--json]\n  zenifra storage files --bucket <name> [--prefix <folder/>] [--continuation-token <token>] [--limit <n>] [--json]\n  zenifra storage files upload --bucket <name> --file <path> [--key <key>] [--content-type <type>] [--public] [--json]\n  zenifra storage files download --bucket <name> --key <key> [--output <path>] [--yes] [--json]\n  zenifra storage files delete --bucket <name> --key <key> --yes [--json]\n  zenifra storage files share --bucket <name> --key <key> [--json]\n  zenifra storage files info --bucket <name> --key <key> [--json]\n  zenifra storage files public --bucket <name> --key <key> --yes [--json]\n  zenifra storage files private --bucket <name> --key <key> [--json]\n  zenifra storage keys [--json]\n  zenifra storage keys create --name <name> [--buckets <a,b|*>] [--access <read|read_write|full>] [--allowed-ips <ip,cidr>] [--json]\n  zenifra storage keys revoke --access-key <id> --yes [--json]\n  zenifra storage usage [--month <YYYY-MM>] [--json]',
    description: 'Gerencia o Armazem, o armazenamento de objetos da organizacao: buckets, arquivos, chaves de acesso e consumo.',
    examples: ['zenifra storage status', 'zenifra storage buckets create --bucket fotos', 'zenifra storage files upload --bucket fotos --file ./logo.png', 'zenifra armazem usage'],
    output: 'Zenifra CLI - storage',
    notes: [
      'O alias "zenifra armazem" aceita os mesmos subcomandos.',
      'O Armazem esta disponivel para todas as organizacoes cobradas em reais (BRL). Limites padrao por organizacao: 10 buckets, 50 GB guardados e arquivos de ate 20 GB; precisa de mais, fale com o suporte.',
      'Endpoint: https://armazem.zenifra.com, regiao br-sp1. Os arquivos vao direto para o Armazem por links assinados, sem passar pela API.',
    ],
  },
  {
    command: 'storage status',
    usage: 'zenifra storage status [--json]',
    description: 'Mostra se o Armazem esta disponivel para a organizacao e os dados do Armazem criado.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra storage status', 'zenifra armazem status --json'],
    output: 'Campo     Valor\n--------  ----------------------------\nID        6650f1c2a1b2c3d4e5f60718\nNome      Armazem\nStatus    running\nRegiao    br-sp1\nEndpoint  https://armazem.zenifra.com',
    jsonOutput: '{"available":true,"service":{"id":"6650f1c2a1b2c3d4e5f60718","name":"Armazem","status":"running","region":"br-sp1","endpoint":"https://armazem.zenifra.com"}}',
  },
  {
    command: 'storage create',
    usage: 'zenifra storage create [--name <name>] [--json]',
    description: 'Cria o Armazem da organizacao ou devolve o existente. Cada organizacao tem um unico Armazem.',
    flags: ['--name <name>  Nome do Armazem, ate 60 caracteres. Padrao: Armazem.', '--json         Imprime a resposta em JSON.'],
    examples: ['zenifra storage create', 'zenifra storage create --name "Arquivos da equipe"'],
    output: 'Armazem pronto: 6650f1c2a1b2c3d4e5f60718\nEndpoint: https://armazem.zenifra.com (regiao br-sp1)',
    jsonOutput: '{"id":"6650f1c2a1b2c3d4e5f60718","name":"Armazem","status":"running","region":"br-sp1","endpoint":"https://armazem.zenifra.com"}',
    notes: ['Disponivel para todas as organizacoes cobradas em reais (BRL).'],
  },
  {
    command: 'storage buckets',
    usage: 'zenifra storage buckets [--json]\n  zenifra storage buckets create --bucket <name> [--json]\n  zenifra storage buckets delete --bucket <name> --yes [--json]',
    description: 'Lista os buckets do Armazem com tamanho, quantidade de arquivos e datas.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra storage buckets', 'zenifra storage buckets create --bucket fotos', 'zenifra storage buckets delete --bucket fotos --yes'],
    output: 'Bucket  Tamanho  Arquivos  Criado em                 Atualizado em\nfotos   1.5 MB   12        2026-10-01T12:00:00.000Z  2026-10-20T08:00:00.000Z',
    jsonOutput: '[{"name":"fotos","size_bytes":1572864,"objects":12,"created_at":"2026-10-01T12:00:00.000Z","last_updated_at":"2026-10-20T08:00:00.000Z"}]',
  },
  {
    command: 'storage buckets create',
    usage: 'zenifra storage buckets create --bucket <name> [--json]',
    description: 'Cria um bucket no Armazem.',
    flags: ['--bucket <name>  Nome do bucket: 3 a 63 caracteres, letras minusculas, numeros e hifen. Buckets sao sempre privados.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage buckets create --bucket fotos'],
    output: 'Bucket criado: fotos',
    jsonOutput: '{"name":"fotos"}',
  },
  {
    command: 'storage buckets delete',
    usage: 'zenifra storage buckets delete --bucket <name> --yes [--json]',
    description: 'Remove um bucket vazio.',
    flags: ['--bucket <name>  Nome do bucket.', '--yes            Confirma a remocao.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage buckets delete --bucket fotos --yes'],
    output: 'Bucket removido: fotos',
    jsonOutput: '{"name":"fotos","status":"deleted"}',
    notes: ['Um bucket com arquivos so pode ser removido pelo console, com codigo de verificacao. Pelo CLI, apague os arquivos antes ou use o console.'],
  },
  {
    command: 'storage files',
    usage: 'zenifra storage files --bucket <name> [--prefix <folder/>] [--continuation-token <token>] [--limit <n>] [--json]\n  zenifra storage files upload --bucket <name> --file <path> [--key <key>] [--content-type <type>] [--public] [--json]\n  zenifra storage files download --bucket <name> --key <key> [--output <path>] [--yes] [--json]\n  zenifra storage files delete --bucket <name> --key <key> --yes [--json]\n  zenifra storage files share --bucket <name> --key <key> [--json]\n  zenifra storage files info --bucket <name> --key <key> [--json]\n  zenifra storage files public --bucket <name> --key <key> --yes [--json]\n  zenifra storage files private --bucket <name> --key <key> [--json]',
    description: 'Lista um nivel de pasta de um bucket: subpastas e arquivos.',
    flags: ['--bucket <name>               Nome do bucket.', '--prefix <folder/>            Pasta a listar, com barra no final. Padrao: raiz do bucket.', '--continuation-token <token>  Continua a listagem da pagina anterior.', '--limit <n>                   Itens por pagina, de 1 a 1000. Padrao: 200.', '--json                        Imprime a resposta em JSON.'],
    examples: ['zenifra storage files --bucket fotos', 'zenifra storage files --bucket fotos --prefix 2026/', 'zenifra storage files --bucket fotos --continuation-token <token>'],
    output: 'Tipo     Nome      Tamanho  Visibilidade  Enviado em\n-------  --------  -------  ------------  ------------------------\npasta    2026/     -        -             -\narquivo  logo.png  12 KB    privado       2026-10-20T08:00:00.000Z',
    jsonOutput: '{"bucket":"fotos","prefix":"","folders":[{"prefix":"2026/","name":"2026"}],"objects":[{"key":"logo.png","name":"logo.png","size_bytes":12288,"uploaded_at":"2026-10-20T08:00:00.000Z","etag":"9b2cf535f27731c974343645a3985328","public":false}],"next_continuation_token":null}',
    notes: ['Quando houver mais itens, o comando mostra o --continuation-token da proxima pagina.'],
  },
  {
    command: 'storage files upload',
    usage: 'zenifra storage files upload --bucket <name> --file <path> [--key <key>] [--content-type <type>] [--public] [--json]',
    description: 'Envia um arquivo local para o bucket direto ao Armazem, em streaming, sem carregar o arquivo inteiro na memoria.',
    flags: ['--bucket <name>        Nome do bucket.', '--file <path>          Arquivo local a enviar. Ate 20 GiB.', '--key <key>            Caminho no bucket. Padrao: nome do arquivo. Terminado em "/", o nome do arquivo e acrescentado.', '--content-type <type>  Tipo do conteudo. Padrao: deduzido da extensao ou application/octet-stream.', '--public               Torna o arquivo publico depois do envio. Sem esta opcao, o arquivo fica privado.', '--json                 Imprime a resposta em JSON.'],
    examples: ['zenifra storage files upload --bucket fotos --file ./logo.png', 'zenifra storage files upload --bucket site --file ./banner.jpg --public', 'zenifra storage files upload --bucket backups --file ./dump.sql.gz --key 2026/10/'],
    output: 'Arquivo enviado: fotos/logo.png (12 KB)',
    jsonOutput: '{"bucket":"fotos","key":"logo.png","size_bytes":12288,"content_type":"image/png"}',
    notes: ['O link de envio vale 15 minutos para iniciar o envio e aceita exatamente o tamanho informado.', 'Todo arquivo enviado e privado. Com --public, o arquivo ganha um endereco publico fixo em https://<bucket>.armazem.zenifra.com/<arquivo>.'],
  },
  {
    command: 'storage files download',
    usage: 'zenifra storage files download --bucket <name> --key <key> [--output <path>] [--yes] [--json]',
    description: 'Baixa um arquivo do bucket direto do Armazem, gravando em disco em streaming.',
    flags: ['--bucket <name>  Nome do bucket.', '--key <key>      Caminho do arquivo no bucket.', '--output <path>  Arquivo de destino. Padrao: nome do arquivo no diretorio atual.', '--yes            Substitui o arquivo de destino se ele ja existir.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage files download --bucket fotos --key logo.png', 'zenifra storage files download --bucket backups --key 2026/10/dump.sql.gz --output /tmp/dump.sql.gz'],
    output: 'Arquivo baixado: ./logo.png (12 KB)',
    jsonOutput: '{"bucket":"fotos","key":"logo.png","output":"logo.png","size_bytes":12288}',
  },
  {
    command: 'storage files delete',
    usage: 'zenifra storage files delete --bucket <name> --key <key> --yes [--json]',
    description: 'Apaga um arquivo do bucket.',
    flags: ['--bucket <name>  Nome do bucket.', '--key <key>      Caminho do arquivo no bucket.', '--yes            Confirma a exclusao.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage files delete --bucket fotos --key logo.png --yes'],
    output: 'Arquivo apagado: fotos/logo.png',
    jsonOutput: '{"bucket":"fotos","key":"logo.png","deleted":true}',
  },
  {
    command: 'storage files share',
    usage: 'zenifra storage files share --bucket <name> --key <key> [--json]',
    description: 'Gera um link de download do arquivo, valido por 7 dias, para copiar e compartilhar.',
    flags: ['--bucket <name>  Nome do bucket.', '--key <key>      Caminho do arquivo no bucket.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage files share --bucket fotos --key logo.png'],
    output: 'Link de compartilhamento (valido ate 2026-10-31T12:00:00.000Z):\nhttps://fotos.armazem.zenifra.com/logo.png?X-Amz-Expires=604800&...',
    jsonOutput: '{"method":"GET","url":"https://fotos.armazem.zenifra.com/logo.png?X-Amz-Expires=604800","headers":{},"expires_at":"2026-10-31T12:00:00.000Z"}',
    notes: ['Qualquer pessoa com o link consegue baixar o arquivo ate ele expirar.'],
  },
  {
    command: 'storage files info',
    usage: 'zenifra storage files info --bucket <name> --key <key> [--json]',
    description: 'Mostra tamanho, tipo, data de envio, etag, visibilidade, endereco publico e metadados de um arquivo.',
    flags: ['--bucket <name>  Nome do bucket.', '--key <key>      Caminho do arquivo no bucket.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage files info --bucket fotos --key logo.png'],
    output: 'Campo       Valor\n----------  ------------------------\nArquivo     logo.png\nTamanho     12 KB\nTipo        image/png\nEnviado em  2026-10-20T08:00:00.000Z',
    jsonOutput: '{"key":"logo.png","name":"logo.png","size_bytes":12288,"content_type":"image/png","uploaded_at":"2026-10-20T08:00:00.000Z","etag":"9b2cf535f27731c974343645a3985328","metadata":{},"visibility":"private","public_url":null}',
  },
  {
    command: 'storage files public',
    usage: 'zenifra storage files public --bucket <name> --key <key> --yes [--json]',
    description: 'Torna um arquivo publico: qualquer pessoa com o endereco consegue ver o arquivo, sem chave.',
    flags: ['--bucket <name>  Nome do bucket.', '--key <key>      Caminho do arquivo no bucket.', '--yes            Confirma que o arquivo ficara publico.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage files public --bucket site --key banner.jpg --yes'],
    output: 'Arquivo publico: https://site.armazem.zenifra.com/banner.jpg',
    jsonOutput: '{"key":"banner.jpg","name":"banner.jpg","size_bytes":12288,"content_type":"image/jpeg","uploaded_at":"2026-10-20T08:00:00.000Z","etag":"9b2cf535f27731c974343645a3985328","metadata":{},"visibility":"public","public_url":"https://site.armazem.zenifra.com/banner.jpg"}',
    notes: ['Buckets e a lista de arquivos continuam privados. Volte o arquivo para privado a qualquer momento com "zenifra storage files private".', 'Enviar de novo um arquivo com o mesmo nome deixa o arquivo privado.'],
  },
  {
    command: 'storage files private',
    usage: 'zenifra storage files private --bucket <name> --key <key> [--json]',
    description: 'Torna um arquivo privado de novo. O endereco publico para de funcionar na hora.',
    flags: ['--bucket <name>  Nome do bucket.', '--key <key>      Caminho do arquivo no bucket.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra storage files private --bucket site --key banner.jpg'],
    output: 'Arquivo privado: site/banner.jpg',
    jsonOutput: '{"key":"banner.jpg","name":"banner.jpg","size_bytes":12288,"content_type":"image/jpeg","uploaded_at":"2026-10-20T08:00:00.000Z","etag":"9b2cf535f27731c974343645a3985328","metadata":{},"visibility":"private","public_url":null}',
  },
  {
    command: 'storage keys',
    usage: 'zenifra storage keys [--json]\n  zenifra storage keys create --name <name> [--buckets <a,b|*>] [--access <read|read_write|full>] [--allowed-ips <ip,cidr>] [--json]\n  zenifra storage keys revoke --access-key <id> --yes [--json]',
    description: 'Lista as chaves de acesso do Armazem, sem o segredo.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra storage keys', 'zenifra storage keys create --name deploy --buckets fotos --access read_write', 'zenifra storage keys revoke --access-key ZNKEXAMPLE0123 --yes'],
    output: 'ID              Nome    Buckets  Acesso      IPs permitidos  Criada em\nZNKEXAMPLE0123  deploy  fotos    read_write  qualquer        2026-10-20T08:00:00.000Z',
    jsonOutput: '[{"access_key_id":"ZNKEXAMPLE0123","name":"deploy","created_at":"2026-10-20T08:00:00.000Z","allowed_ips":[],"buckets":["fotos"],"access":"read_write"}]',
  },
  {
    command: 'storage keys create',
    usage: 'zenifra storage keys create --name <name> [--buckets <a,b|*>] [--access <read|read_write|full>] [--allowed-ips <ip,cidr>] [--json]',
    description: 'Cria uma chave de acesso do Armazem. O segredo aparece somente nesta resposta.',
    flags: ['--name <name>           Nome da chave, 1 a 64 caracteres.', '--buckets <a,b|*>       Buckets liberados, separados por virgula, ate 10. Padrao: * (todos).', '--access <level>        read, read_write ou full. Padrao: full.', '--allowed-ips <ip,cidr> IPs ou redes IPv4/IPv6 autorizados, separados por virgula, ate 20. Padrao: qualquer IP.', '--json                  Imprime a resposta em JSON, incluindo o segredo.'],
    examples: ['zenifra storage keys create --name deploy', 'zenifra storage keys create --name leitura-site --buckets site,assets --access read --allowed-ips 203.0.113.7,198.51.100.0/24'],
    output: 'Chave de acesso criada. Guarde o segredo agora: ele nao sera exibido novamente.\nID da chave  ZNKEXAMPLE0123\nSegredo      <segredo>\nEndpoint     https://armazem.zenifra.com\nRegiao       br-sp1',
    jsonOutput: '{"access_key_id":"ZNKEXAMPLE0123","name":"deploy","created_at":"2026-10-20T08:00:00.000Z","allowed_ips":[],"buckets":["*"],"access":"full","secret_access_key":"<segredo>"}',
    notes: ['O CLI nao grava o segredo em arquivo nem em log. Guarde em um cofre de segredos.', 'A chave so pode receber o acesso que voce mesmo tem nos buckets escolhidos.'],
  },
  {
    command: 'storage keys revoke',
    usage: 'zenifra storage keys revoke --access-key <id> --yes [--json]',
    description: 'Revoga uma chave de acesso. Aplicacoes que usam a chave perdem o acesso.',
    flags: ['--access-key <id>  ID da chave de acesso.', '--yes              Confirma a revogacao.', '--json             Imprime a resposta em JSON.'],
    examples: ['zenifra storage keys revoke --access-key ZNKEXAMPLE0123 --yes'],
    output: 'Chave revogada: ZNKEXAMPLE0123',
    jsonOutput: '{"access_key_id":"ZNKEXAMPLE0123","revoked":true}',
  },
  {
    command: 'storage usage',
    usage: 'zenifra storage usage [--month <YYYY-MM>] [--json]',
    description: 'Mostra o consumo do Armazem no mes atual ou em um dos 12 meses anteriores.',
    flags: ['--month <YYYY-MM>  Mes fechado a consultar. Padrao: mes atual ate agora.', '--json             Imprime a resposta em JSON (valores em centavos).'],
    examples: ['zenifra storage usage', 'zenifra storage usage --month 2026-09'],
    output: 'Periodo: 2026-10-01T00:00:00.000Z ate 2026-10-24T12:00:00.000Z (em aberto)\nEstimado: R$ 1,25 | Ja debitado: R$ 0,90',
    jsonOutput: '{"period_start":"2026-10-01T00:00:00.000Z","period_end":"2026-10-24T12:00:00.000Z","closed":false,"estimated_amount":125,"charged_amount":90,"currency":"brl","amounts":{"storage":100,"requests":20,"egress":5},"buckets":[]}',
    notes: ['A franquia mensal inclui 5 GB de armazenamento e uma cota de requisicoes; o comando mostra quanto dela ja foi usado.'],
  },
  {
    command: 'vm',
    usage: 'zenifra vm\n  zenifra vm plans [--json]\n  zenifra vm images [--json]\n  zenifra vm create --name <name> --plan <vm-plan> [--image <id>] [--ssh-key-file <file>] [--json]\n  zenifra vm list [--page <n>] [--limit <n>] [--json]\n  zenifra vm status|start|stop|restart --project <id> [--json]\n  zenifra vm delete --project <id> --yes [--json]',
    description: 'Gerencia as maquinas virtuais da organizacao: cria, lista, mostra, liga, desliga e apaga.',
    examples: ['zenifra vm plans', 'zenifra vm images', 'zenifra vm create --name minha-vm --plan 2vcpu-4gib --image ubuntu-24.04 --ssh-key-file ~/.ssh/id_ed25519.pub', 'zenifra vm list', 'zenifra vm status --project proj_1'],
    output: 'Zenifra CLI - vm',
    notes: [
      'Se a criacao direta ainda nao estiver liberada para a organizacao, a VM nasce junto com o agente de IA: no console, ao criar o agente, marque "Criar VM para utilizacao com Docker".',
      'A VM tem acesso so interno: o agente e os apps da organizacao chegam nela pelas Conexoes, pelo endereco interno.',
      'Apagar, parar ou retomar o agente faz o mesmo com a VM dele.',
      'Console no navegador, tela da maquina e reinstalacao ficam no console.',
    ],
  },
  {
    command: 'vm create',
    usage: 'zenifra vm create --name <name> --plan <vm-plan> [--image <id>] [--ssh-key <key>|--ssh-key-file <file>]... [--storage <ephemeral|local|replicated>] [--disk <GiB>] [--payment-mode <hourly|monthly|yearly>] [--description <text>] [--org <id>] [--idempotency-key <key>] [--json]',
    description: 'Cria uma maquina virtual na organizacao ativa.',
    flags: [
      '--name <name>              Nome da VM: ate 32 letras minusculas, numeros e hifens.',
      '--plan <vm-plan>           Plano de VM (veja "zenifra vm plans"), ex.: 2vcpu-4gib.',
      '--image <id>               Imagem (veja "zenifra vm images"). Padrao: a imagem marcada como padrao.',
      '--ssh-key <key>            Chave SSH publica (ssh-ed25519 AAAA...). Pode repetir.',
      '--ssh-key-file <file>      Arquivo .pub com uma ou mais chaves publicas. Pode repetir.',
      '--storage <kind>           Disco: ephemeral (temporario, apagado ao desligar), local (um servidor) ou replicated (tres copias). Padrao: local.',
      '--disk <GiB>               Tamanho do disco, inteiro, de 20 a 1024 GiB. Padrao: o tamanho padrao do plano.',
      '--payment-mode <mode>      hourly, monthly ou yearly. Padrao: hourly.',
      '--description <text>       Descricao da VM.',
      '--org <id>                 Usa uma organizacao especifica com sessao de usuario.',
      '--idempotency-key <key>    Chave para repetir o pedido sem criar outra VM. Padrao: gerada pelo CLI.',
      '--json                     Imprime a resposta da API em JSON, com a senha do console.',
    ],
    examples: [
      'zenifra vm create --name minha-vm --plan 2vcpu-4gib --image ubuntu-24.04 --ssh-key-file ~/.ssh/id_ed25519.pub',
      'zenifra vm create --name desktop --plan 2vcpu-4gib --image ubuntu-24.04-desktop --ssh-key-file ~/.ssh/id_ed25519.pub --storage ephemeral --disk 20',
    ],
    output: 'VM criada: proj_1 (minha-vm), status creating.\nPlano: 2vcpu-4gib | Imagem: ubuntu-24.04 | Pagamento: hourly\nUsuario: ubuntu\n\nSenha do console: ****************\nATENCAO: esta senha aparece somente agora. Guarde-a agora em um cofre de senhas: o CLI nao a grava em lugar nenhum e ela nao sera mostrada de novo (para trocar, gere outra no console).',
    notes: [
      'A senha do console aparece uma unica vez, nesta resposta. O CLI nao grava a senha nem a chave em disco.',
      'Pelo menos uma chave SSH publica e obrigatoria.',
      'O Claude Code nao e criado aqui: ele fica em Agentes (console: Agentes > Criar agente > Claude Code).',
      'Se a conexao cair no meio do pedido, repita o mesmo comando com a --idempotency-key mostrada no erro para nao criar duas VMs.',
      'Se a criacao direta ainda nao estiver liberada para a organizacao, a VM nasce junto com o agente de IA no console.',
      'Nenhum plano inclui disco: o disco e cobrado a parte, inteiro, por GB.',
    ],
  },
  {
    command: 'vm images',
    usage: 'zenifra vm images [--json]',
    description: 'Lista as imagens de sistema disponiveis para criar uma VM. Nao exige login.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra vm images', 'zenifra vm images --json'],
    output: 'Imagem                    Sistema                         Usuario  Memoria minima  Inclui               Padrao\n------------------------  ------------------------------  -------  --------------  -------------------  ------\nubuntu-24.04              Ubuntu 24.04 LTS                ubuntu   -               -                    sim\nubuntu-24.04-desktop      Ubuntu Desktop 24.04 LTS (XFCE) ubuntu   4 GiB           desktop',
    jsonOutput: '[{"id":"ubuntu-24.04","name":"Ubuntu","version":"24.04 LTS","default_user":"ubuntu","default":true}]',
  },
  {
    command: 'vm list',
    usage: 'zenifra vm list [--page <n>] [--limit <n>] [--json]',
    description: 'Lista as maquinas virtuais da organizacao.',
    flags: ['--page <n>   Pagina. Padrao: 1.', '--limit <n>  Itens por pagina. Padrao: 15.', '--json       Imprime a resposta em JSON.'],
    examples: ['zenifra vm list', 'zenifra vm list --page 2 --limit 5'],
    output: 'ID      Nome               Status   Plano       Tipo\n------  -----------------  -------  ----------  ----\nproj_1  meu-agente-docker  running  1vcpu-2gib  vm',
    jsonOutput: '{"projects":[{"id":"proj_1","name":"meu-agente-docker","status":"running","plan":"1vcpu-2gib","type_project":"vm"}],"pagination":{"page":1,"pages":1,"total":1}}',
  },
  {
    command: 'vm status',
    usage: 'zenifra vm status --project <id> [--json]',
    description: 'Mostra o estado, o endereco interno, o disco e o trafego da maquina virtual.',
    flags: ['--project <id>  ID da VM.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra vm status --project proj_1'],
    output: 'Campo              Valor\n-----------------  ----------------------------------------\nID                 proj_1\nNome               meu-agente-docker\nStatus             running\nPlano              1vcpu-2gib\nImagem             ubuntu-24.04\nUsuario            dev\nEndereco interno   meu-agente-docker.org_1.zenifra.local\nDisco              20 GiB\nVelocidade         100 Mbps de download e 50 Mbps de upload\nTrafego (2026-12)  1.5 GB de 200 GB',
    notes: ['O endereco interno aparece como "-" ate a primeira Conexao com a VM.'],
  },
  {
    command: 'vm start',
    usage: 'zenifra vm start --project <id> [--json]',
    description: 'Liga a maquina virtual.',
    flags: ['--project <id>  ID da VM.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra vm start --project proj_1'],
    output: 'VM proj_1: running',
  },
  {
    command: 'vm stop',
    usage: 'zenifra vm stop --project <id> [--json]',
    description: 'Desliga a maquina virtual.',
    flags: ['--project <id>  ID da VM.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra vm stop --project proj_1'],
    output: 'VM proj_1: stopped',
  },
  {
    command: 'vm restart',
    usage: 'zenifra vm restart --project <id> [--json]',
    description: 'Reinicia a maquina virtual.',
    flags: ['--project <id>  ID da VM.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra vm restart --project proj_1'],
    output: 'VM proj_1: running',
  },
  {
    command: 'vm delete',
    usage: 'zenifra vm delete --project <id> --yes [--json]',
    description: 'Apaga a maquina virtual e o disco dela. A acao nao pode ser desfeita.',
    flags: ['--project <id>  ID da VM.', '--yes           Confirma a exclusao.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra vm delete --project proj_1 --yes'],
    output: 'Exclusao da VM solicitada: proj_1',
    notes: ['Apagar o agente tambem apaga a VM dele.'],
  },
  {
    command: 'vm plans',
    usage: 'zenifra vm plans [--json]',
    description: 'Lista os planos de maquina virtual com recursos e precos. Nao exige login.',
    flags: ['--json  Imprime a resposta em JSON.'],
    examples: ['zenifra vm plans', 'zenifra vm plans --json'],
    output: 'Plano       Nome          vCPU  Memoria  Download/Upload  Trafego/mes  Hora     Mes       Ano\n----------  ------------  ----  -------  ---------------  -----------  -------  --------  ---------\n1vcpu-1gib  VM Essencial  1     1 GiB    50/25 Mbps       50 GiB       R$ 0,06  R$ 34,90  R$ 383,90\n\nNenhum plano inclui disco: o disco e cobrado a parte, inteiro, por GB (de 20 a 1024 GiB).',
    jsonOutput: '[{"plan":"1vcpu-1gib","display_name":"VM Essencial","prices":{"hourly":6,"monthly":3490,"yearly":38390},"permissions":{"cpu":1,"memory_gib":1,"bandwidth_mbps":50,"upload_mbps":25,"transfer_gib":50,"type_product":"vm"},"disk":{"min_gib":20,"default_gib":20,"max_gib":1024}}]',
    notes: ['No anual voce paga 11 meses e leva 12.'],
  },
  {
    command: 'projects',
    usage: 'zenifra projects [--json] [--org <id>] [--type <http|postgresql|mariadb|clickhouse|key-value|cache|queue|job|vm>] [--page <n>] [--limit <n>]',
    description: 'Lista projetos da organizacao ativa ou da API key.',
    flags: ['--json       Imprime a resposta em JSON.', '--org <id>   Usa uma organizacao especifica com sessao de usuario.', '--type <type> Filtra por tipo de projeto.', '--page <n>   Pagina. Padrao: 1.', '--limit <n>  Itens por pagina. Padrao: 15.'],
    examples: ['zenifra projects --type http --page 1 --limit 15', 'zenifra projects --json'],
    output: 'ID                        Nome     Status   Plano   Tipo\n507f1f77bcf86cd799439012  api-web  running  free    http',
    jsonOutput: '{"projects":[{"id":"507f1f77bcf86cd799439012","name":"api-web","status":"running","type_project":"http"}],"pagination":{"page":1,"limit":15,"total":1,"pages":1}}',
  },
  {
    command: 'create project',
    usage: 'zenifra create project\n  zenifra create project --name <name> --plan <plan> [--payment-mode <mode>] --config <json|@file> [--description <text>] [--idempotency-key <key>] [--org <id>] [--json]',
    description: 'Cria um projeto via wizard interativo ou via payload de configuracao JSON.',
    flags: ['--name <name>             Nome do projeto.', '--plan <plan>             Plano do projeto.', '--payment-mode <mode>     Opcional para Jobs; demais tipos seguem a validacao do catalogo.', '--config <json|@file>     JSON inline ou arquivo.', '--description <text>      Descricao opcional.', '--idempotency-key <key>   Chave para repetir a mesma criacao com seguranca.', '--json                    Imprime a resposta em JSON.'],
    examples: ['zenifra create project', 'zenifra create project --name api-web --plan free --payment-mode hourly --config @examples/http-project.json'],
    output: 'Campo    Valor\n-------  --------------------------------------\nProjeto  507f1f77bcf86cd799439012\nDominio  https://api-web.clients.zenifra.com',
    jsonOutput: '{"status":"success","data":{"project_id":"507f1f77bcf86cd799439012","domain":"api-web.clients.zenifra.com"}}',
    notes: ['Sem flags de criacao, a CLI abre um wizard guiado com docs, exemplos e indicacao de campos obrigatorios.'],
  },
  {
    command: 'project',
    usage: 'zenifra project\n  zenifra project info --project <id> [--json]\n  zenifra project source --project <id> [--json]\n  zenifra project source branches --project <id> [--json]\n  zenifra project source deploy-settings set --project <id> --mode <manual|branch|tag|release> [--tag-pattern <pattern>] [--include-prereleases <true|false>] [--json]\n  zenifra project stop --project <id> [--json]\n  zenifra project resume --project <id> [--json]\n  zenifra project delete --project <id> --yes [--json]\n  zenifra project url --project <id> [--json]\n  zenifra project logs --project <id> [--instance <id>] [--json]\n  zenifra project runs --project <id> [--page <n>] [--limit <n>] [--json]\n  zenifra project runs cancel --project <id> --run <id> [--json]\n  zenifra project runs logs --project <id> --run <id> [--json]\n  zenifra project metrics --project <id> [--instance <id>] [--json]\n  zenifra project metrics capabilities --project <id> [--json]\n  zenifra project healthcheck get --project <id> [--json]\n  zenifra project healthcheck set --project <id> --path /health [--json]\n  zenifra project healthcheck disable --project <id> [--json]\n  zenifra project healthcheck failures --project <id> [--page <n>] [--limit <n>] [--json]\n  zenifra project network --project <id> [--view <summary|status-codes|routes|user-agents|request-events|source-ips>] [--json]\n  zenifra project image set --project <id> --image <image> [--json]\n  zenifra project exposure set --project <id> --exposure <public|private> [--json]\n  zenifra project envs --project <id> [--json] [--show-values]\n  zenifra project env add --project <id> --name <name> --value <value> [--json]\n  zenifra project env update --project <id> --name <name> --value <value> [--json]\n  zenifra project env remove --project <id> --name <name> [--json]\n  zenifra project autoscaling --project <id> [--json]\n  zenifra project autoscaling set --project <id> --min <n> --max <n> [--cpu <percent>] [--memory <percent>] [--json]\n  zenifra project autoscaling disable --project <id> [--json]\n  zenifra project autoscaling events --project <id> [--direction <scale_up|scale_down>] [--from <iso>] [--to <iso>] [--page <n>] [--limit <n>] [--json]\n  zenifra project billing usage --project <id> [--from <iso>] [--to <iso>] [--page <n>] [--limit <n>] [--json]\n  zenifra project instances --project <id> [--json]\n  zenifra project instances set --project <id> --count <n> [--json]',
    description: 'Agrupa comandos operacionais e de introspecao sobre um projeto especifico.',
    examples: ['zenifra project', 'zenifra project info --project proj_1', 'zenifra project source --project proj_1', 'zenifra project env add --project proj_1 --name NODE_ENV --value production'],
    output: 'Zenifra CLI - project',
    notes: ['Use "zenifra help project <subcomando>" para detalhes de info, stop, resume, delete, url, logs, runs, cancelamento, metrics, capabilities, network, image, github, source, exposure, autoscaling, billing, envs e instances.'],
  },
  {
    command: 'project source',
    usage: 'zenifra project source --project <id> [--json]\n  zenifra project source branches --project <id> [--json]\n  zenifra project source deploy-settings set --project <id> --mode <manual|branch|tag|release> [--tag-pattern <pattern>] [--include-prereleases <true|false>] [--json]',
    description: 'Consulta a origem Git generica de um projeto, lista branches ou altera seu modo de deploy.',
    examples: ['zenifra project source --project proj_1', 'zenifra project source branches --project proj_1'],
    output: 'Zenifra CLI - project source',
    notes: ['Use project github para ler ou alterar configuracoes GitHub legadas.'],
  },
  {
    command: 'project source branches',
    usage: 'zenifra project source branches --project <id> [--json]',
    description: 'Lista branches disponiveis para a origem Git generica atual do projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project source branches --project proj_1'],
    output: 'Branch  Commit\nmain    abc123',
    jsonOutput: '{"status":"success","data":[{"name":"main","commit_sha":"<commit-sha>"}]}',
  },
  {
    command: 'project source deploy-settings',
    usage: 'zenifra project source deploy-settings set --project <id> --mode <manual|branch|tag|release> [--tag-pattern <pattern>] [--include-prereleases <true|false>] [--json]',
    description: 'Agrupa os modos de deploy da origem Git generica.',
    examples: ['zenifra project source deploy-settings set --project proj_1 --mode branch'],
    output: 'Zenifra CLI - project source deploy-settings',
  },
  {
    command: 'project source deploy-settings set',
    usage: 'zenifra project source deploy-settings set --project <id> --mode <manual|branch|tag|release> [--tag-pattern <pattern>] [--include-prereleases <true|false>] [--json]',
    description: 'Define e confirma o modo de deploy da origem Git Forgejo do projeto.',
    flags: [
      '--project <id>                      ID do projeto.',
      '--mode <manual|branch|tag|release>   Modo de deploy exclusivo.',
      '--tag-pattern <pattern>             Obrigatorio para tag e release; aceita * e ?.',
      '--include-prereleases <true|false>   Inclui prereleases somente no modo release. Padrao: false.',
      '--json                               Imprime a configuracao confirmada em JSON.',
    ],
    examples: [
      'zenifra project source deploy-settings set --project proj_1 --mode manual',
      'zenifra project source deploy-settings set --project proj_1 --mode branch',
      'zenifra project source deploy-settings set --project proj_1 --mode tag --tag-pattern "v*"',
      'zenifra project source deploy-settings set --project proj_1 --mode release --tag-pattern "v*" --include-prereleases true',
    ],
    output: 'Configuracao de deploy da origem Git confirmada: release (v*).',
    jsonOutput: '{"status":"success","data":{"source":{"connection_id":"connection-id","repository_id":"repository-id","branch":"main","auto_deploy":false,"version_deploy":{"enabled":true,"event":"release","tag_pattern":"v*","include_prereleases":true},"provider_id":"forgejo","repository_path":"equipe/aplicacao"},"build":{"runtime":"nodejs","version":"24","start_command":"npm start"},"source_revision":2}}',
    notes: [
      'Tag e release exigem --tag-pattern; prereleases so podem ser habilitadas para release.',
      'O comando preserva identidade, branch e configuracao de build da origem e confirma o resultado com uma nova leitura.',
      'A API substitui source e build juntos e nao oferece precondicao de revisao. Evite alterar a origem ao mesmo tempo por outro cliente.',
      'Para projetos com origem GitHub legada, use "zenifra project github deploy-settings set".',
    ],
  },
  {
    command: 'project github',
    usage: 'zenifra project github --project <id> [--json]',
    description: 'Mostra a configuracao GitHub publica e o modo atual de deploy do projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a configuracao publica em JSON.'],
    examples: ['zenifra project github --project proj_1', 'zenifra project github --project proj_1 --json'],
    output: 'Repositorio: example-team/sample-app\nBranch: main\nRuntime: nodejs@24\nModo de deploy: release\nPadrao de tags: v*\nIncluir prereleases: nao',
    jsonOutput: '{"repository_owner":"example-team","repository_name":"sample-app","branch":"main","runtime":"nodejs","version":"24","auto_deploy":false,"version_deploy":{"enabled":true,"event":"release","tag_pattern":"v*","include_prereleases":false}}',
    notes: ['A resposta mostra apenas campos publicos da configuracao do projeto.'],
  },
  {
    command: 'project github deploy-settings set',
    usage: 'zenifra project github deploy-settings set --project <id> --mode <manual|branch|tag|release> [--tag-pattern <pattern>] [--include-prereleases <true|false>] [--json]',
    description: 'Define um unico modo de deploy para o projeto com origem GitHub e confirma a configuracao salva.',
    flags: [
      '--project <id>                     ID do projeto.',
      '--mode <manual|branch|tag|release>  Modo de deploy exclusivo.',
      '--tag-pattern <pattern>             Padrao obrigatorio para tag e release. Aceita * e ?.',
      '--include-prereleases <true|false>  Inclui prereleases somente no modo release. Padrao: false.',
      '--json                             Imprime a configuracao confirmada em JSON.',
    ],
    examples: [
      'zenifra project github deploy-settings set --project proj_1 --mode manual',
      'zenifra project github deploy-settings set --project proj_1 --mode branch',
      'zenifra project github deploy-settings set --project proj_1 --mode tag --tag-pattern "v*"',
      'zenifra project github deploy-settings set --project proj_1 --mode release --tag-pattern "v*" --include-prereleases true',
    ],
    output: 'Configuracao de deploy GitHub confirmada: release (v*).',
    jsonOutput: '{"repository_owner":"example-team","repository_name":"sample-app","branch":"main","runtime":"nodejs","version":"24","auto_deploy":false,"version_deploy":{"enabled":true,"event":"release","tag_pattern":"v*","include_prereleases":true}}',
    notes: [
      'Tag e release exigem --tag-pattern explicito; prereleases so podem ser habilitadas no modo release.',
      'A configuracao salva e lida novamente antes de a CLI informar sucesso. O comando deploy manual continua disponivel.',
    ],
  },
  {
    command: 'project info',
    usage: 'zenifra project info --project <id> [--json]',
    description: 'Mostra dados principais de um projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project info --project 507f1f77bcf86cd799439012'],
    output: 'Nome: api-web\nStatus: running\nURL: https://api-web.clients.zenifra.com\nInstancias: 2',
    jsonOutput: '{"name":"api-web","status":"running","domain":"api-web.clients.zenifra.com","instances":2}',
  },
  {
    command: 'project stop',
    usage: 'zenifra project stop --project <id> [--json]',
    description: 'Para um projeto e mostra o estado confirmado em seguida.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime o estado confirmado em JSON.'],
    examples: ['zenifra project stop --project 507f1f77bcf86cd799439012'],
    output: 'Nome: api-web\nStatus: stopped',
    jsonOutput: '{"id":"507f1f77bcf86cd799439012","status":"stopped"}',
  },
  {
    command: 'project resume',
    usage: 'zenifra project resume --project <id> [--json]',
    description: 'Retoma um projeto e mostra o estado confirmado em seguida.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime o estado confirmado em JSON.'],
    examples: ['zenifra project resume --project 507f1f77bcf86cd799439012'],
    output: 'Nome: api-web\nStatus: running',
    jsonOutput: '{"id":"507f1f77bcf86cd799439012","status":"running"}',
  },
  {
    command: 'project delete',
    usage: 'zenifra project delete --project <id> --yes [--json]',
    description: 'Remove um projeto quando a confirmacao explicita e informada.',
    flags: ['--project <id>  ID do projeto.', '--yes           Confirma a remocao.', '--json          Imprime a resposta da API em JSON.'],
    examples: ['zenifra project delete --project 507f1f77bcf86cd799439012 --yes'],
    output: 'Projeto removido.',
    jsonOutput: '{"status":"success","message":"project removed"}',
    notes: ['Sem --yes, a CLI nao envia nenhuma solicitacao de remocao.'],
  },
  {
    command: 'project url',
    usage: 'zenifra project url --project <id> [--json]',
    description: 'Imprime a URL publica principal do projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Inclui dominio e custom domains em JSON.'],
    examples: ['zenifra project url --project 507f1f77bcf86cd799439012'],
    output: 'https://api-web.clients.zenifra.com',
    jsonOutput: '{"project_id":"507f1f77bcf86cd799439012","url":"https://api-web.clients.zenifra.com","domain":"api-web.clients.zenifra.com","custom_domains":[]}',
  },
  {
    command: 'project logs',
    usage: 'zenifra project logs --project <id> [--instance <id>] [--json]',
    description: 'Mostra snapshot dos logs de runtime do projeto.',
    flags: ['--project <id>   ID do projeto.', '--instance <id>  Filtra uma instancia.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra project logs --project 507f1f77bcf86cd799439012', 'zenifra project logs --project 507f1f77bcf86cd799439012 --instance web-1'],
    output: 'server started\nGET /health 200',
    jsonOutput: '"server started\\nGET /health 200"',
    notes: ['Nao faz streaming continuo; retorna o snapshot disponibilizado pela API.'],
  },
  {
    command: 'project runs',
    usage: 'zenifra project runs --project <id> [--page <n>] [--limit <n>] [--json]',
    description: 'Lista as execucoes de um Job agendado com o historico de cobranca.',
    flags: ['--project <id>  ID do projeto.', '--page <n>      Pagina. Padrao: 1.', '--limit <n>     Itens por pagina. Maximo: 50.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project runs --project 507f1f77bcf86cd799439012', 'zenifra project runs --project 507f1f77bcf86cd799439012 --page 2 --limit 20 --json'],
    output: 'ID      Status     Agendada                  Duracao  Minutos cobrados  Valor\nrun_1   succeeded  2026-09-01T12:00:00.000Z  70 s     2                 R$ 0,04',
    jsonOutput: '{"runs":[{"id":"run_1","status":"succeeded","duration_seconds":70,"billed_minutes":2,"plan":"job-basic","currency":"brl","amount":4}],"pagination":{"page":1,"limit":20,"total":1,"total_pages":1}}',
  },
  {
    command: 'project runs cancel',
    usage: 'zenifra project runs cancel --project <id> --run <id> [--json]',
    description: 'Cancela somente a execucao selecionada de um Job e cobra somente o tempo consumido.',
    flags: ['--project <id>  ID do projeto.', '--run <id>      ID publico da execucao.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project runs cancel --project 507f1f77bcf86cd799439012 --run run_1'],
    output: 'Execucao: cancelled',
    jsonOutput: '{"run":{"id":"run_1","status":"cancelled","billed_minutes":2}}',
    notes: [
      'Cancela somente a execucao informada; o cron do projeto continua agendando novas execucoes. Use "zenifra project stop --project <id>" para pausar o projeto e interromper execucoes futuras.',
      'O cancelamento aguarda ate 30 segundos pela finalizacao segura e pode forcar o encerramento depois desse periodo. Se a execucao nao puder ser cancelada com seguranca, aguarde que ela termine ou alcance o limite de tempo.',
    ],
  },
  {
    command: 'project runs logs',
    usage: 'zenifra project runs logs --project <id> --run <id> [--json]',
    description: 'Mostra os logs de uma execucao especifica de um Job agendado.',
    flags: ['--project <id>  ID do projeto.', '--run <id>      ID publico da execucao.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project runs logs --project 507f1f77bcf86cd799439012 --run run_1', 'zenifra project runs logs --project 507f1f77bcf86cd799439012 --run run_1 --json'],
    output: 'started\ncompleted',
    jsonOutput: '{"logs":"started\\ncompleted","truncated":false}',
    notes: ['Os logs pertencem a uma execucao identificada pelo ID publico retornado em project runs.'],
  },
  {
    command: 'project metrics',
    usage: 'zenifra project metrics --project <id> [--instance <id>] [--json]',
    description: 'Mostra metricas de recursos do projeto e, para Key Value, Cache e Queue, o snapshot do banco.',
    flags: ['--project <id>   ID do projeto.', '--instance <id>  Filtra uma instancia.', '--json           Imprime a resposta em JSON sem formatacao adicional.'],
    examples: ['zenifra project metrics --project 507f1f77bcf86cd799439012 --instance web-1', 'zenifra project metrics --project 507f1f77bcf86cd799439012 --instance instance-1'],
    output: 'Campo       Valor\n----------  ----------------\nPerfil      cache\nDisponibilidade  available\nMemoria usada    100 MB',
    jsonOutput: '{"instance":"instance-1","type":"valkey","availability":"available","valkey":{"schema_version":1,"profile":"cache","memory":{"used_bytes":104857600}}}',
    notes: [
      'Para Key Value, Cache e Queue, a saida legivel inclui recursos, capacidade, clientes, atividade, ciclo de vida de chaves, perfil e confiabilidade.',
      'Valores ausentes sao exibidos como indisponivel; zero continua sendo um valor valido.',
      'Use "zenifra project metrics capabilities --project <id>" para consultar o acesso e os grupos de metricas disponiveis.',
    ],
  },
  {
    command: 'project metrics capabilities',
    usage: 'zenifra project metrics capabilities --project <id> [--json]',
    description: 'Mostra os grupos de metricas e o nivel de acesso disponivel para o projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project metrics capabilities --project 507f1f77bcf86cd799439012'],
    output: 'Campo       Valor\n----------  ------------------------------------------------------------\nAcesso      snapshot\nAtualizacao 60 s\nHistorico   indisponivel',
    jsonOutput: '{"access":"snapshot","groups":["resources","capacity","clients","activity","key_lifecycle","profile","reliability"],"refresh_seconds":60,"history":null}',
    notes: ['A API permanece como fonte de autorizacao. A CLI nao mantem uma lista local de planos.'],
  },
  {
    command: 'project healthcheck',
    usage: 'zenifra project healthcheck\n  zenifra project healthcheck get --project <id> [--json]\n  zenifra project healthcheck set --project <id> --path /health [--json]\n  zenifra project healthcheck disable --project <id> [--json]\n  zenifra project healthcheck failures --project <id> [--page <n>] [--limit <n>] [--json]',
    description: 'Consulta e gerencia a verificacao de saude de um projeto HTTP.',
    examples: ['zenifra project healthcheck get --project 507f1f77bcf86cd799439012', 'zenifra project healthcheck failures --project 507f1f77bcf86cd799439012'],
    output: 'Zenifra CLI - project healthcheck',
    notes: ['Use "zenifra help project healthcheck <subcomando>" para detalhes de get, set, disable e failures.'],
  },
  {
    command: 'project healthcheck get',
    usage: 'zenifra project healthcheck get --project <id> [--json]',
    description: 'Mostra a configuracao e o estado atual da verificacao de saude do projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta publica em JSON.'],
    examples: ['zenifra project healthcheck get --project 507f1f77bcf86cd799439012'],
    output: 'Campo       Valor\n----------  ----------\nStatus      ativo\nRota        /health\nVerificacao configurada',
    jsonOutput: '{"available":true,"healthcheck":{"enabled":true,"path":"/health"},"interval_seconds":60,"retention_days":30}',
  },
  {
    command: 'project healthcheck set',
    usage: 'zenifra project healthcheck set --project <id> --path /health [--json]',
    description: 'Ativa a verificacao de saude do projeto usando a rota informada.',
    flags: ['--project <id>  ID do projeto.', '--path <path>   Rota HTTP absoluta da aplicacao.', '--json          Imprime a resposta publica em JSON.'],
    examples: ['zenifra project healthcheck set --project 507f1f77bcf86cd799439012 --path /health'],
    output: 'Verificacao de saude ativada.\nRota: /health',
    jsonOutput: '{"healthcheck":{"enabled":true,"path":"/health"},"interval_seconds":60,"retention_days":30}',
    notes: ['A rota deve comecar com / e nao pode conter host, query string ou fragmento.'],
  },
  {
    command: 'project healthcheck disable',
    usage: 'zenifra project healthcheck disable --project <id> [--json]',
    description: 'Desativa a verificacao de saude do projeto sem apagar a rota configurada.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta publica em JSON.'],
    examples: ['zenifra project healthcheck disable --project 507f1f77bcf86cd799439012'],
    output: 'Verificacao de saude desativada.',
    jsonOutput: '{"healthcheck":{"enabled":false,"path":"/health"},"interval_seconds":60,"retention_days":30}',
  },
  {
    command: 'project healthcheck failures',
    usage: 'zenifra project healthcheck failures --project <id> [--page <n>] [--limit <n>] [--json]',
    description: 'Lista as falhas publicas de verificacao de saude dos ultimos 30 dias.',
    flags: ['--project <id>  ID do projeto.', '--page <n>      Pagina. Padrao da API: 1.', '--limit <n>     Itens por pagina. Maximo: 100.', '--json          Imprime a resposta publica em JSON.'],
    examples: ['zenifra project healthcheck failures --project 507f1f77bcf86cd799439012', 'zenifra project healthcheck failures --project 507f1f77bcf86cd799439012 --page 2 --limit 10'],
    output: 'Quando                    Status\n2026-08-31T12:00:00.000Z  503',
    jsonOutput: '{"failures":[{"occurred_at":"2026-08-31T12:00:00.000Z","status_code":503}],"pagination":{"page":1,"limit":10,"total":1,"total_pages":1}}',
    notes: ['O historico e limitado aos 30 dias anteriores.'],
  },
  {
    command: 'project network',
    usage: 'zenifra project network --project <id> [--view <summary|status-codes|routes|user-agents|request-events|source-ips>] [--json]',
    description: 'Mostra analytics de rede para projetos HTTP.',
    flags: ['--project <id>  ID do projeto.', '--view <view>   Visao de rede. Padrao: summary.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project network --project 507f1f77bcf86cd799439012 --view summary'],
    output: '{"requests":120,"bytes_received":4096,"bytes_sent":8192}',
    jsonOutput: '{"requests":120,"bytes_received":4096,"bytes_sent":8192}',
  },
  {
    command: 'project image set',
    usage: 'zenifra project image set --project <id> --image <image> [--json]',
    description: 'Atualiza a imagem de deploy do projeto.',
    flags: ['--project <id>  ID do projeto.', '--image <image> Imagem completa.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project image set --project 507f1f77bcf86cd799439012 --image ghcr.io/zenifra/app:1.2.3'],
    output: 'Imagem atualizada com sucesso.',
    jsonOutput: '{"status":"success","message":"updated with success"}',
  },
  {
    command: 'project exposure set',
    usage: 'zenifra project exposure set --project <id> --exposure <public|private> [--json]',
    description: 'Altera se um projeto HTTP expoe rota publica e dominio.',
    flags: ['--project <id>    ID do projeto.', '--exposure <mode> Use public para criar rota publica ou private para remover exposicao.', '--json            Imprime a resposta em JSON.'],
    examples: ['zenifra project exposure set --project 507f1f77bcf86cd799439012 --exposure private', 'zenifra project exposure set --project 507f1f77bcf86cd799439012 --exposure public --json'],
    output: 'Campo      Valor\n---------  ----------------------------------\nExposicao  private\nDominio    -',
    jsonOutput: '{"status":"success","message":"project exposure updated with success","exposure":"private","custom_domains":[]}',
    notes: ['Ao mudar para private, a API remove a rota publica e dominios personalizados do projeto.'],
  },
  {
    command: 'project envs',
    usage: 'zenifra project envs --project <id> [--json] [--show-values]',
    description: 'Lista variaveis de ambiente do projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.', '--show-values   Mostra valores completos. Use com cuidado.'],
    examples: ['zenifra project envs --project 507f1f77bcf86cd799439012'],
    output: 'Nome      Valor\nNODE_ENV  ********',
    jsonOutput: '[{"name":"NODE_ENV","value":"********"}]',
    notes: ['Valores sao mascarados por padrao, inclusive em JSON.'],
  },
  {
    command: 'project env add',
    usage: 'zenifra project env add --project <id> --name <name> --value <value> [--json]',
    description: 'Adiciona uma variavel de ambiente ao projeto.',
    flags: ['--project <id>  ID do projeto.', '--name <name>   Nome da variavel.', '--value <value> Valor da variavel.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project env add --project 507f1f77bcf86cd799439012 --name NODE_ENV --value production'],
    output: 'Env NODE_ENV atualizada com sucesso.',
    jsonOutput: '{"status":"success","message":"updated with success","envs":[{"name":"NODE_ENV","value":"********"}]}',
    notes: ['Falha se a variavel ja existir. Use update para alterar.'],
  },
  {
    command: 'project env update',
    usage: 'zenifra project env update --project <id> --name <name> --value <value> [--json]',
    description: 'Atualiza uma variavel de ambiente existente.',
    flags: ['--project <id>  ID do projeto.', '--name <name>   Nome da variavel.', '--value <value> Novo valor.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project env update --project 507f1f77bcf86cd799439012 --name NODE_ENV --value staging'],
    output: 'Env NODE_ENV atualizada com sucesso.',
    jsonOutput: '{"status":"success","message":"updated with success","envs":[{"name":"NODE_ENV","value":"********"}]}',
    notes: ['Falha se a variavel nao existir.'],
  },
  {
    command: 'project env remove',
    usage: 'zenifra project env remove --project <id> --name <name> [--json]',
    description: 'Remove uma variavel de ambiente existente.',
    flags: ['--project <id>  ID do projeto.', '--name <name>   Nome da variavel.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project env remove --project 507f1f77bcf86cd799439012 --name NODE_ENV'],
    output: 'Env NODE_ENV removida com sucesso.',
    jsonOutput: '{"status":"success","message":"updated with success","envs":[]}',
    notes: ['Falha se a variavel nao existir.'],
  },
  {
    command: 'project autoscaling',
    usage: 'zenifra project autoscaling --project <id> [--json]',
    description: 'Mostra a configuracao de auto-scaling HTTP do projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project autoscaling --project 507f1f77bcf86cd799439012'],
    output: 'Campo       Valor\n----------  -----\nStatus      ativo\nMinimo      2\nMaximo      8\nCPU alvo    70%\nMemoria     80%',
    jsonOutput: '{"enabled":true,"min_instances":2,"max_instances":8,"target_cpu_utilization_percent":70,"target_memory_utilization_percent":80}',
  },
  {
    command: 'project autoscaling set',
    usage: 'zenifra project autoscaling set --project <id> --min <n> --max <n> [--cpu <percent>] [--memory <percent>] [--json]',
    description: 'Ativa ou atualiza o auto-scaling HTTP do projeto.',
    flags: ['--project <id>    ID do projeto.', '--min <n>        Minimo de instancias reservadas.', '--max <n>        Maximo de instancias permitidas.', '--cpu <percent>  CPU alvo. Padrao da API: 70.', '--memory <percent> Memoria alvo. Padrao da API: 80.', '--json           Imprime a resposta em JSON.'],
    examples: ['zenifra project autoscaling set --project 507f1f77bcf86cd799439012 --min 2 --max 8 --cpu 70 --memory 80'],
    output: 'Auto-scaling atualizado: 2-8 instancias.',
    jsonOutput: '{"status":"success","message":"project autoscaling updated with success","data":{"autoscaling":{"enabled":true,"min_instances":2,"max_instances":8}}}',
  },
  {
    command: 'project autoscaling disable',
    usage: 'zenifra project autoscaling disable --project <id> [--json]',
    description: 'Desativa o auto-scaling HTTP e volta para instancias fixas no minimo configurado.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project autoscaling disable --project 507f1f77bcf86cd799439012'],
    output: 'Auto-scaling desativado.',
    jsonOutput: '{"status":"success","message":"project autoscaling updated with success","data":{"autoscaling":{"enabled":false}}}',
  },
  {
    command: 'project autoscaling events',
    usage: 'zenifra project autoscaling events --project <id> [--direction <scale_up|scale_down>] [--from <iso>] [--to <iso>] [--page <n>] [--limit <n>] [--json]',
    description: 'Lista o historico de scale up e scale down do auto-scaling HTTP.',
    flags: ['--project <id>       ID do projeto.', '--direction <valor> Filtra por scale_up ou scale_down.', '--from <iso>         Inicio do periodo.', '--to <iso>           Fim do periodo.', '--page <n>           Pagina. Padrao da API: 1.', '--limit <n>          Itens por pagina. Maximo da API: 100.', '--json               Imprime a resposta em JSON.'],
    examples: ['zenifra project autoscaling events --project 507f1f77bcf86cd799439012 --direction scale_up'],
    output: 'Quando                    Direcao   Instancias  Limites          Motivo\n05/06/2026, 18:40        aumento   2 -> 5     CPU 91%/70%    capacidade aumentada',
    jsonOutput: '{"events":[{"direction":"scale_up","previous_instances":2,"new_instances":5,"occurred_at":"2026-06-05T21:40:00.000Z"}],"pagination":{"page":1,"limit":10,"total":1,"total_pages":1}}',
  },
  {
    command: 'project billing usage',
    usage: 'zenifra project billing usage --project <id> [--from <iso>] [--to <iso>] [--page <n>] [--limit <n>] [--json]',
    description: 'Lista o consumo horario consolidado de um projeto.',
    flags: ['--project <id>  ID do projeto.', '--from <iso>    Inicio do periodo.', '--to <iso>      Fim do periodo.', '--page <n>      Pagina. Padrao da API: 1.', '--limit <n>     Itens por pagina. Maximo: 50.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project billing usage --project 507f1f77bcf86cd799439012 --from 2026-06-01T00:00:00Z --limit 20'],
    output: 'Inicio                    Fim                       Instancia-horas  Armazenamento  Total\n2026-06-01T10:00:00.000Z  2026-06-01T11:00:00.000Z  2                1.5 GB-h         R$ 0,30',
    jsonOutput: '{"hours":[],"summary":{"currency":"brl","compute_amount":0,"storage_amount":0,"total_amount":0},"pagination":{"page":1,"limit":10,"total":0,"total_pages":0}}',
  },
  {
    command: 'project instances',
    usage: 'zenifra project instances --project <id> [--json]',
    description: 'Lista instancias do projeto.',
    flags: ['--project <id>  ID do projeto.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project instances --project 507f1f77bcf86cd799439012'],
    output: 'Instancia\nweb-1',
    jsonOutput: '[{"instance":"web-1"}]',
  },
  {
    command: 'project instances set',
    usage: 'zenifra project instances set --project <id> --count <n> [--json]',
    description: 'Atualiza a quantidade de instancias do projeto.',
    flags: ['--project <id>  ID do projeto.', '--count <n>     Quantidade desejada.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra project instances set --project 507f1f77bcf86cd799439012 --count 3'],
    output: 'Quantidade de instancias atualizada para 3.',
    jsonOutput: '{"status":"success","message":"project instances changed with success"}',
  },
  {
    command: 'builds',
    usage: 'zenifra builds --project <id> [--page <n>] [--limit <n>] [--branch <name>] [--status <status>] [--json]',
    description: 'Lista builds de um projeto com origem Git.',
    flags: ['--project <id>   ID do projeto.', '--page <n>      Pagina.', '--limit <n>     Itens por pagina.', '--branch <name> Filtra branch.', '--status <status> Filtra status.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra builds --project 507f1f77bcf86cd799439012 --status success'],
    output: 'Build                     Status   Branch  Commit\nbuild_123                 success  main    abc123',
    jsonOutput: '[{"id":"build_123","status":"success","branch":"main","commit_sha":"abc123"}]',
  },
  {
    command: 'builds logs',
    usage: 'zenifra builds logs --project <id> --build <id> [--cursor <n>] [--limit <n>] [--follow] [--interval <seconds>] [--timeout <seconds>] [--json]',
    description: 'Le os logs de um build Git existente e opcionalmente acompanha novos eventos em tempo real.',
    flags: [
      '--project <id>        ID do projeto.',
      '--build <id>          ID do build.',
      '--cursor <n>          Cursor inicial inteiro, maior ou igual a 0. Padrao: 0.',
      '--limit <n>           Quantidade de logs por request, entre 1 e 500. Padrao: 200.',
      '--follow              Continua em polling ate o build finalizar.',
      '--interval <seconds>  Intervalo de polling com --follow, minimo 0.1. Padrao: 5.',
      '--timeout <seconds>   Timeout total com --follow, minimo 1. Padrao: 900.',
      '--json                Imprime a resposta em JSON.',
    ],
    examples: ['zenifra builds logs --project 507f1f77bcf86cd799439012 --build build_123', 'zenifra builds logs --project 507f1f77bcf86cd799439012 --build build_123 --follow'],
    output: '[2026-05-27T12:00:00.000Z] install: npm ci\n[2026-05-27T12:00:05.000Z] build: npm run build',
    jsonOutput: '{"logs":[{"sequence":1,"timestamp":"2026-05-27T12:00:00.000Z","level":"info","step":"install","message":"npm ci","final":false}],"next_cursor":1,"status":"running","finished":false,"truncated":false}',
  },
  {
    command: 'deployments',
    usage: 'zenifra deployments --project <id> [--page <n>] [--limit <n>] [--branch <name>] [--status <status>] [--json]',
    description: 'Alias para listar builds e deployments Git de um projeto.',
    flags: ['--project <id>   ID do projeto.', '--page <n>      Pagina.', '--limit <n>     Itens por pagina.', '--branch <name> Filtra branch.', '--status <status> Filtra status.', '--json          Imprime a resposta em JSON.'],
    examples: ['zenifra deployments --project 507f1f77bcf86cd799439012'],
    output: 'Build                     Status   Branch  Commit\nbuild_123                 success  main    abc123',
    jsonOutput: '[{"id":"build_123","status":"success","branch":"main","commit_sha":"abc123"}]',
  },
  {
    command: 'deploy',
    usage: 'zenifra deploy --project <id> [--branch <name>] [--commit-sha <sha>] [--json]',
    description: 'Dispara um build/deploy Git para o projeto e retorna o build_id para acompanhamento posterior.',
    flags: ['--project <id>    ID do projeto.', '--branch <name>  Branch a publicar.', '--commit-sha <sha> Commit especifico.', '--json           Imprime a resposta em JSON.'],
    examples: [
      'zenifra deploy --project 507f1f77bcf86cd799439012 --branch main',
      'zenifra deploy watch --project 507f1f77bcf86cd799439012 --build build_123',
    ],
    output: 'Deploy iniciado: build_123',
    jsonOutput: '{"status":"success","data":{"build_id":"build_123"}}',
    notes: [
      'Use o build_id retornado para acompanhar a execucao com "zenifra deploy watch --project <id> --build <build_id>".',
      'O subcomando "deploy watch" acompanha status e logs incrementais do build ate o estado terminal.',
    ],
  },
  {
    command: 'deploy watch',
    usage: 'zenifra deploy watch --project <id> --build <id> [--interval <seconds>] [--timeout <seconds>] [--json]',
    description: 'Acompanha um build em tempo real, fazendo polling do status e imprimindo os logs incrementais do build ate o estado terminal.',
    flags: ['--project <id>        ID do projeto.', '--build <id>          ID do build.', '--interval <seconds>  Intervalo de polling, minimo 0.1. Padrao: 5.', '--timeout <seconds>   Timeout total, minimo 1. Padrao: 900.', '--json                Imprime cada resposta em JSON.'],
    examples: [
      'zenifra deploy watch --project 507f1f77bcf86cd799439012 --build build_123',
      'zenifra deploy watch --project 507f1f77bcf86cd799439012 --build build_123 --interval 2',
      'zenifra deploy watch --project 507f1f77bcf86cd799439012 --build build_123 --json',
    ],
    output: '[2026-05-27T12:00:00.000Z] install: npm ci\n[2026-05-27T12:00:05.000Z] build: npm run build\n[2026-05-27T12:00:09.000Z] publish: Build concluida e publicada',
    jsonOutput: '{"sequence":1,"timestamp":"2026-05-27T12:00:00.000Z","level":"info","step":"install","message":"npm ci","final":false}',
    notes: [
      'Use este subcomando logo apos "zenifra deploy" para acompanhar o build pelo build_id retornado.',
      'No modo --json, o comando imprime eventos de log em streaming, um JSON por linha.',
    ],
  },
];

const HELP_BY_COMMAND = new Map(HELP_SPECS.map((spec) => [spec.command, spec]));

function formatHelp(spec) {
  const sections = [
    `Zenifra CLI - ${spec.command}`,
    '',
    'Usage:',
    `  ${spec.usage}`,
    '',
    'Description:',
    `  ${spec.description}`,
  ];

  if (spec.flags?.length) {
    sections.push('', 'Flags:', ...spec.flags.map((flag) => `  ${flag}`));
  }

  sections.push('', 'Examples:', ...spec.examples.map((example) => `  ${example}`));
  sections.push('', 'Example output:', spec.output.split('\n').map((line) => `  ${line}`).join('\n'));

  if (spec.jsonOutput) {
    sections.push('', 'Example JSON output:', `  ${spec.jsonOutput}`);
  }

  if (spec.notes?.length) {
    sections.push('', 'Notes:', ...spec.notes.map((note) => `  ${note}`));
  }

  return `${sections.join('\n')}\n`;
}

const COMMAND_ALIASES = { armazem: 'storage', valkey: 'database' };

function resolveCommandAliases(positionals) {
  const index = positionals[0] === 'help' ? 1 : 0;
  if (!Object.hasOwn(COMMAND_ALIASES, positionals[index])) return positionals;
  return positionals.map((value, position) => (position === index ? COMMAND_ALIASES[value] : value));
}

function helpKeyFromPositionals(positionals) {
  return resolveCommandAliases(positionals).filter((value) => value !== 'help').join(' ').trim();
}

function commandHelp(positionals) {
  const key = helpKeyFromPositionals(positionals);
  if (!key) return usage();

  const spec = HELP_BY_COMMAND.get(key)
    || (key === 'project run logs' ? HELP_BY_COMMAND.get('project runs logs') : undefined);
  if (!spec) {
    throw new CliError(`Ajuda nao encontrada para: ${key}. Use "zenifra help <command>".`);
  }

  return formatHelp(spec);
}

function printCommandHelpAndFail(commandKey) {
  const positionals = Array.isArray(commandKey) ? commandKey : String(commandKey).split(' ')
  process.stdout.write(commandHelp(positionals))
  process.exitCode = 1
}

function isRemovedProjectsCreate(positionals) {
  return positionals[0] === 'projects' && positionals[1] === 'create';
}

function removedProjectsCreateMessage() {
  return 'Comando removido. Use "zenifra create project". Veja "zenifra help create project" ou "zenifra create project --help".';
}

function isNamespaceCommand(command) {
  return ['auth', 'profile', 'project', 'org', 'database', 'git', 'storage', 'vm'].includes(command);
}


// Flags that may be given more than once; they always arrive as an array.
const REPEATABLE_FLAG_NAMES = new Set(['sshKey', 'sshKeyFile']);

function parseArgs(argv) {
  const positional = [];
  const flags = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }

    const argumentValueSeparator = arg.indexOf('=');
    const rawKey = argumentValueSeparator === -1 ? arg.slice(2) : arg.slice(2, argumentValueSeparator);
    const inlineValue = argumentValueSeparator === -1 ? undefined : arg.slice(argumentValueSeparator + 1);
    const key = rawKey.replace(/-([a-z])/g, (_, value) => value.toUpperCase());

    let value;
    if (inlineValue !== undefined) {
      value = inlineValue;
    } else {
      const next = argv[index + 1];
      if (!next || next.startsWith('--')) {
        value = true;
      } else {
        value = next;
        index += 1;
      }
    }

    if (REPEATABLE_FLAG_NAMES.has(key)) {
      flags[key] = [...(flags[key] || []), value];
      continue;
    }
    flags[key] = value;
  }

  return { positional, flags };
}

function flagNameForDisplay(value) {
  return `--${String(value).replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`)}`;
}

function validateKnownFlags(flags) {
  const unknown = Object.keys(flags).filter((name) => !KNOWN_FLAG_NAMES.has(name));
  if (unknown.length > 0) {
    throw new CliError(`Flag desconhecida: ${unknown.map(flagNameForDisplay).join(', ')}.`);
  }
}

function emptyProfileStore() {
  return {
    version: PROFILE_STORE_VERSION,
    activeProfile: null,
    profiles: {},
  };
}

function normalizeApiBaseUrl(value) {
  return String(value || DEFAULT_API_BASE_URL).replace(/\/$/, '');
}

function normalizeProfileName(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) {
    throw new CliError('Nome de perfil obrigatorio.');
  }
  if (!/^[a-z0-9._-]+$/.test(normalized)) {
    throw new CliError('Nome de perfil invalido. Use apenas letras, numeros, ponto, underscore e hifen.');
  }
  return normalized;
}

function isRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeProfileRecord(name, profile = {}) {
  return {
    name,
    description: profile.description ? String(profile.description) : '',
    authMode: ['oauth', 'access_token'].includes(profile.authMode) ? profile.authMode : 'api_key',
    oauth: profile.authMode === 'oauth' && isRecord(profile.oauth) ? {
      issuer: profile.oauth.issuer, resource: profile.oauth.resource, clientId: profile.oauth.clientId,
      refreshToken: profile.oauth.refreshToken, expiresAt: profile.oauth.expiresAt, scope: profile.oauth.scope,
    } : undefined,
    apiBaseUrl: normalizeApiBaseUrl(profile.apiBaseUrl),
    apiKey: profile.apiKey ? String(profile.apiKey) : undefined,
    accessToken: profile.accessToken ? String(profile.accessToken) : undefined,
    selectedOrganizationId: profile.selectedOrganizationId ? String(profile.selectedOrganizationId) : undefined,
    updatedAt: profile.updatedAt ? String(profile.updatedAt) : undefined,
  };
}

function sanitizeProfileStore(store) {
  const next = emptyProfileStore();
  if (!isRecord(store)) return next;
  next.version = PROFILE_STORE_VERSION;
  const rawProfiles = isRecord(store.profiles) ? store.profiles : {};
  for (const [rawName, rawProfile] of Object.entries(rawProfiles)) {
    const name = normalizeProfileName(rawName);
    next.profiles[name] = normalizeProfileRecord(name, rawProfile);
  }
  if (store.activeProfile && next.profiles[normalizeProfileName(store.activeProfile)]) {
    next.activeProfile = normalizeProfileName(store.activeProfile);
  }
  return next;
}

let profileBaseline = emptyProfileStore();
const sameProfileValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function readCurrentProfileStore() {
  try { return sanitizeProfileStore(JSON.parse(await readFile(PROFILES_FILE, 'utf8'))); }
  catch (error) { if (error.code === 'ENOENT') return emptyProfileStore(); throw new CliError('Arquivo de perfis invalido. Verifique sua configuracao local.'); }
}
async function saveProfileStore(store, { signal } = {}) {
  const normalized = sanitizeProfileStore(store);
  await atomicPrivateWrite(PROFILES_FILE, `${JSON.stringify(normalized, null, 2)}\n`, { signal });
  profileBaseline = structuredClone(normalized);
  return normalized;
}
async function writeProfileStore(store, { signal } = {}) {
  const proposed = sanitizeProfileStore(store);
  const baseline = profileBaseline;
  return withProfileLock(SESSION_DIR, async () => {
    const current = await readCurrentProfileStore();
    for (const name of new Set([...Object.keys(baseline.profiles), ...Object.keys(proposed.profiles)])) {
      const before = baseline.profiles[name], after = proposed.profiles[name];
      if (sameProfileValue(before, after)) continue;
      if (!sameProfileValue(current.profiles[name], before)) {
        throw new CliError('O perfil foi alterado por outro comando. Repita o comando para usar a configuracao atual.');
      }
      if (after) current.profiles[name] = after; else delete current.profiles[name];
    }
    if (proposed.activeProfile !== baseline.activeProfile) current.activeProfile = proposed.activeProfile;
    signal?.throwIfAborted();
    return saveProfileStore(current, { signal });
  }, { signal });
}

async function readLegacySession() {
  if (!existsSync(SESSION_FILE)) return null;
  try {
    return JSON.parse(await readFile(SESSION_FILE, 'utf8'));
  } catch {
    throw new CliError(`Sessao local invalida em ${SESSION_FILE}. Rode "zenifra auth logout" e faca login novamente.`);
  }
}

async function migrateLegacySession() {
  const legacy = await readLegacySession();
  if (!legacy) {
    return emptyProfileStore();
  }
  const store = emptyProfileStore();
  const migratedProfile = normalizeProfileRecord(DEFAULT_PROFILE_NAME, {
    description: 'Perfil migrado automaticamente do session.json legado.',
    authMode: legacy.accessToken ? 'access_token' : 'api_key',
    apiBaseUrl: legacy.apiBaseUrl || DEFAULT_API_BASE_URL,
    apiKey: legacy.apiKey,
    accessToken: legacy.accessToken,
    selectedOrganizationId: legacy.selectedOrganizationId,
    updatedAt: legacy.updatedAt || new Date().toISOString(),
  });
  store.profiles[DEFAULT_PROFILE_NAME] = migratedProfile;
  store.activeProfile = DEFAULT_PROFILE_NAME;
  const normalized = await writeProfileStore(store);
  await rm(SESSION_FILE, { force: true });
  return normalized;
}

async function readProfileStore() {
  if (existsSync(PROFILES_FILE)) {
    try {
      const store = sanitizeProfileStore(JSON.parse(await readFile(PROFILES_FILE, 'utf8')));
      profileBaseline = structuredClone(store);
      return store;
    } catch {
      throw new CliError(`Store de perfis invalido em ${PROFILES_FILE}. Corrija o arquivo ou remova-o para recriar.`);
    }
  }
  return migrateLegacySession();
}

function buildSession(store) {
  const activeName = store.activeProfile && store.profiles[store.activeProfile] ? store.activeProfile : null;
  const activeProfile = activeName ? store.profiles[activeName] : {};
  return {
    ...activeProfile,
    __store: store,
    __profileName: activeName,
  };
}

async function readSession() {
  return buildSession(await readProfileStore());
}

function getStore(session) {
  return session.__store || emptyProfileStore();
}

function getProfileName(session) {
  return session.__profileName || null;
}

function getProfileRecord(session, explicitName) {
  const store = getStore(session);
  const name = explicitName ? normalizeProfileName(explicitName) : getProfileName(session);
  if (!name) return null;
  return store.profiles[name] ? { name, profile: store.profiles[name], store } : null;
}

async function persistSession(session, { signal } = {}) {
  const store = getStore(session);
  const profileName = getProfileName(session);
  if (!profileName) {
    return writeProfileStore(store, { signal });
  }
  store.profiles[profileName] = normalizeProfileRecord(profileName, session);
  if (!store.activeProfile || store.activeProfile === profileName) {
    store.activeProfile = profileName;
  }
  const normalized = await writeProfileStore(store, { signal });
  session.__store = normalized;
  session.__profileName = profileName;
  return normalized;
}

function buildProfileSession(store, profileName) {
  const name = normalizeProfileName(profileName);
  const profile = store.profiles[name] || normalizeProfileRecord(name, { apiBaseUrl: DEFAULT_API_BASE_URL });
  return {
    ...profile,
    __store: store,
    __profileName: name,
  };
}

function ensureProfile(session, requestedName, { activate = false } = {}) {
  const store = getStore(session);
  const profileName = requestedName ? normalizeProfileName(requestedName) : getProfileName(session) || DEFAULT_PROFILE_NAME;
  if (!store.profiles[profileName]) {
    store.profiles[profileName] = normalizeProfileRecord(profileName, { apiBaseUrl: DEFAULT_API_BASE_URL });
  }
  if (activate || !store.activeProfile) {
    store.activeProfile = profileName;
  }
  session.__store = store;
  if (activate) {
    session.__profileName = profileName;
  }
  return buildProfileSession(store, profileName);
}

function requireExistingProfile(session, requestedName) {
  const profileName = normalizeProfileName(requestedName || getProfileName(session));
  const store = getStore(session);
  if (!store.profiles[profileName]) {
    throw new CliError(`Perfil nao encontrado: ${profileName}`);
  }
  return buildProfileSession(store, profileName);
}

function activateProfileSession(session, profileName) {
  const store = getStore(session);
  const name = normalizeProfileName(profileName);
  if (!store.profiles[name]) {
    throw new CliError(`Perfil nao encontrado: ${name}`);
  }
  const next = buildProfileSession({ ...store, activeProfile: name }, name);
  Object.assign(session, next);
  session.__store.activeProfile = name;
  return session;
}

function profileApiBaseUrl(profile, flags) {
  return normalizeApiBaseUrl(flags.apiBase || process.env.ZENIFRA_API_URL || profile?.apiBaseUrl || DEFAULT_API_BASE_URL);
}

function apiBaseUrl(session, flags) {
  return profileApiBaseUrl(session, flags);
}

function resolveCredential(session) {
  if (process.env.ZENIFRA_API_KEY) {
    return { token: process.env.ZENIFRA_API_KEY, type: 'api_key', source: 'env' };
  }
  if (session.apiKey) {
    return { token: session.apiKey, type: 'api_key', source: 'profile' };
  }
  if (session.accessToken) {
    return { token: session.accessToken, type: 'user', source: 'profile' };
  }
  return null;
}

function hasApiKeyCredential(session) {
  return Boolean(process.env.ZENIFRA_API_KEY || session.apiKey);
}

function requireUserSession(session, action) {
  if (session.accessToken) return;
  if (hasApiKeyCredential(session)) {
    throw new CliError(`${action} exige login de usuario. A API key global ja define a organizacao para comandos de automacao.`);
  }
  throw new CliError('Voce precisa fazer login primeiro: zenifra auth login');
}

async function prompt(question, defaultValue) {
  const separator = question.trimEnd().endsWith('>') ? ' ' : ': ';
  if (!process.stdin.isTTY) {
    if (!pipedInputPromise) {
      pipedInputPromise = (async () => {
        const chunks = [];
        for await (const chunk of process.stdin) chunks.push(chunk);
        return Buffer.concat(chunks).toString('utf8').replace(/\r\n/g, '\n').split('\n');
      })();
    }
    const suffix = defaultValue ? ` (${defaultValue})` : '';
    process.stdout.write(`${question}${suffix}${separator}`);
    const lines = await pipedInputPromise;
    if (pipedInputIndex >= lines.length) {
      throw new CliError('Entrada interativa incompleta para o wizard.');
    }
    const answer = lines[pipedInputIndex] ?? '';
    pipedInputIndex += 1;
    process.stdout.write('\n');
    return answer.trim() || defaultValue || '';
  }

  if (!promptInterface) {
    promptInterface = readline.createInterface({ input: process.stdin, output: process.stdout });
  }
  const suffix = defaultValue ? ` (${defaultValue})` : '';
  const answer = await promptInterface.question(`${question}${suffix}${separator}`);
  return answer.trim() || defaultValue || '';
}

function shouldUseAnsi() {
  return Boolean(process.stdout.isTTY && !process.env.NO_COLOR);
}

function tone(value, color) {
  return shouldUseAnsi() ? `${ANSI[color]}${value}${ANSI.reset}` : value;
}

function toneDim(value) {
  return shouldUseAnsi() ? `${ANSI.dim}${value}${ANSI.reset}` : value;
}

function estimateWizardTotal(state = {}) {
  const typeProject = state.typeProject;
  if (!typeProject) return 18;

  let total = 6;
  if (typeProject === 'http') {
    total += 3;

    if (state.plan !== 'free') {
      total += 1;
      if (state.httpStoragePersistent) total += 2;
    }

    if (state.planAllowsAutoscaling) {
      total += 1;
      if (state.httpAutoscalingEnabled) total += 3;
    }

    total += 1;
    if (state.envs?.enabled) total += state.envs.count * 3;

    total += 1;

    if (state.httpSource === 'github') {
      total += state.httpGithubDeployMode === 'release'
        ? 11
        : state.httpGithubDeployMode === 'tag' ? 10 : 9;
    } else if (state.httpSource === 'oci') {
      total += 2;
      if (state.httpImagePublic === false) {
        total += 1;
        if (state.httpImageAuthType === 'username_password') total += 2;
        if (state.httpImageAuthType === 'aws') total += 4;
      }
    } else {
      total += 1;
    }

    if (state.httpExposure !== 'private' && state.planAllowsBlockIp) {
      total += 2;
      if (state.whitelist?.enabled) total += state.whitelist.count * 3;
      if (state.blacklist?.enabled) total += state.blacklist.count * 3;
    }

    if (state.httpExposure !== 'private' && state.planAllowsSubdomain) total += 1;
    return total;
  }

  if (typeProject === 'postgresql') {
    total += 2;
    if (state.plan !== 'db-free') total += 1;
    return total;
  }

  if (typeProject === 'mariadb') {
    total += 2;
    return total;
  }

  if (typeProject === 'valkey') {
    if (state.managedProfile !== 'cache') total += 1;
    return total;
  }

  return 18;
}

function createWizardUi(state = {}) {
  return { step: 0, total: estimateWizardTotal(state), state };
}

function refreshWizardTotal(ui) {
  ui.total = Math.max(ui.step, estimateWizardTotal(ui.state));
  return ui.total;
}

function nextWizardStep(ui) {
  refreshWizardTotal(ui);
  ui.step += 1;
  if (ui.step > ui.total) ui.total = ui.step;
  return ui.step;
}

function isHelpRequest(value) {
  return ['?', 'help', 'ajuda'].includes(normalizeFreeText(value));
}

function formatInlineOptions(options, maxVisible = 4) {
  const values = options.map((option, index) => `${index + 1}=${option.value}`);
  if (values.length <= maxVisible) return values.join(' ');
  return `${values.slice(0, maxVisible - 1).join(' ')} ... ${values.at(-1)}`;
}

function printWizardFieldHelp({ label, required = false, examples = [], docs, allowedValues = [], options = [] }) {
  process.stdout.write(`\n${tone(`Ajuda: ${label}`, 'cyan')}\n`);
  process.stdout.write(`  obrigatorio: ${required ? 'sim' : 'nao'}\n`);
  if (allowedValues.length) process.stdout.write(`  valores: ${allowedValues.join(', ')}\n`);
  if (options.length) process.stdout.write(`  opcoes: ${options.map((option, index) => `${index + 1}=${option.value}`).join(' | ')}\n`);
  if (examples.length) process.stdout.write(`  exemplo: ${examples.join(' | ')}\n`);
  if (docs) process.stdout.write(`  docs: ${docs}\n`);
}

function buildWizardPromptLine({ ui, label, required = false, examples = [], options = [], kind = 'text', fixedValue = null, inlineLimit }) {
  const step = nextWizardStep(ui);
  const stepText = toneDim(`[${step}/${ui.total}]`);
  const requiredText = required ? tone('*', 'yellow') : '';
  let suffix = '';

  if (kind === 'boolean') suffix = toneDim('[s/n]');
  else if (kind === 'select') suffix = toneDim(`[${formatInlineOptions(options, inlineLimit)}]`);
  else if (fixedValue !== null) suffix = toneDim(`[fixo=${fixedValue}]`);
  else if (examples.length) suffix = toneDim(`(ex: ${examples[0]})`);

  return `${stepText} ${tone(label, 'bold')}${requiredText}${suffix ? ` ${suffix}` : ''} >`;
}

function isAffirmative(value) {
  return ['s', 'sim', 'y', 'yes'].includes(normalizeFreeText(value));
}

function isNegative(value) {
  return ['n', 'nao', 'não', 'no'].includes(normalizeFreeText(value));
}

function parsePositiveInteger(value) {
  const number = Number(String(value).trim());
  if (!Number.isInteger(number) || number <= 0) return null;
  return number;
}

function parseOptionalNullableCommand(value) {
  const normalized = normalizeFreeText(value);
  if (!normalized) return null;
  if (normalized === 'none' || normalized === 'null') return null;
  return String(value).trim();
}

function hasWizardCreateInput(flags) {
  return !flags.name && !flags.plan && !flags.paymentMode && !flags.config && !flags.description;
}

async function promptWizardText({ label, required = false, examples = [], docs, allowedValues = [], normalize, validate, emptyValue = '' }) {
  while (true) {
    const answer = await prompt(buildWizardPromptLine({
      ui: promptWizardText.ui,
      label,
      required,
      examples,
      kind: 'text',
    }));

    if (isHelpRequest(answer)) {
      printWizardFieldHelp({ label, required, examples, docs, allowedValues });
      promptWizardText.ui.step -= 1;
      continue;
    }

    if (!answer) {
      if (!required) return emptyValue;
      process.stdout.write(`${tone('valor obrigatorio.', 'red')}\n`);
      promptWizardText.ui.step -= 1;
      continue;
    }

    const normalized = normalize ? normalize(answer) : String(answer).trim();
    const error = validate ? validate(normalized, answer) : null;
    if (error) {
      process.stdout.write(`${tone(`valor invalido: ${error}`, 'red')}\n`);
      promptWizardText.ui.step -= 1;
      continue;
    }
    return normalized;
  }
}

async function promptWizardSecret({ label, required = false, examples = [], docs, allowedValues = [] }) {
  while (true) {
    const promptLine = buildWizardPromptLine({
      ui: promptWizardSecret.ui,
      label,
      required,
      examples,
      kind: 'text',
    });
    const answer = String(await promptHidden(promptLine)).trim();
    if (isHelpRequest(answer)) {
      printWizardFieldHelp({ label, required, examples, docs, allowedValues });
      promptWizardSecret.ui.step -= 1;
      continue;
    }
    if (!answer) {
      if (!required) return '';
      process.stdout.write(`${tone('valor obrigatorio.', 'red')}\n`);
      promptWizardSecret.ui.step -= 1;
      continue;
    }
    return answer;
  }
}

async function promptWizardBoolean({ label, docs, examples = ['sim', 'nao'] }) {
  while (true) {
    const answer = await prompt(buildWizardPromptLine({
      ui: promptWizardBoolean.ui,
      label,
      required: true,
      examples,
      kind: 'boolean',
    }));
    if (isHelpRequest(answer)) {
      printWizardFieldHelp({ label, required: true, examples, docs });
      promptWizardBoolean.ui.step -= 1;
      continue;
    }
    if (isAffirmative(answer)) return true;
    if (isNegative(answer)) return false;
    process.stdout.write(`${tone('valor invalido: responda com "s" ou "n".', 'red')}\n`);
    promptWizardBoolean.ui.step -= 1;
  }
}

async function promptWizardSelect({ label, options, docs, examples = [], extraValues = [], inlineLimit }) {
  while (true) {
    const allowedValues = [...options.map((option) => option.value), ...extraValues];
    const answer = await prompt(buildWizardPromptLine({
      ui: promptWizardSelect.ui,
      label,
      required: true,
      examples,
      kind: 'select',
      options,
      inlineLimit,
    }));
    if (isHelpRequest(answer)) {
      printWizardFieldHelp({ label, required: true, examples, docs, allowedValues, options });
      promptWizardSelect.ui.step -= 1;
      continue;
    }
    const numericIndex = Number(answer);
    if (Number.isInteger(numericIndex) && numericIndex >= 1 && numericIndex <= options.length) {
      return options[numericIndex - 1].value;
    }
    const normalized = normalizeFreeText(answer);
    const found = options.find((option) => normalizeFreeText(option.value) === normalized);
    if (found) return found.value;
    const extraValue = extraValues.find((value) => normalizeFreeText(value) === normalized);
    if (extraValue) return extraValue;
    process.stdout.write(`${tone(`valor invalido: escolha um item entre ${options.map((_, index) => index + 1).join(', ')} ou um dos valores aceitos.`, 'red')}\n`);
    promptWizardSelect.ui.step -= 1;
  }
}

async function promptWizardNumber({ label, docs, examples = [], min = 1, max = Number.MAX_SAFE_INTEGER, fixedValue = null }) {
  while (true) {
    const allowedValues = fixedValue === null ? [] : [String(fixedValue)];
    const answer = await prompt(buildWizardPromptLine({
      ui: promptWizardNumber.ui,
      label,
      required: true,
      examples,
      kind: 'number',
      fixedValue,
    }));
    if (isHelpRequest(answer)) {
      printWizardFieldHelp({ label, required: true, examples, docs, allowedValues });
      promptWizardNumber.ui.step -= 1;
      continue;
    }
    const value = parsePositiveInteger(answer);
    if (value === null) {
      process.stdout.write(`${tone('valor invalido: informe um inteiro positivo.', 'red')}\n`);
      promptWizardNumber.ui.step -= 1;
      continue;
    }
    if (value < min || value > max || (fixedValue !== null && value !== fixedValue)) {
      process.stdout.write(`${tone(`valor invalido: informe um inteiro entre ${min} e ${max}${fixedValue !== null ? ` e igual a ${fixedValue}` : ''}.`, 'red')}\n`);
      promptWizardNumber.ui.step -= 1;
      continue;
    }
    return value;
  }
}

async function promptWizardPairs({ introLabel, itemLabels, docs, examples = [], stateKey = '' }) {
  const items = [];
  const ui = promptWizardBoolean.ui;
  const wantsAny = await promptWizardBoolean({ label: introLabel, docs, examples: ['sim', 'nao'] });
  if (stateKey) ui.state[stateKey] = { enabled: wantsAny, count: wantsAny ? 1 : 0 };
  if (!wantsAny) return items;

  while (true) {
    const item = {};
    for (const field of itemLabels) {
      item[field.key] = await promptWizardText(field);
    }
    items.push(item);
    const addMore = await promptWizardBoolean({ label: 'Deseja adicionar mais um item?', docs, examples: ['sim', 'nao'] });
    if (!addMore) break;
    if (stateKey) ui.state[stateKey].count += 1;
  }

  return items;
}

function closePromptResources() {
  if (promptInterface) {
    promptInterface.close();
    promptInterface = undefined;
  }
  if (process.stdin.isTTY) {
    process.stdin.removeAllListeners('data');
    process.stdin.removeAllListeners('keypress');
    process.stdin.pause();
    if (typeof process.stdin.setRawMode === 'function') {
      try {
        process.stdin.setRawMode(false);
      } catch {
        // ignore cleanup failures when stdin is already detached
      }
    }
  }
  pipedInputPromise = undefined;
  pipedInputIndex = 0;
}

async function promptHidden(question) {
  if (!process.stdin.isTTY) {
    return prompt(question);
  }

  return new Promise((resolve, reject) => {
    let value = '';
    const stdin = process.stdin;

    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stdout.write('\n');
    };

    const onData = (buffer) => {
      const char = buffer.toString('utf8');
      if (char === '\u0003') {
        cleanup();
        reject(new CliError('Operacao cancelada.', 130));
        return;
      }
      if (char === '\r' || char === '\n') {
        cleanup();
        resolve(value);
        return;
      }
      if (char === '\u007f') {
        value = value.slice(0, -1);
        return;
      }
      value += char;
    };

    const separator = question.trimEnd().endsWith('>') ? ' ' : ': ';
    process.stdout.write(`${question}${separator}`);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

function httpTimeoutMs() {
  const configured = process.env.ZENIFRA_HTTP_TIMEOUT_MS;
  if (configured === undefined) return DEFAULT_HTTP_TIMEOUT_MS;

  const value = Number(configured);
  if (!Number.isInteger(value) || value <= 0) {
    throw new CliError('ZENIFRA_HTTP_TIMEOUT_MS deve ser um inteiro positivo em milissegundos.');
  }
  return value;
}

function publicApiErrorMessage(value) {
  const message = String(value || 'Nao foi possivel concluir a operacao.');
  if (/\b(?:kubernetes|k8s|namespaces?|clusters?|pods?|serviceaccounts?|deployment)\b|internal[_ -]/i.test(message)) {
    return 'Nao foi possivel concluir a operacao. Tente novamente mais tarde.';
  }
  return message;
}

function missingPermissionMessage(payload, credential) {
  const action = payload?.required_permission?.action;
  if (typeof action !== 'string' || !/^[a-z_.]+$/.test(action)) return null;
  const docs = typeof payload?.docs_url === 'string' && payload.docs_url.startsWith('https://docs.zenifra.com/') ? ` Veja as permissoes em ${payload.docs_url}` : '';
  return credential?.type === 'api_key'
    ? `Permissao insuficiente: esta API key nao tem ${action}. Use uma API key com essa permissao ou o Console.${docs}`
    : `Permissao insuficiente: voce nao tem ${action} nesta organizacao. Peca acesso ao owner da organizacao.${docs}`;
}

const PUBLIC_ERROR_CODE_MESSAGES = {
  VM_CREATION_AGENT_ONLY: 'A criacao direta de VM ainda nao esta liberada para esta organizacao: a VM nasce junto com o agente de IA. No console, crie o agente e marque "Criar VM para utilizacao com Docker".',
  VM_ORGANIZATION_NOT_VERIFIED: 'Conclua a verificacao do cadastro da organizacao no console para criar maquinas virtuais.',
  VM_LIMIT_REACHED: 'A organizacao atingiu o limite de maquinas virtuais. Apague uma VM que nao usa mais ou fale com o suporte.',
  VM_IMAGE_NOT_AVAILABLE: 'Imagem de VM indisponivel. Veja as imagens com "zenifra vm images".',
  VM_IMAGE_PLAN_TOO_SMALL: 'Esta imagem precisa de um plano com mais memoria. Veja "zenifra vm images" e "zenifra vm plans".',
  VM_DISK_SIZE_INVALID: 'Escolha um disco inteiro entre 20 e 1024 GiB; o disco so pode crescer.',
  VM_SSH_KEY_INVALID: 'Informe ao menos uma chave SSH publica valida (ssh-ed25519, ssh-rsa com 2048 bits ou mais, ou ecdsa-sha2-nistp256/384/521), por exemplo --ssh-key-file ~/.ssh/id_ed25519.pub.',
  VM_NAME_INVALID: 'Use ate 32 letras minusculas, numeros e hifens simples no nome da VM (ex.: minha-vm).',
  VM_CAPACITY_UNAVAILABLE: 'Nao ha capacidade disponivel para este plano agora. Tente outro plano ou tente de novo mais tarde.',
  IDEMPOTENCY_KEY_CONFLICT: 'Esta --idempotency-key ja foi usada com outro pedido. Use outra chave ou omita a opcao.',
  PROJECT_STATE_CONFLICT: 'Esta acao nao esta disponivel no estado atual do projeto.',
  PROJECT_OPERATION_IN_PROGRESS: 'Outra operacao esta em andamento neste projeto. Tente novamente em instantes.',
  ORGANIZATION_BILLING_BLOCKED: 'A organizacao tem pagamentos pendentes. Regularize para aumentar o uso.',
  PROJECT_OPERATION_NOT_SUPPORTED: 'Esta acao nao esta disponivel para este tipo de projeto.',
  PROJECT_PLAN_ALREADY_SELECTED: 'O projeto ja usa este plano.',
  GIT_VERSION_REF_OVERRIDE: 'Este projeto publica a versao mais recente da tag ou release. Rode o deploy sem --branch e sem --commit-sha.',
  DATABASE_CREDENTIAL_ROTATION_IN_PROGRESS: 'A credencial deste banco ja esta sendo renovada. Aguarde alguns instantes e confira com "zenifra database status".',
  DATABASE_CREDENTIAL_ROTATION_FAILED: 'Nao foi possivel renovar a credencial do banco. Tente novamente em instantes.',
  DATABASE_CREDENTIAL_ROTATION_NOT_FOUND: 'Troca de senha nao encontrada ou expirada: a nova senha fica disponivel por 15 minutos. Gere outra com "zenifra database credentials rotate".',
  OBJECT_STORAGE_NOT_AVAILABLE: 'O Armazem ainda nao esta disponivel para esta organizacao. Tente novamente em instantes; se continuar, fale com o suporte.',
  OBJECT_STORAGE_NOT_FOUND: 'Armazem nao encontrado nesta organizacao. Veja "zenifra storage status".',
  OBJECT_STORAGE_UNAVAILABLE: 'O Armazem esta temporariamente indisponivel. Tente novamente em instantes.',
  OBJECT_STORAGE_CURRENCY_NOT_SUPPORTED: 'O Armazem esta disponivel somente para organizacoes cobradas em reais (BRL).',
  OBJECT_STORAGE_READ_ONLY: 'A organizacao atingiu o limite de armazenamento e o Armazem esta somente leitura. Apague arquivos ou peca mais espaco por support@zenifra.com informando a organizacao, seu e-mail e o motivo.',
  BUCKET_NAME_RESERVED: 'Este nome de bucket e reservado. Escolha outro nome.',
  BUCKET_NAME_NOT_PUBLIC: 'Arquivos de um bucket com ponto no nome nao podem ser publicos. Use um bucket sem ponto no nome.',
  BUCKET_ALREADY_EXISTS: 'Ja existe um bucket com este nome. Escolha outro nome.',
  BUCKET_LIMIT_REACHED: 'A organizacao atingiu o limite de buckets. Para pedir mais, envie para support@zenifra.com a organizacao, seu e-mail e o motivo; o pedido pode ser aprovado ou recusado.',
  BUCKET_NOT_FOUND: 'Bucket nao encontrado neste Armazem.',
  BUCKET_DELETION_VERIFICATION_REQUIRED: 'O bucket tem arquivos. A remocao de um bucket com arquivos precisa ser confirmada no console, na pagina Armazem, com codigo de verificacao. Pelo CLI, apague os arquivos antes.',
  BUCKET_DELETION_REQUIRES_USER: 'O bucket tem arquivos. A remocao de um bucket com arquivos precisa ser confirmada por uma pessoa no console, na pagina Armazem.',
  OBJECT_NOT_FOUND: 'Arquivo nao encontrado no bucket.',
  OBJECT_TOO_LARGE: 'O arquivo passa do limite de 20 GiB por arquivo.',
  ACCESS_KEY_LIMIT_REACHED: 'O Armazem atingiu o limite de chaves de acesso. Revogue uma chave antes de criar outra.',
  ACCESS_KEY_NOT_FOUND: 'Chave de acesso nao encontrada.',
  ACCESS_KEY_SCOPE_NOT_ALLOWED: 'A chave so pode receber o acesso que voce mesmo tem nos buckets escolhidos.',
  USAGE_PERIOD_NOT_AVAILABLE: 'O consumo esta disponivel para o mes atual e para os 12 meses anteriores.',
};

// O 409 de estado traz project_status: a mensagem diz o estado do projeto e o que fazer.
const PROJECT_STATE_MESSAGES = {
  running: 'O projeto ja esta em execucao. Nada precisa ser feito.',
  stopped: 'O projeto esta parado. Retome com "zenifra project resume" e tente de novo.',
  creating: 'O projeto ainda esta sendo criado. Aguarde ate ele ficar em execucao e tente de novo.',
  downloading: 'O projeto ainda esta sendo preparado. Aguarde ate ele ficar em execucao e tente de novo.',
  failed: 'O projeto nao conseguiu iniciar. Veja os logs com "zenifra project logs", corrija a causa e tente de novo.',
  failing: 'O projeto esta em execucao com instancias indisponiveis. Veja os logs com "zenifra project logs" para encontrar a causa.',
  deleted: 'O projeto foi removido, entao esta acao nao esta mais disponivel.',
};

function projectStateMessage(payload) {
  if (payload?.code !== 'PROJECT_STATE_CONFLICT' || !Object.hasOwn(PROJECT_STATE_MESSAGES, String(payload?.project_status))) return null;
  if (payload.message === 'The project is already stopped, so no action is needed.') return 'O projeto ja esta parado. Nada precisa ser feito.';
  return PROJECT_STATE_MESSAGES[payload.project_status];
}

async function request(session, flags, method, path, {
  body,
  orgId,
  tokenRequired = true,
  credential: credentialOverride,
  headers: extraHeaders = {},
} = {}) {
  if (tokenRequired && !credentialOverride && session.authMode === 'oauth') {
    if (process.env.ZENIFRA_API_KEY) {
      if (!session.__oauthShadowWarned) process.stderr.write('Aviso: ZENIFRA_API_KEY tem prioridade sobre o perfil OAuth.\n');
      session.__oauthShadowWarned = true;
    } else await prepareOAuthCredential(session, flags);
  }
  let credential = credentialOverride || resolveCredential(session);
  if (!tokenRequired && session.authMode === 'oauth' && credential?.source === 'profile') credential = null;
  if (tokenRequired && !credential) {
    throw new CliError('Voce precisa autenticar primeiro: zenifra auth login, zenifra auth api-key --key <znf_key> ou ZENIFRA_API_KEY.');
  }

  const headers = { Accept: 'application/json' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  for (const [name, value] of Object.entries(extraHeaders)) {
    if (value === undefined) continue;
    const normalizedName = name.toLowerCase();
    if (['authorization', 'x-organization-id', 'content-type'].includes(normalizedName)) {
      throw new CliError(`Header nao permitido: ${name}.`);
    }
    headers[name] = String(value);
  }
  if (credential?.token) {
    headers.Authorization = `Bearer ${credential.token}`;
  }
  if (orgId && credential?.type !== 'api_key') {
    headers['x-organization-id'] = orgId;
  }

  const timeoutMs = httpTimeoutMs();
  let response;
  try {
    response = await fetch(`${apiBaseUrl(session, flags)}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      ...(session.authMode === 'oauth' && credential?.source === 'profile' ? { redirect: 'error' } : {}),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new CliError(`A API da Zenifra nao respondeu em ate ${timeoutMs} ms.`);
    }
    throw new CliError(`Nao foi possivel conectar a API da Zenifra: ${error?.message || 'erro de rede'}.`);
  }

  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text };
    }
  }

  if (!response.ok) {
    const message = publicApiErrorMessage(payload?.message || payload?.error || `Zenifra API retornou HTTP ${response.status}`);
    const httpError = (errorMessage) => new CliError(errorMessage, 1, response.status);
    if (response.status === 401) {
      if (credential?.type === 'api_key') {
        throw httpError(`${message}. Verifique se a API key esta ativa e se o IP atual esta permitido.`);
      }
      throw httpError(`${message}. Rode "zenifra auth login" para renovar sua sessao.`);
    }
    if (response.status === 403 && Object.hasOwn(PUBLIC_ERROR_CODE_MESSAGES, payload?.code)) {
      throw httpError(PUBLIC_ERROR_CODE_MESSAGES[payload.code]);
    }
    if (response.status === 403) {
      throw httpError(missingPermissionMessage(payload, credential) || message);
    }
    if (response.status === 429 && Number.isFinite(Number(payload?.retry_after_seconds))) {
      throw httpError(`${message} Tente novamente em ${Number(payload.retry_after_seconds)} segundo(s).`);
    }
    if (response.status === 402 && path.includes('/metrics') && /support metrics/i.test(String(message))) {
      throw httpError('Este projeto nao possui acesso a metricas.');
    }
    const stateMessage = projectStateMessage(payload);
    if (stateMessage) throw httpError(stateMessage);
    if (Object.hasOwn(PUBLIC_ERROR_CODE_MESSAGES, payload?.code)) {
      throw httpError(PUBLIC_ERROR_CODE_MESSAGES[payload.code]);
    }
    if (String(message).includes('missing x-organization-id')) {
      throw httpError('Organizacao nao selecionada. Rode "zenifra org set" ou use --org <id>.');
    }
    throw httpError(message);
  }

  return payload;
}

function hasValidGitProvidersApiV1(payload) {
  if (payload?.status !== 'success' || !isRecord(payload.data) || payload.data.api_version !== 1 || !Array.isArray(payload.data.providers)) {
    return false;
  }

  return payload.data.providers.every((provider) => (
    isRecord(provider)
    && typeof provider.id === 'string'
    && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(provider.id)
    && typeof provider.available === 'boolean'
    && isRecord(provider.capabilities)
    && typeof provider.capabilities.repositoryDiscovery === 'boolean'
    && typeof provider.capabilities.pushDeploy === 'boolean'
    && typeof provider.capabilities.nativePreviews === 'boolean'
  ));
}

async function supportsNeutralGitRoutes(session, flags, orgId) {
  let payload;
  try {
    payload = await request(session, flags, 'GET', '/git/providers', { orgId });
  } catch (error) {
    if ([404, 405, 501].includes(error?.httpStatus)) return false;
    throw error;
  }

  if (!hasValidGitProvidersApiV1(payload)) {
    throw new CliError('A API retornou uma resposta invalida para as capacidades de origem Git.');
  }
  return true;
}

function hasLegacyGithubSource(project) {
  if (!isRecord(project)) return false;
  // Public Git source projections must never be rewritten as legacy GitHub input.
  // preview.source is separate preview metadata and does not identify the primary project source.
  const genericSourceFields = ['source', 'build', 'git_source', 'git_build'];
  if (genericSourceFields.some((field) => project[field] !== undefined || project.config?.[field] !== undefined)) {
    return false;
  }

  const github = project.github || project.config?.github;
  return isRecord(github)
    && typeof github.repository_owner === 'string'
    && github.repository_owner.trim().length > 0
    && typeof github.repository_name === 'string'
    && github.repository_name.trim().length > 0;
}

async function resolveGitProjectApiPath(session, flags, projectId, orgId) {
  if (await supportsNeutralGitRoutes(session, flags, orgId)) {
    return `/project/${projectId}`;
  }

  const project = await getProject(session, flags, projectId, orgId);
  if (!hasLegacyGithubSource(project)) {
    throw new CliError('Esta API antiga so permite builds e deploys de projetos com uma origem GitHub legada compativel.');
  }
  return `/project/${projectId}/github`;
}

function requiredGitOpaqueId(flags, name, commandKey) {
  const value = flags[name];
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value)) {
    printCommandHelpAndFail(commandKey);
    return null;
  }
  return value;
}

function requiredGitRepositoryPath(flags, commandKey) {
  const value = flags.path;
  const segments = typeof value === 'string' ? value.split('/') : [];
  if (typeof value !== 'string'
    || value.length < 3
    || value.length > 1024
    || segments.length < 2
    || segments.some((segment) => segment.length === 0)
    || /[\u0000-\u001f\u007f-\u009f\\?#%]/u.test(value)) {
    printCommandHelpAndFail(commandKey);
    return null;
  }
  return value;
}

function yesNo(value) {
  if (value === true) return 'sim';
  if (value === false) return 'nao';
  return 'indisponivel';
}

async function handleGitProviders(session, flags) {
  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'GET', '/git/providers', { orgId });
  if (!hasValidGitProvidersApiV1(payload)) {
    throw new CliError('A API retornou uma resposta invalida para o catalogo de provedores Git.');
  }
  if (flags.json) return printJson(payload);

  printTable(payload.data.providers, [
    { label: 'Provedor', value: (provider) => provider.id },
    { label: 'Disponivel', value: (provider) => yesNo(provider.available) },
    { label: 'Descoberta', value: (provider) => yesNo(provider.capabilities.repositoryDiscovery) },
    { label: 'Deploy por branch', value: (provider) => yesNo(provider.capabilities.pushDeploy) },
    { label: 'Deploy por versao', value: (provider) => yesNo(provider.capabilities.versionDeploy) },
  ]);
}

async function fetchGitRuntimeCatalog(session, flags) {
  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'GET', '/git/runtime-catalog', { orgId });
  const runtimes = unwrapData(payload);
  if (!Array.isArray(runtimes)) {
    throw new CliError('A API retornou uma resposta invalida para o catalogo de runtimes Git.');
  }
  return { payload, runtimes };
}

async function handleGitRuntimes(session, flags) {
  const { payload, runtimes } = await fetchGitRuntimeCatalog(session, flags);
  if (flags.json) return printJson(payload);

  printTable(runtimes, [
    { label: 'Runtime', value: (runtime) => runtime.label || runtime.id || '-' },
    { label: 'Versao padrao', value: (runtime) => runtime.default_version || '-' },
    { label: 'Versoes', value: (runtime) => Array.isArray(runtime.versions) ? runtime.versions.map((version) => version.id).join(', ') : '-' },
  ]);
}

async function handleGitConnections(session, flags) {
  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'GET', '/git/connections', { orgId });
  const connections = unwrapData(payload);
  if (!Array.isArray(connections)) {
    throw new CliError('A API retornou uma resposta invalida para as conexoes Git.');
  }
  if (flags.json) return printJson(payload);

  printTable(connections, [
    { label: 'ID', value: (connection) => connection.id || '-' },
    { label: 'Provedor', value: (connection) => connection.provider_id || '-' },
    { label: 'Nome', value: (connection) => connection.display_name || '-' },
    { label: 'Status', value: (connection) => connection.status || '-' },
  ]);
}

async function handleGitRepositoryResolve(session, flags) {
  const connectionId = requiredGitOpaqueId(flags, 'connection', 'git repositories resolve');
  const repositoryPath = requiredGitRepositoryPath(flags, 'git repositories resolve');
  if (!connectionId || !repositoryPath) return;

  const orgId = await resolveOrgId(session, flags);
  const endpoint = '/git/connections/' + encodeURIComponent(connectionId) + '/repositories/resolve';
  const payload = await request(session, flags, 'POST', endpoint, {
    orgId,
    body: { path: repositoryPath },
  });
  if (flags.json) return printJson(payload);

  const repository = unwrapData(payload);
  printTable([repository], [
    { label: 'ID', value: (entry) => entry.id || '-' },
    { label: 'Caminho', value: (entry) => entry.path || '-' },
    { label: 'Branch padrao', value: (entry) => entry.default_branch || '-' },
    { label: 'Privado', value: (entry) => yesNo(entry.private) },
  ]);
}

async function handleGitBranches(session, flags) {
  const connectionId = requiredGitOpaqueId(flags, 'connection', 'git branches');
  const repositoryId = requiredGitOpaqueId(flags, 'repository', 'git branches');
  if (!connectionId || !repositoryId) return;

  const orgId = await resolveOrgId(session, flags);
  const endpoint = '/git/connections/' + encodeURIComponent(connectionId)
    + '/repositories/' + encodeURIComponent(repositoryId) + '/branches';
  const payload = await request(session, flags, 'GET', endpoint, { orgId });
  const branches = unwrapData(payload);
  if (!Array.isArray(branches)) {
    throw new CliError('A API retornou uma resposta invalida para as branches Git.');
  }
  if (flags.json) return printJson(payload);

  printTable(branches, [
    { label: 'Branch', value: (branch) => branch.name || '-' },
    { label: 'Commit', value: (branch) => branch.commit_sha || '-' },
  ]);
}

function printGitProjectSource(data) {
  if (!isRecord(data?.source)) {
    process.stdout.write('Este projeto nao possui uma origem Git generica configurada.\n');
    return;
  }

  const source = data.source;
  const build = isRecord(data.build) ? data.build : {};
  const mode = source.provider_id === 'github' ? null : gitSourceDeploymentMode(source);
  const rows = [
    { field: 'Provedor', value: source.provider_id || '-' },
    { field: 'Repositorio', value: source.repository_path || source.repository_id || '-' },
    { field: 'Branch', value: source.branch || '-' },
    { field: 'Runtime', value: build.runtime ? build.runtime + '@' + (build.version || '-') : '-' },
    { field: 'Modo de deploy', value: mode || (source.provider_id === 'github' ? 'consulte project github' : 'indisponivel') },
  ];
  if (mode === 'tag' || mode === 'release') {
    rows.push(
      { field: 'Padrao de tags', value: source.version_deploy?.tag_pattern || '-' },
      { field: 'Incluir prereleases', value: source.version_deploy?.include_prereleases === true ? 'sim' : 'nao' },
    );
  }
  printTable(rows, [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value },
  ]);
}

async function handleProjectSource(session, flags) {
  const projectId = requireProjectId(flags, 'project source');
  if (!projectId) return;
  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'GET', '/project/' + encodeURIComponent(projectId) + '/source', { orgId });
  const source = unwrapData(payload);
  if (flags.json) return printJson(payload);
  printGitProjectSource(source);
}

async function handleProjectSourceBranches(session, flags) {
  const projectId = requireProjectId(flags, 'project source branches');
  if (!projectId) return;
  const orgId = await resolveOrgId(session, flags);
  const endpoint = '/project/' + encodeURIComponent(projectId) + '/source/branches';
  const payload = await request(session, flags, 'GET', endpoint, { orgId });
  const branches = unwrapData(payload);
  if (!Array.isArray(branches)) {
    throw new CliError('A API retornou uma resposta invalida para as branches da origem Git.');
  }
  if (flags.json) return printJson(payload);
  printTable(branches, [
    { label: 'Branch', value: (branch) => branch.name || '-' },
    { label: 'Commit', value: (branch) => branch.commit_sha || '-' },
  ]);
}

function projectGitSourceInput(source) {
  if (!isRecord(source)
    || typeof source.connection_id !== 'string'
    || typeof source.repository_id !== 'string'
    || typeof source.branch !== 'string'
    || typeof source.auto_deploy !== 'boolean') {
    throw new CliError('A API retornou uma origem Git incompleta; nenhuma alteracao foi enviada.');
  }

  const input = {
    connection_id: source.connection_id,
    repository_id: source.repository_id,
    branch: source.branch,
    auto_deploy: source.auto_deploy,
  };
  if (source.version_deploy === undefined || source.version_deploy === null) return input;
  if (!isRecord(source.version_deploy)) {
    throw new CliError('A API retornou configuracoes de deploy Git invalidas; nenhuma alteracao foi enviada.');
  }
  const versionDeploy = {};
  for (const field of GITHUB_PUBLIC_VERSION_DEPLOY_FIELDS) {
    if (Object.hasOwn(source.version_deploy, field)) versionDeploy[field] = source.version_deploy[field];
  }
  input.version_deploy = versionDeploy;
  return input;
}

function projectGitBuildSettingsInput(build) {
  if (!isRecord(build)) {
    throw new CliError('A API retornou configuracoes de build incompletas; nenhuma alteracao foi enviada.');
  }
  const input = {};
  for (const field of GIT_BUILD_SETTINGS_FIELDS) {
    if (Object.hasOwn(build, field)) input[field] = build[field];
  }
  return input;
}

function gitSourceDeploymentMode(source) {
  const versionDeployEnabled = source?.version_deploy?.enabled === true;
  if (source?.auto_deploy === true && versionDeployEnabled) return null;
  if (source?.auto_deploy === true) return 'branch';
  if (!versionDeployEnabled) return 'manual';
  if (!ALLOWED_GITHUB_VERSION_DEPLOY_EVENTS.has(source.version_deploy.event)) return null;
  return source.version_deploy.event;
}

function projectGitSourceMatches(data, expectedSource, expectedBuild, desired) {
  if (!isRecord(data) || !isRecord(data.source) || !isRecord(data.build)) return false;
  const source = data.source;
  if (source.provider_id !== 'forgejo'
    || source.connection_id !== expectedSource.connection_id
    || source.repository_id !== expectedSource.repository_id
    || source.branch !== expectedSource.branch
    || gitSourceDeploymentMode(source) !== desired.mode) return false;

  if (desired.mode === 'tag' || desired.mode === 'release') {
    if (source.version_deploy?.tag_pattern !== desired.body.version_deploy.tag_pattern
      || (source.version_deploy?.include_prereleases === true) !== desired.includePrereleases) return false;
  }

  return Object.entries(expectedBuild).every(([field, value]) => data.build[field] === value);
}

async function handleProjectSourceDeploySettingsSet(session, flags) {
  const desired = parseGithubDeploySettings(flags);
  const projectId = requireProjectId(flags, 'project source deploy-settings set');
  if (!projectId) return;
  const orgId = await resolveOrgId(session, flags);
  const endpoint = '/project/' + encodeURIComponent(projectId) + '/source';
  let current;
  try {
    current = unwrapData(await request(session, flags, 'GET', endpoint, { orgId }));
  } catch (error) {
    if (error?.httpStatus === 404) {
      throw new CliError('A origem Git generica nao esta disponivel para este projeto ou API. Para projetos GitHub legados, use "zenifra project github deploy-settings set".', 1, 404);
    }
    throw error;
  }

  if (!isRecord(current?.source) || !isRecord(current?.build)) {
    throw new CliError('Este projeto nao tem uma origem Git generica configurada. Configure-a antes de alterar o modo de deploy.');
  }
  if (current.source.provider_id === 'github') {
    throw new CliError('Esta origem GitHub nao pode ser alterada por este comando. Consulte e altere com "zenifra project github deploy-settings set".');
  }
  if (current.source.provider_id !== 'forgejo') {
    throw new CliError('O provedor da origem nao e suportado por este comando; nenhuma alteracao foi enviada.');
  }
  if (desired.mode === 'branch' && current.capabilities?.pushDeploy !== true) {
    throw new CliError('A origem Git nao oferece deploy automatico por branch.');
  }
  if ((desired.mode === 'tag' || desired.mode === 'release') && current.capabilities?.versionDeploy !== true) {
    throw new CliError('A origem Git nao oferece deploy automatico por tag ou release.');
  }

  const source = projectGitSourceInput(current.source);
  const build = projectGitBuildSettingsInput(current.build);
  source.auto_deploy = desired.body.auto_deploy;
  delete source.version_deploy;
  if (desired.mode === 'tag' || desired.mode === 'release') {
    source.version_deploy = desired.body.version_deploy;
  }
  const expectedSource = {
    connection_id: source.connection_id,
    repository_id: source.repository_id,
    branch: source.branch,
  };

  await request(session, flags, 'PUT', endpoint, {
    orgId,
    body: { source, build },
  });
  const confirmed = unwrapData(await request(session, flags, 'GET', endpoint, { orgId }));
  if (!projectGitSourceMatches(confirmed, expectedSource, build, desired)) {
    throw new CliError('A configuracao solicitada nao foi confirmada pela API. Consulte "zenifra project source".');
  }

  if (flags.json) return printJson({ status: 'success', data: confirmed });
  process.stdout.write('Configuracao de deploy da origem Git confirmada: ' + desired.mode
    + ((desired.mode === 'tag' || desired.mode === 'release') ? ' (' + desired.body.version_deploy.tag_pattern + ')' : '') + '.\n');
}

function unwrapData(payload) {
  return payload?.data ?? payload;
}

function pickToken(payload) {
  return payload?.data?.token || payload?.data?.access_token || payload?.token || payload?.access_token;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printTable(rows, columns) {
  if (!rows.length) {
    process.stdout.write('Nenhum registro encontrado.\n');
    return;
  }

  const widths = columns.map((column) => Math.max(
    column.label.length,
    ...rows.map((row) => String(column.value(row) ?? '').length),
  ));

  process.stdout.write(`${columns.map((column, index) => column.label.padEnd(widths[index])).join('  ')}\n`);
  process.stdout.write(`${widths.map((width) => '-'.repeat(width)).join('  ')}\n`);

  for (const row of rows) {
    process.stdout.write(`${columns.map((column, index) => String(column.value(row) ?? '').padEnd(widths[index])).join('  ')}\n`);
  }
}

function formatMetricNumber(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'indisponivel';
  return String(value);
}

function formatBytes(value, suffix = '') {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'indisponivel';

  const numericValue = Number(value);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unitIndex = 0;
  let normalizedValue = numericValue;
  while (normalizedValue >= 1024 && unitIndex < units.length - 1) {
    normalizedValue /= 1024;
    unitIndex += 1;
  }

  const digits = normalizedValue >= 100 ? 0 : normalizedValue >= 10 ? 1 : 2;
  const formattedValue = Number(normalizedValue.toFixed(digits)).toString();
  return `${formattedValue} ${units[unitIndex]}${suffix}`;
}

function formatPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'indisponivel';
  return `${Number((Number(value) * 100).toFixed(2))}%`;
}

function managedDatabaseMetricRows(metrics) {
  const native = metrics?.valkey;
  const rows = [
    { field: 'Instancia', value: metrics?.instance || '-' },
    { field: 'Disponibilidade', value: metrics?.availability || 'indisponivel' },
    { field: 'Observado em', value: metrics?.observed_at || 'indisponivel' },
    { field: 'CPU', value: formatMetricNumber(metrics?.cpu) },
    { field: 'Memoria', value: formatBytes(metrics?.memory) },
  ];

  if (!native) {
    rows.push({ field: 'Metricas do banco', value: 'indisponivel' });
    return rows;
  }

  rows.push(
    { field: 'Perfil', value: native.profile || '-' },
    { field: 'Memoria usada', value: formatBytes(native.memory?.used_bytes) },
    { field: 'Pico de memoria', value: formatBytes(native.memory?.peak_bytes) },
    { field: 'Limite de memoria', value: formatBytes(native.memory?.limit_bytes) },
    { field: 'Fragmentacao', value: formatMetricNumber(native.memory?.fragmentation_ratio) },
    { field: 'Clientes conectados', value: formatMetricNumber(native.clients?.connected) },
    { field: 'Clientes bloqueados', value: formatMetricNumber(native.clients?.blocked) },
    { field: 'Operacoes por segundo', value: formatMetricNumber(native.activity?.operations_per_second) },
    { field: 'Entrada', value: formatBytes(native.activity?.input_bytes_per_second, '/s') },
    { field: 'Saida', value: formatBytes(native.activity?.output_bytes_per_second, '/s') },
    { field: 'Chaves expiradas', value: formatMetricNumber(native.keys?.expired_total) },
    { field: 'Chaves removidas', value: formatMetricNumber(native.keys?.evicted_total) },
    { field: 'Uptime', value: `${formatMetricNumber(native.uptime_seconds)} s` },
  );

  if (native.cache) {
    rows.push(
      { field: 'Cache hits', value: formatMetricNumber(native.cache.hits_total) },
      { field: 'Cache misses', value: formatMetricNumber(native.cache.misses_total) },
      { field: 'Hit ratio', value: formatPercent(native.cache.hit_ratio) },
    );
  }

  if (native.key_value) {
    rows.push(
      { field: 'Total de chaves', value: formatMetricNumber(native.key_value.keys_total) },
      { field: 'Chaves com expiracao', value: formatMetricNumber(native.key_value.keys_with_expiration) },
    );
  }

  if (native.reliability) {
    const replication = native.reliability.replication;
    const persistence = native.reliability.persistence;
    if (replication) {
      rows.push(
        { field: 'Replicacao', value: replication.status || 'indisponivel' },
        { field: 'Repl. disponiveis', value: formatMetricNumber(replication.replicas_available) },
        { field: 'Repl. esperadas', value: formatMetricNumber(replication.replicas_expected) },
        { field: 'Lag', value: replication.lag_seconds === null || replication.lag_seconds === undefined ? 'indisponivel' : `${replication.lag_seconds} s` },
      );
    }
    if (persistence) {
      rows.push(
        { field: 'Persistencia', value: persistence.status || 'indisponivel' },
        { field: 'Persistencia ativa', value: persistence.enabled === null || persistence.enabled === undefined ? 'indisponivel' : persistence.enabled ? 'sim' : 'nao' },
        { field: 'Ultimo sucesso', value: persistence.last_success_at || 'indisponivel' },
      );
    }
  }

  return rows;
}

function printManagedDatabaseMetrics(metrics) {
  printTable(managedDatabaseMetricRows(metrics), [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value },
  ]);
}

function printMetricsCapabilities(capabilities) {
  const groups = Array.isArray(capabilities?.groups) && capabilities.groups.length > 0
    ? capabilities.groups.join(', ')
    : 'nenhum';
  const history = capabilities?.history
    ? `${capabilities.history.retention_seconds} s de retencao`
    : 'indisponivel';

  printTable([
    { field: 'Acesso', value: capabilities?.access || 'indisponivel' },
    { field: 'Grupos', value: groups },
    { field: 'Atualizacao', value: capabilities?.refresh_seconds === null || capabilities?.refresh_seconds === undefined ? 'indisponivel' : `${capabilities.refresh_seconds} s` },
    { field: 'Historico', value: history },
  ], [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value },
  ]);
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.projects)) return value.projects;
  if (Array.isArray(value?.organizations)) return value.organizations;
  if (Array.isArray(value?.builds)) return value.builds;
  if (Array.isArray(value?.deployments)) return value.deployments;
  return [];
}

function idOf(item) {
  return item?.id || item?.organization_id || item?.project_id || '';
}

function projectIdOf(project) {
  return project?.project_id || idOf(project);
}

function buildIdOf(build) {
  return build?.id || build?.build_id || '';
}

function buildLogLineOf(log) {
  const timestamp = log?.timestamp ? new Date(log.timestamp).toISOString() : new Date().toISOString()
  const step = log?.step || 'build'
  const message = log?.message || ''
  return `[${timestamp}] ${step}: ${message}`
}

function requireProjectId(flags, commandKey) {
  if (!flags.project || flags.project === true) {
    printCommandHelpAndFail(commandKey)
    return null
  }
  return String(flags.project);
}

function maskEnvValue(value) {
  if (value === undefined || value === null) return '';
  return '********';
}

function envsForOutput(envs, { showValues = false } = {}) {
  return asArray(envs).map((env) => ({
    ...env,
    value: showValues ? env.value : maskEnvValue(env.value),
  }));
}

const PROJECT_INFO_SECRET_FIELD = /(?:^|_)(?:api_?key|access_?token|refresh_?token|secret|password|credential|connection_string|private_?jwk)(?:$|_)/i;

function projectInfoForOutput(value, key = '') {
  if (key === 'envs' && Array.isArray(value)) return envsForOutput(value);
  if (Array.isArray(value)) return value.map((item) => projectInfoForOutput(item, key));
  if (!value || typeof value !== 'object') return PROJECT_INFO_SECRET_FIELD.test(key) ? maskEnvValue(value) : value;
  return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [
    entryKey,
    PROJECT_INFO_SECRET_FIELD.test(entryKey) ? maskEnvValue(entryValue) : projectInfoForOutput(entryValue, entryKey),
  ]));
}

function formatPublicUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
}

function printEnvs(envs, flags) {
  const output = envsForOutput(envs, { showValues: Boolean(flags.showValues) });
  if (flags.json) return printJson(output);
  printTable(output, [
    { label: 'Nome', value: (env) => env.name || '-' },
    { label: 'Valor', value: (env) => env.value || '-' },
  ]);
}

function isJobProject(project) {
  return project?.type_project === 'job' || project?.config?.type_project === 'job';
}

const JOB_INFO_HIDDEN_KEYS = new Set(['domain', 'url', 'exposure', 'port', 'instances']);
const JOB_CONFIG_HIDDEN_KEYS = new Set(['exposure', 'port', 'instances', 'network_access', 'domain', 'custom_domains', 'autoscaling', 'healthcheck']);
const INTERNAL_PROJECT_KEYS = new Set([
  'current_instances',
  'runtime_name',
  'namespace',
  'k8s_job_name',
]);

function sanitizePublicProjectValue(value) {
  if (Array.isArray(value)) return value.map(sanitizePublicProjectValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !INTERNAL_PROJECT_KEYS.has(key))
    .map(([key, entryValue]) => [key, sanitizePublicProjectValue(entryValue)]));
}

function sanitizeJobConfigInfo(value) {
  if (Array.isArray(value)) return value.map(sanitizeJobConfigInfo);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !JOB_CONFIG_HIDDEN_KEYS.has(key))
    .map(([key, entryValue]) => [key, sanitizeJobConfigInfo(entryValue)]));
}

function sanitizePublicProject(project) {
  const sanitized = sanitizePublicProjectValue(project);
  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) return sanitized;
  return Object.fromEntries(Object.entries(sanitized)
    .filter(([key]) => !JOB_INFO_HIDDEN_KEYS.has(key))
    .map(([key, value]) => [key, key === 'config' ? sanitizeJobConfigInfo(value) : value]));
}

function sanitizeJobProjectResponse(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  if (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
    return { ...payload, data: sanitizePublicProject(payload.data) };
  }
  return sanitizePublicProjectValue(payload);
}

function publicProjectsData(data) {
  if (Array.isArray(data)) return data.map((project) => isJobProject(project) ? sanitizePublicProject(project) : project);
  if (!data || typeof data !== 'object') return data;
  return {
    ...data,
    projects: Array.isArray(data.projects)
      ? data.projects.map((project) => isJobProject(project) ? sanitizePublicProject(project) : project)
      : data.projects,
  };
}

function printProject(project) {
  const managedService = project.managed_service;
  const isManagedDatabase = project.type_project === 'valkey' || managedService?.engine === 'valkey';
  const isJob = isJobProject(project);
  const rows = [
    { label: 'ID', value: projectIdOf(project) || '-' },
    { label: 'Nome', value: project.name || '-' },
    { label: 'Status', value: project.status || '-' },
    { label: 'Tipo', value: project.type_project || '-' },
    { label: 'Plano', value: project.plan || '-' },
  ];

  if (isJob) {
    const schedule = project.job || project.config?.job || {};
    rows.push(
      { label: 'Agendamento', value: schedule.cron || '-' },
      { label: 'Armazenamento', value: project.storage?.persistent === true || project.config?.storage?.persistent === true ? 'persistente' : 'efemero' },
    );
  } else if (isManagedDatabase) {
    rows.push(
      { label: 'Perfil', value: managedService?.profile || '-' },
      { label: 'Versao', value: managedService?.version || '-' },
      { label: 'Persistente', value: managedService?.topology?.persistent === true ? 'sim' : 'nao' },
      { label: 'Instancias', value: project.instances ?? '-' },
    );
  } else {
    rows.push(
      { label: 'Exposicao', value: project.exposure || '-' },
      { label: 'URL', value: projectUrlOf(project) || '-' },
      { label: 'Imagem', value: project.image || '-' },
      { label: 'Instancias', value: project.instances ?? '-' },
      { label: 'Instancias atuais', value: project.additional_info?.current_instances ?? '-' },
    );
  }

  for (const row of rows) {
    process.stdout.write(`${row.label}: ${row.value}\n`);
  }
}

function projectUrlOf(project) {
  const domain = project?.domain || project?.url || '';
  if (!domain) return '';
  return /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
}

function printLogs(logs, flags) {
  if (flags.json) return printJson(logs);
  if (Array.isArray(logs)) {
    process.stdout.write(`${logs.filter(Boolean).join('\n')}\n`);
    return;
  }
  process.stdout.write(`${logs || ''}${String(logs || '').endsWith('\n') ? '' : '\n'}`);
}

async function getOrganizations(session, flags) {
  requireUserSession(session, 'Listar organizacoes');
  return asArray(unwrapData(await request(session, flags, 'GET', '/organizations')));
}

async function resolveOrgId(session, flags, { interactive = true } = {}) {
  if (hasApiKeyCredential(session)) return undefined;
  if (flags.org) return String(flags.org);
  if (session.selectedOrganizationId) return session.selectedOrganizationId;
  if (!interactive) throw new CliError('Organizacao nao selecionada. Rode "zenifra org set" ou use --org <id>.');

  const organizations = await getOrganizations(session, flags);
  if (organizations.length === 0) {
    throw new CliError('Nenhuma organizacao disponivel para este usuario.');
  }
  if (organizations.length === 1) {
    session.selectedOrganizationId = idOf(organizations[0]);
    await persistSession(session);
    return session.selectedOrganizationId;
  }

  process.stdout.write('Selecione a organizacao ativa:\n');
  organizations.forEach((org, index) => {
    process.stdout.write(`  ${index + 1}. ${org.name || org.organization?.name || idOf(org)} (${idOf(org)})\n`);
  });

  const answer = await prompt('Numero da organizacao').catch(() => '');
  const selected = organizations[Number(answer) - 1];
  if (!selected) {
    throw new CliError(`${answer ? 'Organizacao invalida.' : 'Nenhuma organizacao escolhida.'} Escolha uma com "zenifra org set --org <id>"${profileFlagHint(session)} ou use --org <id> no comando:\n${formatOrganizationList(organizations)}`);
  }

  session.selectedOrganizationId = idOf(selected);
  await persistSession(session);
  return session.selectedOrganizationId;
}

function organizationNameOf(org) {
  return org?.name || org?.organization?.name || '';
}

function formatOrganizationList(organizations) {
  return organizations.map((org) => `  ${idOf(org)}${organizationNameOf(org) ? `  ${organizationNameOf(org)}` : ''}`).join('\n');
}

// Commands that act on a profile other than the active one need --profile to reach it.
function profileFlagHint(session) {
  const name = getProfileName(session);
  return name && name !== getStore(session).activeProfile ? ` --profile ${name}` : '';
}

async function saveLoginOrganization(target, orgId) {
  target.selectedOrganizationId = orgId;
  await persistSession(target);
  process.stdout.write(`Organizacao ativa: ${orgId}\n`);
}

/**
 * Picks the organization right after a login, without ever failing the login itself: --org wins (checked against the
 * user's organizations), a single organization is chosen alone, several ask in a terminal and, without one, the session
 * stays saved with the list and the command to choose.
 */
async function chooseOrganizationAfterLogin(target, flags) {
  const requested = flags.org && flags.org !== true ? String(flags.org) : undefined;
  if (!requested && target.selectedOrganizationId) return;
  if (process.env.ZENIFRA_API_KEY) {
    if (requested) await saveLoginOrganization(target, requested);
    return;
  }
  const chooseLater = `"zenifra org set --org <id>"${profileFlagHint(target)}`;
  let organizations;
  try {
    organizations = await getOrganizations(target, flags);
  } catch (error) {
    if (requested) return saveLoginOrganization(target, requested);
    process.stderr.write(`Login salvo, mas nao foi possivel listar as organizacoes: ${error.message}\nRode "zenifra orgs" e escolha com ${chooseLater}.\n`);
    return;
  }
  if (requested) {
    if (!organizations.some((org) => idOf(org) === requested)) {
      throw new CliError(`Login salvo, mas a organizacao ${requested} nao esta disponivel para este usuario. Escolha uma com ${chooseLater}:\n${formatOrganizationList(organizations)}`);
    }
    return saveLoginOrganization(target, requested);
  }
  if (organizations.length === 0) {
    process.stderr.write('Login salvo, mas este usuario ainda nao participa de nenhuma organizacao. Crie ou aceite um convite no console.\n');
    return;
  }
  if (organizations.length === 1) return saveLoginOrganization(target, idOf(organizations[0]));
  if (!process.stdin.isTTY) {
    process.stderr.write(`Login salvo. Este usuario tem ${organizations.length} organizacoes e nenhuma foi escolhida (terminal sem interacao). Escolha uma com ${chooseLater} ou passe --org <id> no login:\n${formatOrganizationList(organizations)}\n`);
    return;
  }
  process.stdout.write('Selecione a organizacao ativa:\n');
  organizations.forEach((org, index) => {
    process.stdout.write(`  ${index + 1}. ${organizationNameOf(org) || idOf(org)} (${idOf(org)})\n`);
  });
  const answer = await prompt('Numero da organizacao').catch(() => '');
  const selected = organizations[Number(answer) - 1];
  if (!selected) {
    process.stderr.write(`Organizacao nao escolhida. O login foi salvo; escolha depois com ${chooseLater}.\n`);
    return;
  }
  return saveLoginOrganization(target, idOf(selected));
}

/** auth login and auth api-key only switch the active profile when there is none yet, or with --activate. */
function loginActivatesProfile(session, flags) {
  const store = getStore(session);
  const targetName = flags.profile ? normalizeProfileName(flags.profile) : getProfileName(session) || DEFAULT_PROFILE_NAME;
  return flags.activate === true || !store.activeProfile || !store.profiles[store.activeProfile] || store.activeProfile === targetName;
}

function reportInactiveLoginProfile(session, target) {
  const name = getProfileName(target);
  const active = getStore(session).activeProfile;
  if (!name || !active || name === active) return;
  process.stdout.write(`Perfil "${name}" salvo. O perfil ativo continua "${active}" (usado pelos comandos sem --profile). Para usar "${name}": --profile ${name}, ZENIFRA_PROFILE=${name} ou "zenifra profile use ${name}".\n`);
}

/**
 * With --no-browser in a terminal, the person may open the address on another computer: the browser then fails on
 * 127.0.0.1 and the address it shows is pasted here. The local listener keeps working; the first valid answer wins.
 */
function startPastedCallbackReader(submitCallback, onCancel) {
  process.stdout.write('\nSe o navegador estiver em outro computador, ele vai mostrar erro em 127.0.0.1; copie o endereco inteiro da barra e cole aqui.\n');
  const reader = readline.createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    reader.close();
  };
  reader.on('SIGINT', () => { close(); onCancel(); });
  reader.on('close', () => { closed = true; });
  reader.on('line', (line) => {
    if (!line.trim()) { reader.prompt(); return; }
    const result = submitCallback(line);
    if (result.accepted) {
      process.stdout.write('Retorno recebido. Concluindo o login...\n');
      close();
      return;
    }
    process.stderr.write(`${result.message}\n`);
    reader.prompt();
  });
  reader.setPrompt('Endereco de retorno> ');
  reader.prompt();
  return { close };
}

const OAUTH_PASTE_TIMEOUT_MS = 600_000;

async function handleOAuthLogin(session, flags) {
  if (['email', 'password', 'code', 'totp', 'challengeToken', 'key'].some(key => flags[key])) {
    throw new CliError('Use --oauth sem senha, codigo ou API key.');
  }
  const target = ensureProfile(session, flags.profile, { activate: loginActivatesProfile(session, flags) });
  const base = apiBaseUrl(target, flags);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  // Pasting is offered only to a person at a terminal; without one (pipes, automations) only the listener runs.
  const pasteEnabled = Boolean(flags.noBrowser) && Boolean(process.stdin.isTTY);
  let pasteReader;
  process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
  try {
    const login = await oauthLogin(base, { readOnly: Boolean(flags.readOnly), signal: controller.signal,
      ...(pasteEnabled ? { timeoutMs: OAUTH_PASTE_TIMEOUT_MS } : {}),
      onAuthorize: async (url, { submitCallback } = {}) => {
        process.stdout.write(`Abra este endereco no navegador para entrar:\n${url}\n`);
        if (!flags.noBrowser) {
          const opened = await openBrowser(url);
          if (!opened) process.stderr.write('Nao foi possivel abrir o navegador. Abra o endereco acima manualmente.\n');
        }
        if (pasteEnabled && submitCallback) pasteReader = startPastedCallbackReader(submitCallback, cancel);
      },
    });
    pasteReader?.close();
    if (controller.signal.aborted) throw new CliError('Login OAuth cancelado.');
    Object.assign(target, login, { apiBaseUrl: base, selectedOrganizationId: undefined, updatedAt: new Date().toISOString() });
    await persistSession(target, { signal: controller.signal });
    if (controller.signal.aborted) throw new CliError('Login OAuth cancelado.');
    process.stdout.write('Login OAuth realizado com sucesso.\n');
    if (process.env.ZENIFRA_API_KEY) process.stderr.write('Aviso: ZENIFRA_API_KEY tem prioridade sobre este perfil OAuth nos comandos.\n');
  } finally {
    pasteReader?.close();
    process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel);
  }
  try {
    await chooseOrganizationAfterLogin(target, flags);
  } finally {
    Object.assign(session, buildSession(target.__store));
    reportInactiveLoginProfile(session, target);
  }
}

async function prepareOAuthCredential(session, flags) {
  validateOAuthProfile(session.oauth, apiBaseUrl(session, flags));
  if (!Number.isFinite(session.oauth.expiresAt)) throw new CliError('Perfil OAuth invalido. Faca login novamente.');
  await withProfileLock(SESSION_DIR, async () => {
    const store = await readCurrentProfileStore();
    const current = store.profiles[getProfileName(session)];
    if (current?.authMode !== 'oauth' || !current.accessToken) throw new CliError('Sessao OAuth encerrada. Faca login novamente.');
    validateOAuthProfile(current.oauth, apiBaseUrl(session, flags));
    if (!Number.isFinite(current.oauth.expiresAt)) throw new CliError('Perfil OAuth invalido. Faca login novamente.');
    if (current.oauth.expiresAt <= Date.now() + 30_000) {
      Object.assign(current, await refreshOAuth(current.oauth), { updatedAt: new Date().toISOString() });
      await saveProfileStore(store);
    } else profileBaseline = structuredClone(store);
    Object.assign(session, current, { __store: store });
  });
}

async function handleLogin(session, flags) {
  if (flags.oauth) return handleOAuthLogin(session, flags);
  if (flags.readOnly || flags.noBrowser) throw new CliError('--read-only e --no-browser exigem --oauth.');
  const targetSession = ensureProfile(session, flags.profile, { activate: loginActivatesProfile(session, flags) });
  const email = String(flags.email || await prompt('Email'));
  const password = String(flags.password || await promptHidden('Senha'));

  const loginPayload = await request(targetSession, flags, 'PATCH', '/authentication', {
    tokenRequired: false,
    body: { email, password },
  });

  let payload = loginPayload;
  const directToken = pickToken(loginPayload);

  if (!directToken) {
    const loginData = unwrapData(loginPayload);

    if (!loginData?.requires_challenge) {
      throw new CliError('Login nao retornou token nem desafio de autenticacao.');
    }

    const challengeToken = String(flags.challengeToken || loginData.challenge_token || '');
    if (!challengeToken) {
      throw new CliError('Login exigiu desafio, mas a API nao retornou challenge_token.');
    }

    const challengeType = loginData.challenge_type || 'email_code';
    const destination = loginData.masked_destination ? ` (${loginData.masked_destination})` : '';
    const label = challengeType === 'totp_app'
      ? 'Codigo do app autenticador'
      : `Codigo de verificacao${destination}`;
    const code = String(flags.code || flags.totp || await prompt(label));

    payload = await request(targetSession, flags, 'POST', '/authentication/challenge/verify', {
      tokenRequired: false,
      body: {
        challenge_token: challengeToken,
        code,
      },
    });
  }

  const accessToken = pickToken(payload);
  if (!accessToken) {
    throw new CliError('Login concluido sem token na resposta. Verifique o contrato de /authentication/challenge/verify.');
  }

  const nextSession = {
    ...targetSession,
    accessToken,
    apiKey: undefined,
    authMode: 'access_token',
    apiBaseUrl: apiBaseUrl(targetSession, flags),
    selectedOrganizationId: targetSession.selectedOrganizationId,
    updatedAt: new Date().toISOString(),
  };

  await persistSession(nextSession);
  process.stdout.write('Login realizado com sucesso.\n');
  try {
    await chooseOrganizationAfterLogin(nextSession, flags);
  } finally {
    Object.assign(session, buildSession(nextSession.__store));
    reportInactiveLoginProfile(session, nextSession);
  }
}

async function handleApiKeyLogin(session, flags) {
  const apiKey = String(flags.key || await promptHidden('API key Zenifra'));

  if (!apiKey.startsWith('znf_')) {
    throw new CliError('API key invalida. As API keys globais da Zenifra comecam com "znf_".');
  }

  const targetSession = ensureProfile(session, flags.profile, { activate: loginActivatesProfile(session, flags) });
  const nextSession = {
    ...targetSession,
    accessToken: undefined,
    selectedOrganizationId: undefined,
    apiKey,
    authMode: 'api_key',
    apiBaseUrl: apiBaseUrl(targetSession, flags),
    updatedAt: new Date().toISOString(),
  };

  await persistSession(nextSession);
  Object.assign(session, buildSession(nextSession.__store));
  process.stdout.write('API key salva com sucesso. Ela sera usada em comandos de automacao.\n');
  reportInactiveLoginProfile(session, nextSession);
}

async function handleLogout(session, flags) {
  const targetName = flags.profile || getProfileName(session);
  if (!targetName) {
    throw new CliError('Nenhum perfil ativo configurado. Crie um perfil com "zenifra profile add" ou autentique com "zenifra auth login".');
  }
  const target = requireExistingProfile(session, targetName);
  if (target.authMode === 'oauth') {
    await withProfileLock(SESSION_DIR, async () => {
      const store = await readCurrentProfileStore();
      const current = store.profiles[getProfileName(target)];
      if (current?.authMode !== 'oauth') throw new CliError('Perfil alterado. Repita o logout.');
      if (flags.revoke) await revokeOAuth(current.oauth, apiBaseUrl(target, flags));
      Object.assign(current, { oauth: undefined, accessToken: undefined, apiKey: undefined,
        selectedOrganizationId: undefined, authMode: 'api_key', updatedAt: new Date().toISOString() });
      session.__store = await saveProfileStore(store);
      if (target.__profileName === getProfileName(session)) Object.assign(session, buildSession(session.__store));
    });
    process.stdout.write(`Autenticacao removida do perfil ${target.__profileName}${flags.revoke ? ' e conexao OAuth revogada' : ''}.\n`);
    return;
  }
  if (flags.revoke) {
    if (!target.accessToken) {
      throw new CliError('A revogacao exige um perfil autenticado por login de usuario; API keys devem ser revogadas na organizacao.');
    }
    await request(target, flags, 'DELETE', '/authentication', {
      credential: {
        token: target.accessToken,
        type: 'user',
        source: 'profile',
      },
    });
  }
  target.oauth = undefined;
  target.accessToken = undefined;
  target.apiKey = undefined;
  target.selectedOrganizationId = undefined;
  target.authMode = 'api_key';
  target.updatedAt = new Date().toISOString();
  await persistSession(target);
  if (target.__profileName === getProfileName(session)) {
    Object.assign(session, buildSession(target.__store));
  }
  process.stdout.write(`Autenticacao removida do perfil ${target.__profileName}${flags.revoke ? ' e sessoes de usuario revogadas' : ''}.\n`);
}

function maskApiKey(value) {
  if (!value) return '-';
  if (value.length <= 12) return '********';
  return `${value.slice(0, 8)}...${value.slice(-4)}`;
}

function profileOutput(profile, activeName) {
  return {
    name: profile.name,
    description: profile.description || '',
    auth_mode: profile.authMode === 'oauth' ? 'oauth' : profile.accessToken ? 'access_token' : profile.apiKey ? 'api_key' : profile.authMode || 'api_key',
    api_base_url: profile.apiBaseUrl || DEFAULT_API_BASE_URL,
    selected_organization_id: profile.selectedOrganizationId,
    has_api_key: Boolean(profile.apiKey),
    has_access_token: Boolean(profile.accessToken),
    api_key_masked: maskApiKey(profile.apiKey),
    active: profile.name === activeName,
    updated_at: profile.updatedAt,
  };
}

async function handleProfileList(session, flags) {
  const store = getStore(session);
  const profiles = Object.values(store.profiles)
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((profile) => profileOutput(profile, store.activeProfile));

  if (flags.json) return printJson(profiles);
  printTable(profiles, [
    { label: 'Nome', value: (profile) => profile.name },
    { label: 'Tipo', value: (profile) => profile.auth_mode },
    { label: 'API base', value: (profile) => profile.api_base_url },
    { label: 'Ativo', value: (profile) => (profile.active ? 'yes' : 'no') },
    { label: 'Descricao', value: (profile) => profile.description || '-' },
  ]);
}

async function handleProfileShow(session, flags, positional = []) {
  const targetName = positional[2] || flags.name || getProfileName(session);
  if (!targetName) {
    throw new CliError('Nenhum perfil ativo configurado.');
  }
  const target = requireExistingProfile(session, targetName);
  const output = profileOutput(target, target.__store.activeProfile);

  if (flags.json) return printJson(output);
  process.stdout.write(`Nome: ${output.name}\n`);
  process.stdout.write(`Descricao: ${output.description || '-'}\n`);
  process.stdout.write(`Tipo: ${output.auth_mode}\n`);
  process.stdout.write(`API base: ${output.api_base_url}\n`);
  process.stdout.write(`Ativo: ${output.active ? 'sim' : 'nao'}\n`);
  process.stdout.write(`API key: ${output.api_key_masked}\n`);
  process.stdout.write(`Token de login: ${output.has_access_token ? 'salvo' : '-'}\n`);
  process.stdout.write(`Organizacao ativa: ${output.selected_organization_id || '-'}\n`);
}

async function handleProfileUse(session, flags, positional = []) {
  const targetName = positional[2] || flags.name;
  if (!targetName) {
    printCommandHelpAndFail('profile use')
    return
  }
  activateProfileSession(session, targetName);
  await writeProfileStore(getStore(session));
  if (flags.json) return printJson({ active_profile: getProfileName(session) });
  process.stdout.write(`Perfil ativo: ${getProfileName(session)}\n`);
}

async function promptProfileAddInput(flags) {
  const name = normalizeProfileName(flags.name || await prompt('Nome do perfil'));
  const description = String(flags.description ?? await prompt('Descricao do perfil'));
  const apiBase = normalizeApiBaseUrl(flags.apiBase || await prompt('API base', DEFAULT_API_BASE_URL));
  const mode = normalizeFreeText(String(flags.mode || await prompt('Modo do perfil', 'api-key')));
  if (!['api-key', 'login'].includes(mode)) {
    throw new CliError('Modo de perfil invalido. Use "api-key" ou "login".');
  }
  return { name, description, apiBase, mode };
}

async function handleProfileAdd(session, flags) {
  const { name, description, apiBase, mode } = await promptProfileAddInput(flags);
  const targetSession = ensureProfile(session, name, { activate: true });
  targetSession.description = description;
  targetSession.apiBaseUrl = apiBase;
  if (mode === 'api-key') {
    const apiKey = String(flags.key || await promptHidden('API key Zenifra'));
    if (!apiKey.startsWith('znf_')) {
      throw new CliError('API key invalida. As API keys globais da Zenifra comecam com "znf_".');
    }
    targetSession.apiKey = apiKey;
    targetSession.accessToken = undefined;
    targetSession.selectedOrganizationId = undefined;
    targetSession.authMode = 'api_key';
    targetSession.updatedAt = new Date().toISOString();
    await persistSession(targetSession);
    Object.assign(session, buildSession(targetSession.__store));
  } else {
    targetSession.description = description;
    targetSession.apiBaseUrl = apiBase;
    targetSession.updatedAt = new Date().toISOString();
    await persistSession(targetSession);
    Object.assign(session, buildSession(targetSession.__store));
    await handleLogin(session, { ...flags, profile: name, apiBase });
  }
  const output = profileOutput(requireExistingProfile(session, name), getStore(session).activeProfile);
  if (flags.json) return printJson(output);
  process.stdout.write(`Perfil ${name} salvo e definido como ativo.\n`);
}

async function handleProfileEdit(session, flags, positional = []) {
  const targetName = positional[2] || flags.name;
  if (!targetName) {
    printCommandHelpAndFail('profile edit')
    return
  }
  const target = requireExistingProfile(session, targetName);
  target.description = String(flags.description ?? await prompt('Descricao do perfil', target.description || ''));
  target.apiBaseUrl = normalizeApiBaseUrl(flags.apiBase || await prompt('API base', target.apiBaseUrl || DEFAULT_API_BASE_URL));
  target.updatedAt = new Date().toISOString();
  await persistSession(target);
  if (target.__profileName === getProfileName(session)) {
    Object.assign(session, buildSession(target.__store));
  }
  const output = profileOutput(target, target.__store.activeProfile);
  if (flags.json) return printJson(output);
  process.stdout.write(`Perfil ${target.__profileName} atualizado.\n`);
}

async function handleProfileRemove(session, flags, positional = []) {
  const targetName = positional[2] || flags.name;
  if (!targetName) {
    printCommandHelpAndFail('profile remove')
    return
  }
  const normalizedName = normalizeProfileName(targetName);
  const store = getStore(session);
  if (!store.profiles[normalizedName]) {
    throw new CliError(`Perfil nao encontrado: ${normalizedName}`);
  }
  if (store.activeProfile === normalizedName) {
    throw new CliError('Nao e permitido remover o perfil ativo. Use "zenifra profile use <name>" para trocar antes.');
  }
  delete store.profiles[normalizedName];
  session.__store = await writeProfileStore(store);
  if (flags.json) return printJson({ removed: normalizedName });
  process.stdout.write(`Perfil ${normalizedName} removido.\n`);
}

async function handleOrgs(session, flags) {
  const organizations = await getOrganizations(session, flags);
  if (flags.json) return printJson(organizations);
  printTable(organizations, [
    { label: 'ID', value: idOf },
    { label: 'Nome', value: (org) => org.name || org.organization?.name || '-' },
    { label: 'Role', value: (org) => org.role || '-' },
    { label: 'Status', value: (org) => org.status || '-' },
  ]);
}

async function handleWhoami(session, flags) {
  if (!getProfileName(session)) {
    throw new CliError('Nenhum perfil ativo configurado. Crie um perfil com "zenifra profile add" ou autentique com "zenifra auth login".');
  }
  const profile = profileOutput(session, getStore(session).activeProfile);
  const effectiveCredential = resolveCredential(session);
  const usingApiKey = effectiveCredential?.type === 'api_key';
  const selectedOrganizationId = usingApiKey ? null : profile.selected_organization_id || null;
  let organizationName = null;

  if (selectedOrganizationId && !hasApiKeyCredential(session) && session.accessToken) {
    const organizations = await getOrganizations(session, flags);
    organizationName = organizations.find((organization) => idOf(organization) === selectedOrganizationId)?.name
      || organizations.find((organization) => idOf(organization) === selectedOrganizationId)?.organization?.name
      || null;
  }

  const output = {
    profile: profile.name,
    api_base_url: apiBaseUrl(session, flags),
    authentication_mode: usingApiKey ? 'api_key' : profile.auth_mode,
    selected_organization_id: selectedOrganizationId,
    organization_name: organizationName,
  };

  if (flags.json) return printJson(output);
  process.stdout.write(`Perfil: ${output.profile}\n`);
  process.stdout.write(`API base: ${output.api_base_url}\n`);
  process.stdout.write(`Autenticacao: ${output.authentication_mode}\n`);
  process.stdout.write(`Organizacao: ${output.organization_name ? `${output.organization_name} (${selectedOrganizationId})` : selectedOrganizationId || 'nao selecionada'}\n`);
}

async function handleOrgSet(session, flags) {
  requireUserSession(session, 'Selecionar organizacao');

  if (flags.org) {
    session.selectedOrganizationId = String(flags.org);
    await persistSession(session);
    process.stdout.write(`Organizacao ativa: ${session.selectedOrganizationId}\n`);
    return;
  }

  const orgId = await resolveOrgId({ ...session, selectedOrganizationId: undefined }, flags, { interactive: true });
  process.stdout.write(`Organizacao ativa: ${orgId}\n`);
}

async function handleProjects(session, flags) {
  const orgId = await resolveOrgId(session, flags);
  const profile = flags.type === true || flags.type === undefined ? undefined : normalizeManagedDatabaseProfile(flags.type);
  const managedProfile = Object.hasOwn(MANAGED_PROFILE_LABELS, profile);
  const projectFlags = {
    type: managedProfile ? 'valkey' : flags.type,
    profile: managedProfile ? profile : undefined,
    page: flags.page ?? 1,
    limit: flags.limit ?? 15,
  };
  const query = buildQuery(projectFlags, ['type', 'profile', 'page', 'limit']);
  const data = unwrapData(await request(session, flags, 'GET', `/project${query}`, { orgId }));
  const publicData = publicProjectsData(data);
  const projects = asArray(publicData);

  if (flags.json) return printJson(publicData);
  printTable(projects, [
    { label: 'ID', value: projectIdOf },
    { label: 'Nome', value: (project) => project.name || '-' },
    { label: 'Status', value: (project) => project.status || '-' },
    { label: 'Plano', value: (project) => project.plan || '-' },
    { label: 'Tipo', value: (project) => project.type_project || project.config?.type_project || '-' },
  ]);
  if (data?.pagination) {
    const { page = 1, pages = 1, total = projects.length } = data.pagination;
    process.stdout.write(`\nPagina ${page} de ${Math.max(pages, 1)} (${total} projeto(s))\n`);
  }
}

async function parseConfig(input) {
  if (!input) {
    throw new CliError('Informe --config com JSON ou @arquivo.json.');
  }
  const raw = String(input).startsWith('@')
    ? await readFile(String(input).slice(1), 'utf8')
    : String(input);

  try {
    return JSON.parse(raw);
  } catch {
    throw new CliError('Config invalido. Use JSON valido ou @arquivo.json.');
  }
}

function normalizeFreeText(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizePlan(value) {
  const raw = normalizeFreeText(value);
  if (!raw) return '';

  const normalized = raw
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const aliases = new Map([
    ['premium_plus', 'premium_plus'],
    ['premiumplus', 'premium_plus'],
    ['deep_learning_basic', 'deep_learning_basic'],
    ['deeplearningbasic', 'deep_learning_basic'],
    ['deep_learning_premium', 'deep_learning_premium'],
    ['deeplearningpremium', 'deep_learning_premium'],
    ['db_free', 'db-free'],
    ['dbfree', 'db-free'],
    ['db_starter', 'db-starter'],
    ['dbstarter', 'db-starter'],
    ['db_basic', 'db-basic'],
    ['dbbasic', 'db-basic'],
    ['db_premium', 'db-premium'],
    ['dbpremium', 'db-premium'],
    ['db_enterprise', 'db-enterprise'],
    ['dbenterprise', 'db-enterprise'],
    ['analytics_sandbox', 'analytics-sandbox'],
    ['analyticssandbox', 'analytics-sandbox'],
    ['analytics_starter', 'analytics-starter'],
    ['analyticsstarter', 'analytics-starter'],
    ['analytics_production', 'analytics-production'],
    ['analyticsproduction', 'analytics-production'],
    ['analytics_enterprise', 'analytics-enterprise'],
    ['analyticsenterprise', 'analytics-enterprise'],
    ['cache_free', 'cache-free'],
    ['cachefree', 'cache-free'],
    ['cache_starter', 'cache-starter'],
    ['cachestarter', 'cache-starter'],
    ['cache_basic', 'cache-basic'],
    ['cachebasic', 'cache-basic'],
    ['cache_premium', 'cache-premium'],
    ['cachepremium', 'cache-premium'],
    ['cache_enterprise', 'cache-enterprise'],
    ['cacheenterprise', 'cache-enterprise'],
    ['queue_free', 'queue-free'],
    ['queuefree', 'queue-free'],
    ['queue_starter', 'queue-starter'],
    ['queuestarter', 'queue-starter'],
    ['queue_basic', 'queue-basic'],
    ['queuebasic', 'queue-basic'],
    ['queue_premium', 'queue-premium'],
    ['queuepremium', 'queue-premium'],
    ['queue_enterprise', 'queue-enterprise'],
    ['queueenterprise', 'queue-enterprise'],
  ]);

  if (aliases.has(normalized)) return aliases.get(normalized);
  const normalizedJobPlan = normalized.startsWith('job_') ? `job-${normalized.slice(4)}` : '';
  if (WIZARD_JOB_PLAN_OPTIONS.includes(normalizedJobPlan)) return normalizedJobPlan;
  if (ALLOWED_PLAN_VALUES.has(normalized)) return normalized;
  return normalized;
}

function normalizePaymentMode(value) {
  const raw = normalizeFreeText(value);
  const aliases = new Map([
    ['hourly', 'hourly'],
    ['por hora', 'hourly'],
    ['hora', 'hourly'],
    ['monthly', 'monthly'],
    ['month', 'monthly'],
    ['mensal', 'monthly'],
    ['por mes', 'monthly'],
    ['por mês', 'monthly'],
    ['yearly', 'yearly'],
    ['annual', 'yearly'],
    ['anual', 'yearly'],
    ['por ano', 'yearly'],
    ['per_minute', 'per_minute'],
    ['per-minute', 'per_minute'],
    ['por minuto', 'per_minute'],
    ['minuto', 'per_minute'],
  ]);
  return aliases.get(raw) || raw;
}

function normalizeTypeProject(value) {
  const raw = normalizeFreeText(value);
  const aliases = new Map([
    ['http', 'http'],
    ['api', 'http'],
    ['site', 'http'],
    ['postgres', 'postgresql'],
    ['postgresql', 'postgresql'],
    ['mariadb', 'mariadb'],
    ['maria db', 'mariadb'],
    ['valkey', 'valkey'],
    ['key value', 'valkey'],
    ['key-value', 'valkey'],
    ['clickhouse', 'clickhouse'],
    ['click house', 'clickhouse'],
  ]);
  return aliases.get(raw) || raw;
}

function normalizeManagedDatabaseProfile(value) {
  const raw = normalizeFreeText(value);
  const aliases = new Map([
    ['key_value', 'key_value'],
    ['key value', 'key_value'],
    ['key-value', 'key_value'],
    ['cache', 'cache'],
    ['queue', 'queue'],
  ]);
  return aliases.get(raw) || raw;
}

function normalizeExposure(value) {
  const raw = normalizeFreeText(value);
  const aliases = new Map([
    ['public', 'public'],
    ['publico', 'public'],
    ['público', 'public'],
    ['exposto', 'public'],
    ['sim', 'public'],
    ['private', 'private'],
    ['privado', 'private'],
    ['nao', 'private'],
    ['não', 'private'],
  ]);
  return aliases.get(raw) || raw;
}

function normalizeRuntime(value) {
  const raw = normalizeFreeText(value);
  const aliases = new Map([
    ['node', 'nodejs'],
    ['nodejs', 'nodejs'],
    ['node.js', 'nodejs'],
    ['python', 'python'],
    ['bun', 'bun'],
    ['go', 'go'],
    ['golang', 'go'],
    ['java', 'java'],
    ['php', 'php'],
  ]);
  return aliases.get(raw) || raw;
}

function wizardPlanOptionsForTypeProject(typeProject) {
  if (typeProject === 'http') return WIZARD_HTTP_PLAN_OPTIONS;
  if (typeProject === 'postgresql') return WIZARD_DATABASE_PLAN_OPTIONS;
  if (typeProject === 'mariadb') return WIZARD_DATABASE_PLAN_OPTIONS.filter((value) => value !== 'db-free');
  return WIZARD_HTTP_PLAN_OPTIONS;
}

function sortWizardOptions(values, preferredOrder) {
  const order = new Map(preferredOrder.map((value, index) => [value, index]));
  return [...values].sort((left, right) => (order.get(left) ?? Number.MAX_SAFE_INTEGER) - (order.get(right) ?? Number.MAX_SAFE_INTEGER));
}

function getPlanFeatures(planCatalog, planId) {
  return Array.isArray(planCatalog)
    ? planCatalog.find((plan) => plan?.plan === planId)?.features || []
    : [];
}

function planHasFeature(planCatalog, planId, snippet) {
  return getPlanFeatures(planCatalog, planId).some((feature) => String(feature).includes(snippet));
}

function isSubdomainCustomizable(planCatalog, planId) {
  return planHasFeature(planCatalog, planId, 'Sub-domínio HTTP personalizado');
}

function isIpAccessEnabled(planCatalog, planId) {
  return planHasFeature(planCatalog, planId, 'Bloqueio de IPs');
}

function isAutoscalingEnabledForPlan(planCatalog, planId) {
  const plan = Array.isArray(planCatalog)
    ? planCatalog.find((item) => item?.plan === planId)
    : undefined;
  return plan?.permissions?.allow_autoscaling === 'true';
}

function getMaxReplicasFromFeatures(features) {
  const replicaFeature = features.find((feature) => /réplicas?/i.test(String(feature)));
  if (!replicaFeature) return 5;
  const match = String(replicaFeature).match(/até\s+(\d+)/i) || String(replicaFeature).match(/(\d+)\s+réplicas?/i);
  return match ? Number(match[1]) : 5;
}

function requireWizardCatalogArray(value, label) {
  if (!Array.isArray(value)) {
    throw new CliError(`Falha ao carregar ${label} para o wizard. Tente novamente mais tarde.`);
  }
  return value;
}

function requireWizardCatalogObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CliError(`Falha ao carregar ${label} para o wizard. Tente novamente mais tarde.`);
  }
  return value;
}

async function fetchWizardCatalogs(session, flags) {
  const httpPlans = requireWizardCatalogArray(
    unwrapData(await request(session, flags, 'GET', '/project/plans')),
    'os planos HTTP',
  );
  const availableInstances = requireWizardCatalogObject(
    unwrapData(await request(session, flags, 'GET', '/projects/available')),
    'as instancias disponiveis',
  );
  const databasePlans = requireWizardCatalogArray(
    unwrapData(await request(session, flags, 'GET', '/project/database/plans')),
    'os planos de banco',
  );
  return { httpPlans, availableInstances, databasePlans };
}

function requireJobPlans(value) {
  const plans = Array.isArray(value) ? value : value?.plans;
  if (!Array.isArray(plans)) {
    throw new CliError('Falha ao carregar o catalogo de Jobs agendados. Tente novamente mais tarde.');
  }
  return plans;
}

function normalizePlansCatalogType(value) {
  const normalized = normalizeFreeText(value || 'all');
  if (!normalized || normalized === 'all') return 'all';
  if (normalized === 'http') return 'http';
  if (['database', 'databases', 'db', 'postgresql', 'mariadb'].includes(normalized)) return 'database';
  if (normalized === 'analytics' || normalized === 'clickhouse') return 'analytics';
  if (normalized === 'valkey') return 'valkey';
  if (normalized === 'job' || normalized === 'jobs' || normalized === 'scheduled job' || normalized === 'scheduled jobs') return 'job';
  if (normalized === 'key-value' || normalized === 'key value' || normalized === 'key_value') return 'profile-key_value';
  if (normalized === 'cache') return 'profile-cache';
  if (normalized === 'queue') return 'profile-queue';
  if (normalized === 'storage') return 'storage';
  return null;
}

function formatBrl(value) {
  const number = Number(value ?? 0);
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(number) ? number : 0);
}

function formatBrlFromCents(value) {
  const number = Number(value ?? 0);
  return formatBrl(Number.isFinite(number) ? number / 100 : 0);
}

function formatJobBrlFromCents(value, maximumFractionDigits = 4) {
  if (value === undefined || value === null || value === '') return '-';
  const number = Number(value);
  if (!Number.isFinite(number)) return '-';
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits,
  }).format(number / 100);
}

function humanizeStorageName(value) {
  const raw = String(value || '').trim();
  if (!raw) return { storage: '-', type: '-' };

  const normalized = normalizeFreeText(raw)
    .replaceAll('ê', 'e')
    .replaceAll('_', ' ');
  const gbMatch = normalized.match(/(\d+)\s*gb/);
  const size = gbMatch ? `${gbMatch[1]} GB` : raw;

  if (normalized.includes('persistente')) {
    return { storage: size, type: 'Persistente' };
  }
  if (normalized.includes('efemero')) {
    return { storage: size, type: 'Efemero' };
  }

  return { storage: raw, type: '-' };
}

const MANAGED_PROFILE_LABELS = {
  key_value: 'Key Value',
  cache: 'Cache',
  queue: 'Queue',
};

function requireManagedDatabaseCatalog(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || value.engine !== 'valkey'
    || typeof value.version !== 'string'
    || typeof value.currency !== 'string'
    || !Array.isArray(value.profiles)
    || !Array.isArray(value.plans)
    || value.profiles.length === 0
    || value.plans.length === 0) {
    throw new CliError('Falha ao carregar o catalogo de Key Value, Cache e Queue. Tente novamente mais tarde.');
  }

  const validProfiles = new Set(Object.keys(MANAGED_PROFILE_LABELS));
  if (value.profiles.some((profile) => !validProfiles.has(profile?.id) || typeof profile.persistence !== 'boolean')) {
    throw new CliError('Falha ao carregar o catalogo de Key Value, Cache e Queue. Tente novamente mais tarde.');
  }
  if (value.plans.some((plan) => !validProfiles.has(plan?.profile) || typeof plan.id !== 'string' || !plan.prices || typeof plan.prices !== 'object')) {
    throw new CliError('Falha ao carregar o catalogo de Key Value, Cache e Queue. Tente novamente mais tarde.');
  }

  return value;
}

function managedDatabaseProfileFilter(type) {
  if (!type.startsWith('profile-')) return null;
  return type.slice('profile-'.length);
}

function filterManagedDatabaseCatalog(catalog, profile) {
  if (!profile) return catalog;
  return {
    ...catalog,
    profiles: catalog.profiles.filter((entry) => entry.id === profile),
    plans: catalog.plans.filter((plan) => plan.profile === profile),
  };
}

async function fetchPlansCatalogs(session, flags, type) {
  if (type === 'http') {
    return {
      http: requireWizardCatalogArray(
        unwrapData(await request(session, flags, 'GET', '/project/plans', { tokenRequired: false })),
        'os planos HTTP',
      ),
      database: [],
      storage: [],
    };
  }

  if (type === 'database') {
    const [databasePayload, managedDatabasePayload] = await Promise.all([
      request(session, flags, 'GET', '/project/database/plans', { tokenRequired: false }),
      request(session, flags, 'GET', '/managed-services/catalog', { tokenRequired: false }),
    ]);
    return {
      http: [],
      database: requireWizardCatalogArray(unwrapData(databasePayload), 'os planos de banco').filter((plan) => !isAnalyticsPlan(plan)),
      storage: [],
      valkey: filterManagedDatabaseCatalog(requireManagedDatabaseCatalog(unwrapData(managedDatabasePayload)), 'key_value'),
    };
  }

  if (type === 'analytics') {
    return {
      http: [],
      database: [],
      storage: [],
      analytics: requireWizardCatalogArray(
        unwrapData(await request(session, flags, 'GET', '/project/database/plans', { tokenRequired: false })),
        'os planos de banco',
      ).filter(isAnalyticsPlan),
    };
  }

  if (type === 'storage') {
    return {
      http: [],
      database: [],
      storage: requireWizardCatalogArray(
        unwrapData(await request(session, flags, 'GET', '/project/storage/plans', { tokenRequired: false })),
        'os planos de storage',
      ),
    };
  }

  if (type === 'job') {
    return {
      http: [],
      database: [],
      storage: [],
      job: requireJobPlans(
        unwrapData(await request(session, flags, 'GET', '/project/job/plans', { tokenRequired: false })),
      ),
    };
  }

  if (type === 'valkey' || type.startsWith('profile-')) {
    const catalog = requireManagedDatabaseCatalog(
      unwrapData(await request(session, flags, 'GET', '/managed-services/catalog', { tokenRequired: false })),
    );
    return {
      http: [],
      database: [],
      storage: [],
      valkey: filterManagedDatabaseCatalog(catalog, managedDatabaseProfileFilter(type)),
    };
  }

  const [httpPayload, databasePayload, storagePayload, jobPayload, managedDatabasePayload] = await Promise.all([
    request(session, flags, 'GET', '/project/plans', { tokenRequired: false }),
    request(session, flags, 'GET', '/project/database/plans', { tokenRequired: false }),
    request(session, flags, 'GET', '/project/storage/plans', { tokenRequired: false }),
    request(session, flags, 'GET', '/project/job/plans', { tokenRequired: false }),
    request(session, flags, 'GET', '/managed-services/catalog', { tokenRequired: false }),
  ]);

  const databasePlans = requireWizardCatalogArray(unwrapData(databasePayload), 'os planos de banco');
  return {
    http: requireWizardCatalogArray(unwrapData(httpPayload), 'os planos HTTP'),
    database: databasePlans.filter((plan) => !isAnalyticsPlan(plan)),
    analytics: databasePlans.filter(isAnalyticsPlan),
    storage: requireWizardCatalogArray(unwrapData(storagePayload), 'os planos de storage'),
    job: requireJobPlans(unwrapData(jobPayload)),
    valkey: requireManagedDatabaseCatalog(unwrapData(managedDatabasePayload)),
  };
}

function isAnalyticsPlan(plan) {
  return Boolean(plan?.engines?.clickhouse) || String(plan?.plan || '').startsWith('analytics-');
}

function printDatabasePlansTable(plans) {
  printTable(asArray(plans), [
    { label: 'Plano', value: (plan) => plan.plan || '-' },
    { label: 'Hora', value: (plan) => formatBrlFromCents(plan.prices?.hourly) },
    { label: 'Mes', value: (plan) => formatBrlFromCents(plan.prices?.monthly) },
    { label: 'Ano', value: (plan) => formatBrlFromCents(plan.prices?.yearly) },
    { label: 'Recursos', value: (plan) => asArray(plan.features).join(', ') || '-' },
  ]);
}

function printManagedDatabaseCatalog(catalog, profileFilter) {
  const profiles = profileFilter ? [profileFilter] : Object.keys(MANAGED_PROFILE_LABELS);
  profiles.forEach((profile, index) => {
    if (index > 0) process.stdout.write('\n');
    process.stdout.write(`${MANAGED_PROFILE_LABELS[profile]}\n`);
    const plans = catalog.plans.filter((plan) => plan.profile === profile);
    printTable(plans, [
      { label: 'Plano', value: (plan) => plan.id || '-' },
      { label: 'Hora', value: (plan) => formatBrlFromCents(plan.prices?.hourly) },
      { label: 'Mes', value: (plan) => formatBrlFromCents(plan.prices?.monthly) },
      { label: 'Ano', value: (plan) => formatBrlFromCents(plan.prices?.yearly) },
      { label: 'Capacidade', value: (plan) => `${plan.resources?.vcpu ?? '-'} vCPU / ${plan.resources?.memory_mb ?? '-'} MB` },
      { label: 'Storage incluído', value: (plan) => `${plan.included_storage_gb ?? 0} GB` },
      { label: 'Alta disponibilidade', value: (plan) => plan.high_availability?.[profile] ? 'sim' : 'nao' },
    ]);
  });
}

const HTTP_CAPABILITY_LABELS = {
  logs: 'logs',
  metrics: 'metricas',
  healthcheck: 'verificacao de saude',
  autoscaling: 'auto-scaling',
  custom_subdomain: 'subdominio personalizado',
  network_access: 'acesso de rede',
};

function formatPlanCapabilities(capabilities) {
  const available = Object.entries(HTTP_CAPABILITY_LABELS)
    .filter(([key]) => capabilities?.[key] === true)
    .map(([, label]) => label);
  return available.join(', ') || '-';
}

function printJobCatalog(plans) {
  process.stdout.write('Jobs agendados' + String.fromCharCode(10));
  printTable(asArray(plans), [
    { label: 'Plano', value: (plan) => plan.plan || plan.id || '-' },
    { label: 'Por minuto', value: (plan) => formatJobBrlFromCents(plan.price_per_minute, 6) },
    { label: 'Features', value: (plan) => asArray(plan.features).join(', ') || '-' },
  ]);
}

function printPlansCatalogs(payload, type) {
  if (type === 'all' || type === 'http') {
    process.stdout.write('HTTP\n');
    printTable(asArray(payload.http), [
      { label: 'Plano', value: (plan) => plan.plan || '-' },
      { label: 'Hora', value: (plan) => formatBrlFromCents(plan.prices?.hourly) },
      { label: 'Mes', value: (plan) => formatBrlFromCents(plan.prices?.monthly) },
      { label: 'Ano', value: (plan) => formatBrlFromCents(plan.prices?.yearly) },
      { label: 'Recursos', value: (plan) => asArray(plan.features).join(', ') || '-' },
      { label: 'Capacidades', value: (plan) => formatPlanCapabilities(plan.capabilities) },
    ]);
  }

  if (type === 'all' || type === 'database') {
    if (type === 'all') process.stdout.write('\n');
    process.stdout.write('Bancos de dados (PostgreSQL e MariaDB)\n');
    printDatabasePlansTable(payload.database);
    if (type === 'database' && payload.valkey) {
      process.stdout.write('\n');
      printManagedDatabaseCatalog(payload.valkey, 'key_value');
    }
  }

  if (type === 'all' || type === 'analytics') {
    if (type === 'all') process.stdout.write('\n');
    process.stdout.write('Analytics (ClickHouse)\n');
    printDatabasePlansTable(payload.analytics);
  }

  if (type === 'all' || type === 'storage') {
    if (type === 'all') process.stdout.write('\n');
    process.stdout.write('Armazenamento\n');
    printTable(asArray(payload.storage), [
      { label: 'Storage', value: (storage) => humanizeStorageName(storage.storage).storage },
      { label: 'Tipo', value: (storage) => humanizeStorageName(storage.storage).type },
      { label: 'Hora', value: (storage) => formatJobBrlFromCents(storage.prices?.hourly, 6) },
      { label: 'Mes', value: (storage) => formatBrlFromCents(storage.prices?.monthly) },
      { label: 'Ano', value: (storage) => formatBrlFromCents(storage.prices?.yearly) },
    ]);
  }

  if (type === 'all') {
    process.stdout.write('\n');
    printJobCatalog(payload.job);
  }

  if (type === 'job') {
    printJobCatalog(payload.job);
    return;
  }

  if (type === 'all' || type === 'valkey' || type.startsWith('profile-')) {
    if (type === 'all') process.stdout.write('\n');
    printManagedDatabaseCatalog(payload.valkey, managedDatabaseProfileFilter(type));
  }
}

const vmUnit = (value, unit) => (value === undefined || value === null ? '-' : `${value}${unit}`);

async function handleVmPlans(session, flags) {
  const plans = asArray(unwrapData(await request(session, flags, 'GET', '/project/vm/plans', { tokenRequired: false })));
  if (flags.json) return printJson(plans);
  printTable(plans, [
    { label: 'Plano', value: (item) => item.plan },
    { label: 'Nome', value: (item) => item.display_name ?? '-' },
    { label: 'vCPU', value: (item) => vmUnit(item.permissions?.cpu, '') },
    { label: 'Memoria', value: (item) => vmUnit(item.permissions?.memory_gib, ' GiB') },
    // bandwidth_mbps is the download; a Core before the split upload sends only it.
    { label: 'Download/Upload', value: (item) => (item.permissions?.upload_mbps === undefined ? vmUnit(item.permissions?.bandwidth_mbps, ' Mbps') : `${item.permissions.bandwidth_mbps}/${item.permissions.upload_mbps} Mbps`) },
    { label: 'Trafego/mes', value: (item) => vmUnit(item.permissions?.transfer_gib, ' GiB') },
    { label: 'Hora', value: (item) => formatBrlFromCents(item.prices?.hourly) },
    { label: 'Mes', value: (item) => formatBrlFromCents(item.prices?.monthly) },
    { label: 'Ano', value: (item) => formatBrlFromCents(item.prices?.yearly) },
  ]);
  process.stdout.write('\nNenhum plano inclui disco: o disco e cobrado a parte, inteiro, por GB (de 20 a 1024 GiB).\n');
}

async function fetchVmCatalog(session, flags, path) {
  try {
    return asArray(unwrapData(await request(session, flags, 'GET', path, { tokenRequired: false })));
  } catch (error) {
    // An older API without the catalog: the creation still validates everything.
    if (error?.httpStatus === 404) return null;
    throw error;
  }
}

function vmImageExtras(image) {
  return [image.desktop ? 'desktop' : '', image.docker ? 'Docker' : ''].filter(Boolean).join(', ');
}

async function handleVmImages(session, flags) {
  const images = (await fetchVmCatalog(session, flags, '/project/vm/images')) ?? [];
  if (flags.json) return printJson(images);
  printTable(images, [
    { label: 'Imagem', value: (item) => item.id },
    { label: 'Sistema', value: (item) => [item.name, item.version].filter(Boolean).join(' ') || '-' },
    { label: 'Usuario', value: (item) => item.default_user ?? '-' },
    { label: 'Memoria minima', value: (item) => vmUnit(item.min_memory_gib, ' GiB') },
    { label: 'Inclui', value: (item) => vmImageExtras(item) || '-' },
    { label: 'Padrao', value: (item) => (item.default ? 'sim' : '') },
  ]);
}

const VM_STORAGE_VALUES = new Set(['ephemeral', 'local', 'replicated']);
const VM_PAYMENT_MODES = new Set(['hourly', 'monthly', 'yearly']);
const VM_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VM_MAX_SSH_KEYS = 10;

function expandHomePath(path) {
  return path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path;
}

function flagValues(value) {
  return (Array.isArray(value) ? value : value === undefined ? [] : [value]);
}

// Public keys only: a private key is refused before anything leaves this computer, and keys are never printed.
async function readVmSshKeys(flags) {
  const keys = [];
  for (const value of flagValues(flags.sshKey)) {
    if (value === true || !String(value).trim()) throw new CliError('Informe a chave publica em --ssh-key "<ssh-ed25519 AAAA... comentario>".');
    keys.push(String(value).trim());
  }
  for (const value of flagValues(flags.sshKeyFile)) {
    if (value === true || !String(value).trim()) throw new CliError('Informe o arquivo em --ssh-key-file <arquivo.pub>.');
    const path = expandHomePath(String(value));
    let content;
    try {
      content = await readFile(path, 'utf8');
    } catch (error) {
      throw new CliError(`Nao foi possivel ler a chave SSH em ${path}: ${error.code === 'ENOENT' ? 'arquivo nao encontrado' : error.message}.`);
    }
    if (/PRIVATE KEY/.test(content)) {
      throw new CliError(`${path} parece uma chave privada. Use a chave publica (o arquivo .pub, ex.: ~/.ssh/id_ed25519.pub); a chave privada nunca deve sair do seu computador.`);
    }
    const lines = content.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
    if (lines.length === 0) throw new CliError(`${path} nao tem nenhuma chave SSH publica.`);
    keys.push(...lines);
  }
  for (const key of keys) {
    if (/PRIVATE KEY/.test(key)) throw new CliError('Isto parece uma chave privada. Use a chave publica (ssh-ed25519 AAAA...); a chave privada nunca deve sair do seu computador.');
  }
  const unique = [...new Set(keys)];
  if (unique.length > VM_MAX_SSH_KEYS) throw new CliError(`Informe no maximo ${VM_MAX_SSH_KEYS} chaves SSH publicas.`);
  return unique;
}

function vmCreateUsageError(message) {
  return new CliError(`${message} Veja "zenifra vm create --help".`);
}

async function handleVmCreate(session, flags) {
  if (!flags.name && !flags.plan) {
    printCommandHelpAndFail('vm create');
    return;
  }
  const name = flags.name === true || flags.name === undefined ? '' : String(flags.name).trim();
  if (!name) throw vmCreateUsageError('Informe o nome da VM com --name <nome>.');
  if (name.length > 32 || !VM_NAME_PATTERN.test(name)) throw new CliError(PUBLIC_ERROR_CODE_MESSAGES.VM_NAME_INVALID);
  const planId = flags.plan === true || flags.plan === undefined ? '' : String(flags.plan).trim().toLowerCase();
  if (!planId) throw vmCreateUsageError('Informe o plano da VM com --plan <plano> (veja "zenifra vm plans").');
  const paymentMode = flags.paymentMode === undefined ? 'hourly' : String(flags.paymentMode).trim().toLowerCase();
  if (!VM_PAYMENT_MODES.has(paymentMode)) {
    throw new CliError(`Modo de pagamento invalido: "${flags.paymentMode}". Valores aceitos: hourly, monthly ou yearly.`);
  }
  const storage = flags.storage === undefined ? undefined : String(flags.storage).trim().toLowerCase();
  if (storage !== undefined && !VM_STORAGE_VALUES.has(storage)) {
    throw new CliError(`Disco invalido em --storage: "${flags.storage}". Valores aceitos: ephemeral (temporario, apagado ao desligar), local (um servidor) ou replicated (tres copias).`);
  }
  let diskGib;
  if (flags.disk !== undefined) {
    diskGib = Number(flags.disk);
    if (!Number.isInteger(diskGib) || diskGib <= 0) throw new CliError(PUBLIC_ERROR_CODE_MESSAGES.VM_DISK_SIZE_INVALID);
  }
  const description = flags.description === undefined || flags.description === true ? undefined : String(flags.description);
  const idempotencyKey = validateIdempotencyKey(flags.idempotencyKey === undefined ? randomUUID() : flags.idempotencyKey);
  const sshPublicKeys = await readVmSshKeys(flags);

  const [plans, images] = await Promise.all([
    fetchVmCatalog(session, flags, '/project/vm/plans'),
    fetchVmCatalog(session, flags, '/project/vm/images'),
  ]);
  const plan = plans?.find((item) => item.plan === planId);
  if (plans && !plan) {
    throw new CliError(`Plano de VM invalido: "${flags.plan}". Planos de VM: ${plans.map((item) => item.plan).join(', ')}. Veja os precos com "zenifra vm plans".`);
  }
  const imageId = flags.image === undefined || flags.image === true
    ? images?.find((item) => item.default)?.id
    : String(flags.image).trim();
  if (!imageId) throw vmCreateUsageError('Informe a imagem com --image <imagem> (veja "zenifra vm images").');
  const image = images?.find((item) => item.id === imageId);
  if (images && !image) {
    throw new CliError(`Imagem de VM invalida: "${imageId}". Imagens: ${images.map((item) => item.id).join(', ')}. Veja "zenifra vm images".`);
  }
  const planMemory = plan?.permissions?.memory_gib;
  if (image?.min_memory_gib && Number.isFinite(planMemory) && planMemory < image.min_memory_gib) {
    throw new CliError(`A imagem ${imageId} precisa de um plano com pelo menos ${image.min_memory_gib} GiB de memoria; ${planId} tem ${planMemory} GiB. Veja "zenifra vm plans".`);
  }
  if (diskGib !== undefined && plan?.disk && (diskGib < plan.disk.min_gib || diskGib > plan.disk.max_gib)) {
    throw new CliError(`Escolha um disco inteiro entre ${plan.disk.min_gib} e ${plan.disk.max_gib} GiB para o plano ${planId}.`);
  }
  if (sshPublicKeys.length === 0) {
    throw new CliError('Informe ao menos uma chave SSH publica para entrar na VM: --ssh-key-file ~/.ssh/id_ed25519.pub ou --ssh-key "ssh-ed25519 AAAA...". Para criar uma: ssh-keygen -t ed25519.');
  }

  const orgId = await resolveOrgId(session, flags);
  const vm = {
    image: imageId,
    ssh_public_keys: sshPublicKeys,
    ...(storage ? { storage } : {}),
    ...(diskGib !== undefined ? { disk_gib: diskGib } : {}),
  };
  let payload;
  try {
    payload = await request(session, flags, 'POST', '/project', {
      orgId,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: {
        name,
        ...(description ? { description } : {}),
        plan: planId,
        payment_mode: paymentMode,
        config: { type_project: 'vm', vm },
      },
    });
  } catch (error) {
    if (error instanceof CliError && error.httpStatus === undefined) {
      throw new CliError(`${error.message} Se a VM chegou a ser criada, repita o mesmo comando com --idempotency-key ${idempotencyKey} para nao criar outra.`);
    }
    throw error;
  }

  // The console password exists only in this answer: it is printed once and never written anywhere by the CLI.
  if (flags.json) return printJson(payload);
  const data = unwrapData(payload) ?? {};
  const projectId = data.project_id ?? data.id ?? '-';
  process.stdout.write(`VM criada: ${projectId} (${name}), status ${data.status ?? 'creating'}.\n`);
  process.stdout.write(`Plano: ${planId} | Imagem: ${imageId} | Pagamento: ${paymentMode}${diskGib ? ` | Disco: ${diskGib} GiB` : ''}${storage ? ` (${storage})` : ''}\n`);
  if (image?.default_user) process.stdout.write(`Usuario: ${image.default_user}\n`);
  const consolePassword = data.vm?.console_password;
  if (consolePassword) {
    process.stdout.write(`\nSenha do console: ${consolePassword}\n`);
    process.stdout.write('ATENCAO: esta senha aparece somente agora. Guarde-a agora em um cofre de senhas: o CLI nao a grava em lugar nenhum e ela nao sera mostrada de novo (para trocar, gere outra no console).\n');
  } else {
    process.stdout.write('\nA senha do console nao aparece de novo neste pedido repetido. Se precisar, gere outra no console.\n');
  }
  if (data.vm?.ssh_host_public_key) process.stdout.write(`Chave publica SSH da VM (confira no primeiro acesso): ${data.vm.ssh_host_public_key}\n`);
  process.stdout.write(`\nAcompanhe com: zenifra vm status --project ${projectId}\n`);
}

async function requireVmProject(session, flags, commandKey) {
  const projectId = requireProjectId(flags, commandKey);
  if (!projectId) return null;
  const orgId = await resolveOrgId(session, flags);
  const project = await getProject(session, flags, projectId, orgId);
  if (project?.type_project !== 'vm') {
    throw new CliError(`O projeto ${projectId} nao e uma maquina virtual. Use os comandos de "zenifra project".`);
  }
  return { orgId, projectId, project };
}

async function handleVmStatus(session, flags) {
  const found = await requireVmProject(session, flags, 'vm status');
  if (!found) return;
  const { projectId, project } = found;
  const vm = project.vm ?? {};
  if (flags.json) {
    const { id, name, status, plan, type_project, vm: vmView } = project;
    return printJson({ id, name, status, plan, type_project, vm: vmView });
  }
  const transfer = vm.transfer;
  const speed = vm.upload_mbps === undefined || vm.upload_mbps === null
    ? `${vm.bandwidth_mbps} Mbps`
    : `${vm.bandwidth_mbps} Mbps de download e ${vm.upload_mbps} Mbps de upload`;
  const bandwidth = vm.bandwidth_mbps === undefined || vm.bandwidth_mbps === null
    ? undefined
    : `${speed}${transfer?.throttled ? ' (franquia do mes esgotada)' : ''}`;
  printFieldTable([
    { field: 'ID', value: project.id ?? projectId },
    { field: 'Nome', value: project.name },
    { field: 'Status', value: project.status },
    { field: 'Plano', value: project.plan },
    { field: 'Imagem', value: vm.image },
    { field: 'Usuario', value: vm.default_user },
    { field: 'Endereco interno', value: vm.internal_hostname || undefined },
    { field: 'Disco', value: vm.disk_gib ? `${vm.disk_gib} GiB` : undefined },
    { field: 'Velocidade', value: bandwidth },
    { field: transfer?.period ? `Trafego (${transfer.period})` : 'Trafego', value: transfer ? `${formatBytes(transfer.used_bytes)} de ${formatBytes(transfer.quota_bytes)}` : undefined },
  ]);
}

const VM_POWER_ROUTES = {
  start: ['PATCH', 'resume'],
  stop: ['PATCH', 'stop'],
  restart: ['POST', 'vm/restart'],
};

async function handleVmPower(session, flags, action) {
  const found = await requireVmProject(session, flags, `vm ${action}`);
  if (!found) return;
  const { orgId, projectId } = found;
  const [method, route] = VM_POWER_ROUTES[action];
  const payload = await request(session, flags, method, `/project/${projectId}/${route}`, { orgId });
  if (flags.json) return printJson(payload);
  process.stdout.write(`VM ${projectId}: ${unwrapData(payload)?.status ?? '-'}\n`);
}

async function handleVmDelete(session, flags) {
  if (flags.project && flags.project !== true && flags.yes !== true) {
    throw new CliError('A remocao exige --yes. Nenhuma solicitacao foi enviada.');
  }
  const found = await requireVmProject(session, flags, 'vm delete');
  if (!found) return;
  const { orgId, projectId } = found;
  const payload = await request(session, flags, 'DELETE', `/project/${projectId}`, { orgId });
  if (flags.json) return printJson(payload);
  process.stdout.write(`Exclusao da VM solicitada: ${projectId}\n`);
}

async function handlePlans(session, flags) {
  const type = normalizePlansCatalogType(flags.type);
  if (!type) {
    throw new CliError('Tipo de catalogo invalido. Valores aceitos: all, http, database, analytics, jobs, queue, cache ou storage.');
  }

  const payload = await fetchPlansCatalogs(session, flags, type);
  if (flags.json) return printJson(payload);
  printPlansCatalogs(payload, type);
}

function formatAllowedValues(values) {
  return [...values].join(', ');
}

function validateJobConfig(config) {
  if (!isRecord(config)) throw new CliError('config deve ser um objeto.');

  if (!isRecord(config.job)) throw new CliError('Jobs exigem config.job.');
  const cron = String(config.job.cron || '').trim();
  if (cron.split(/\s+/).filter(Boolean).length !== 5) {
    throw new CliError('config.job.cron deve conter exatamente cinco campos em UTC.');
  }
  const forbiddenFields = ['instances', 'port', 'exposure', 'network_access', 'domain', 'custom_domains', 'autoscaling', 'healthcheck'];
  const forbiddenField = forbiddenFields.find((field) => config[field] !== undefined);
  if (forbiddenField) {
    throw new CliError(`Jobs nao aceitam config.${forbiddenField}.`);
  }
  const forbiddenJobField = ['command', 'args'].find((field) => config.job[field] !== undefined);
  if (forbiddenJobField) {
    throw new CliError(`Jobs nao aceitam config.job.${forbiddenJobField}. A imagem ja define o comando e os argumentos.`);
  }

  if (!isRecord(config.image) || typeof config.image.url !== 'string' || !config.image.url.trim()) {
    throw new CliError('Jobs exigem uma imagem OCI em config.image. O fluxo GitHub ainda nao esta disponivel para Jobs.');
  }
  const imageReference = config.image.url.trim();
  if (imageReference.length < OCI_IMAGE_REFERENCE_MIN_LENGTH
    || imageReference.length > OCI_IMAGE_REFERENCE_MAX_LENGTH
    || !OCI_IMAGE_REFERENCE_PATTERN.test(imageReference)) {
    throw new CliError('config.image.url deve ser uma referencia OCI completa com registro e tag ou digest.');
  }
  if (config.github !== undefined) {
    throw new CliError('Jobs aceitam somente config.image. O fluxo GitHub ainda nao esta disponivel para Jobs.');
  }

  if (!Array.isArray(config.envs)) {
    throw new CliError('config.envs deve ser um array.');
  }
  if (config.envs.length > 100) throw new CliError('config.envs nao pode conter mais de 100 variaveis.');
  for (const env of config.envs) {
    if (!isRecord(env) || typeof env.name !== 'string' || typeof env.value !== 'string') {
      throw new CliError('Cada item de config.envs deve conter name e value como texto.');
    }
  }

  if (!isRecord(config.storage)) throw new CliError('Jobs exigem config.storage.');
  if (typeof config.storage.persistent !== 'boolean') {
    throw new CliError('config.storage.persistent deve ser booleano.');
  }
  // Without persistent storage the capacity is optional: the plan's temporary disk applies.
  if (config.storage.persistent || config.storage.capacity !== undefined) {
    const capacity = Number(config.storage.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 250) {
      throw new CliError('config.storage.capacity deve ser um inteiro entre 1 e 250 GiB.');
    }
  }
  if (config.storage.persistent) {
    if (typeof config.storage.dir_path_to_persist !== 'string' || !config.storage.dir_path_to_persist.trim()) {
      throw new CliError('config.storage.dir_path_to_persist e obrigatorio para storage persistente.');
    }
  } else if (config.storage.dir_path_to_persist !== undefined) {
    throw new CliError('config.storage.dir_path_to_persist nao e aceito para storage efemero.');
  }

  return { ...config, type_project: 'job', job: { ...config.job, cron } };
}

function validateJobPlanAndPayment(plan, paymentMode) {
  if (!WIZARD_JOB_PLAN_OPTIONS.includes(plan)) {
    throw new CliError(`Plano invalido para Jobs: "${plan}". Valores aceitos: ${formatAllowedValues(WIZARD_JOB_PLAN_OPTIONS)}.`);
  }
  if (paymentMode !== 'per_minute') {
    throw new CliError('Jobs agendados aceitam somente o modo de pagamento per_minute.');
  }
}

function validateCreateAutoscaling(config, plan, typeProject) {
  if (config?.autoscaling === undefined) return config;
  if (typeProject !== 'http') {
    throw new CliError('config.autoscaling deve ser informado apenas para projetos HTTP.');
  }
  if (plan === 'free') {
    throw new CliError('Auto-scaling nao esta disponivel para projetos HTTP no plano free.');
  }

  const autoscaling = config.autoscaling;
  if (!autoscaling || typeof autoscaling !== 'object' || Array.isArray(autoscaling)) {
    throw new CliError('config.autoscaling deve ser um objeto.');
  }
  if (autoscaling.enabled !== true) {
    throw new CliError('config.autoscaling.enabled deve ser true na criacao do projeto.');
  }
  if (autoscaling.min_instances !== undefined) {
    throw new CliError('Use config.instances como minimo inicial; config.autoscaling.min_instances nao e aceito na criacao.');
  }

  const instances = Number(config.instances);
  if (!Number.isInteger(instances) || instances <= 0) {
    throw new CliError('config.instances deve ser um inteiro positivo ao criar um projeto com auto-scaling.');
  }

  const maxInstances = Number(autoscaling.max_instances);
  if (!Number.isInteger(maxInstances) || maxInstances < instances) {
    throw new CliError('config.autoscaling.max_instances deve ser um inteiro maior ou igual a config.instances.');
  }

  const nextAutoscaling = {
    enabled: true,
    max_instances: maxInstances,
  };
  for (const key of ['target_cpu_utilization_percent', 'target_memory_utilization_percent']) {
    if (autoscaling[key] === undefined) continue;
    const value = Number(autoscaling[key]);
    if (!Number.isInteger(value) || value < 1 || value > 100) {
      throw new CliError(`config.autoscaling.${key} deve ser um inteiro entre 1 e 100.`);
    }
    nextAutoscaling[key] = value;
  }

  return { ...config, autoscaling: nextAutoscaling };
}

function validateManagedDatabaseConfig(config, plan, catalog) {
  const managedDatabaseCatalog = requireManagedDatabaseCatalog(catalog);
  const profile = normalizeManagedDatabaseProfile(config?.profile);
  const profileDefinition = managedDatabaseCatalog.profiles.find((entry) => entry.id === profile);
  if (!profileDefinition) {
    throw new CliError('config.profile invalido. Use key_value, cache ou queue.');
  }

  const planDefinition = managedDatabaseCatalog.plans.find((entry) => entry.id === plan && entry.profile === profile);
  if (!planDefinition) {
    throw new CliError(`Plano ${plan} nao pode ser usado com o perfil ${profile}. Consulte "zenifra plans --type key-value", "--type cache" ou "--type queue".`);
  }

  if (config.version !== undefined && config.version !== managedDatabaseCatalog.version) {
    throw new CliError(`config.version invalida: use ${managedDatabaseCatalog.version}, conforme o catalogo de Key Value, Cache e Queue.`);
  }

  const forbiddenFields = ['instances', 'envs', 'image', 'github', 'port', 'exposure', 'autoscaling'];
  const forbiddenField = forbiddenFields.find((field) => config[field] !== undefined);
  if (forbiddenField) {
    throw new CliError(`Key Value, Cache e Queue nao aceitam config.${forbiddenField}. A capacidade e definida pelo plano.`);
  }

  if (profileDefinition.persistence) {
    if (!isRecord(config.storage) || config.storage.persistent !== true) {
      throw new CliError('Key Value e Queue exigem armazenamento persistente (storage.persistent=true).');
    }
    const capacity = Number(config.storage.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 250) {
      throw new CliError('storage.capacity deve ser um inteiro entre 1 e 250 GiB.');
    }
  } else if (config.storage !== undefined) {
    throw new CliError('O perfil Cache nao aceita storage.');
  }

  return {
    ...config,
    type_project: 'valkey',
    profile,
    version: managedDatabaseCatalog.version,
  };
}

function isValidGithubTagPattern(value) {
  if (typeof value !== 'string') return false;
  const length = Array.from(value).length;
  return length >= 1 && length <= 255 && value.trim().length > 0
    && !GITHUB_TAG_PATTERN_BLOCKED_CHARACTERS.test(value);
}

function validateGithubVersionDeployConfig(github) {
  if (!isRecord(github)) {
    throw new CliError('config.github deve ser um objeto.');
  }
  if (github.auto_deploy !== undefined && typeof github.auto_deploy !== 'boolean') {
    throw new CliError('config.github.auto_deploy deve ser true ou false.');
  }

  const versionDeploy = github.version_deploy;
  if (versionDeploy === undefined) return;
  if (!isRecord(versionDeploy)) {
    throw new CliError('config.github.version_deploy deve ser um objeto.');
  }

  const unsupportedField = Object.keys(versionDeploy).find((field) => !ALLOWED_GITHUB_VERSION_DEPLOY_FIELDS.has(field));
  if (unsupportedField) {
    throw new CliError(`Campo invalido: config.github.version_deploy.${unsupportedField}.`);
  }
  if (versionDeploy.enabled !== undefined && typeof versionDeploy.enabled !== 'boolean') {
    throw new CliError('config.github.version_deploy.enabled deve ser true ou false.');
  }
  if (versionDeploy.event !== undefined && !ALLOWED_GITHUB_VERSION_DEPLOY_EVENTS.has(versionDeploy.event)) {
    throw new CliError('config.github.version_deploy.event deve ser tag ou release.');
  }
  if (versionDeploy.tag_pattern !== undefined && !isValidGithubTagPattern(versionDeploy.tag_pattern)) {
    throw new CliError('Tag pattern invalido: use de 1 a 255 caracteres e evite caracteres de controle, [ ] { } e barra invertida.');
  }
  if (versionDeploy.include_prereleases !== undefined && typeof versionDeploy.include_prereleases !== 'boolean') {
    throw new CliError('config.github.version_deploy.include_prereleases deve ser true ou false.');
  }

  const enabled = versionDeploy.enabled === true;
  const event = versionDeploy.event || 'tag';
  if (enabled && versionDeploy.tag_pattern === undefined) {
    throw new CliError('config.github.version_deploy.tag_pattern e obrigatorio quando o version_deploy esta ativo.');
  }
  if (enabled && github.auto_deploy === true) {
    throw new CliError('github.auto_deploy e github.version_deploy nao podem ficar ativos ao mesmo tempo.');
  }
  if (versionDeploy.include_prereleases === true && event !== 'release') {
    throw new CliError('github.version_deploy.include_prereleases so pode ser true no modo release.');
  }
}

function validateCreateInput({ plan, paymentMode, config, managedDatabaseCatalog }) {
  const nextTypeProject = normalizeTypeProject(config?.type_project);
  const nextPlan = normalizePlan(plan);
  const nextPaymentMode = normalizePaymentMode(paymentMode);

  if (nextTypeProject === 'job') {
    validateJobPlanAndPayment(nextPlan, nextPaymentMode);
    return {
      plan: nextPlan,
      paymentMode: nextPaymentMode,
      config: validateJobConfig({ ...config, type_project: nextTypeProject }),
    };
  }

  if (!nextPlan || (nextTypeProject !== 'valkey' && !ALLOWED_PLAN_VALUES.has(nextPlan))) {
    throw new CliError(`Plano invalido: "${plan}". Valores aceitos: ${formatAllowedValues(ALLOWED_PLAN_VALUES)}. Docs: ${DOCS_CREATE_HTTP_URL}`);
  }
  if (!nextPaymentMode || !ALLOWED_PAYMENT_MODE_VALUES.has(nextPaymentMode) || nextPaymentMode === 'per_minute') {
    throw new CliError(`Modo de pagamento invalido: "${paymentMode}". Valores aceitos: ${formatAllowedValues(new Set(['hourly', 'monthly', 'yearly']))}. Docs: ${DOCS_PAYMENTS_URL}`);
  }

  if (!nextTypeProject || !ALLOWED_TYPE_PROJECT_VALUES.has(nextTypeProject)) {
    throw new CliError(`type_project invalido: "${config?.type_project}". Valores aceitos: ${formatAllowedValues(ALLOWED_TYPE_PROJECT_VALUES)}. Docs: ${DOCS_CREATE_HTTP_URL}`);
  }

  const hasGenericGitConfig = config?.source !== undefined || config?.build !== undefined;
  if (hasGenericGitConfig && (!isRecord(config.source) || !isRecord(config.build))) {
    throw new CliError('config.source e config.build devem ser informados juntos para projetos com origem Git.');
  }
  if (hasGenericGitConfig && nextTypeProject !== 'http') {
    throw new CliError('config.source e config.build so podem ser usados em projetos HTTP.');
  }
  if (hasGenericGitConfig && config.github !== undefined) {
    throw new CliError('Use config.github ou config.source/config.build, sem misturar os formatos de origem Git.');
  }

  const nextConfig = { ...config, type_project: nextTypeProject };
  if (nextTypeProject === 'valkey') {
    return {
      plan: nextPlan,
      paymentMode: nextPaymentMode,
      config: validateManagedDatabaseConfig(nextConfig, nextPlan, managedDatabaseCatalog),
    };
  }

  if (nextTypeProject === 'http' && nextConfig.github) {
    validateGithubVersionDeployConfig(nextConfig.github);
    const nextRuntime = normalizeRuntime(nextConfig.github.runtime);
    if (!nextRuntime || !ALLOWED_RUNTIME_VALUES.has(nextRuntime)) {
      throw new CliError(`Runtime invalido: "${nextConfig.github.runtime || ''}". Valores aceitos: ${formatAllowedValues(ALLOWED_RUNTIME_VALUES)}. Docs: ${DOCS_RUNTIME_URL}`);
    }
    nextConfig.github = { ...nextConfig.github, runtime: nextRuntime };
  }

  if (nextTypeProject === 'http') {
    const nextExposure = normalizeExposure(nextConfig.exposure);
    if (!nextExposure || !ALLOWED_EXPOSURE_VALUES.has(nextExposure)) {
      throw new CliError(`exposure invalido: "${nextConfig.exposure || ''}". Valores aceitos: ${formatAllowedValues(ALLOWED_EXPOSURE_VALUES)}. Docs: ${DOCS_CREATE_HTTP_URL}`);
    }
    nextConfig.exposure = nextExposure;
  } else if (nextConfig.exposure !== undefined) {
    throw new CliError('exposure deve ser informado apenas para projetos HTTP.');
  }

  const validatedConfig = validateCreateAutoscaling(nextConfig, nextPlan, nextTypeProject);

  return {
    plan: nextPlan,
    paymentMode: nextPaymentMode,
    config: validatedConfig,
  };
}

function maskWizardSummary(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => maskWizardSummary(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [
      entryKey,
      /token|secret|password|access_key/i.test(entryKey) ? '********' : maskWizardSummary(entryValue, entryKey),
    ]));
  }
  if (typeof value === 'string' && /token|secret|password|access_key/i.test(key)) return '********';
  return value;
}

function describeStorage(storage) {
  if (storage.persistent) return `${storage.capacity}Gi (persistente)`;
  return storage.capacity ? `${storage.capacity}Gi (temporario)` : 'temporario, incluido no plano';
}

function printWizardSummary(payload) {
  const masked = maskWizardSummary(payload);
  const projectSummary = masked.config.type_project === 'job'
    ? `  projeto: ${masked.name} | plano: ${masked.plan}`
    : `  projeto: ${masked.name} | plano: ${masked.plan} | pagamento: ${masked.payment_mode}`;
  const lines = [
    '',
    tone('Resumo da criacao', 'green'),
    projectSummary,
    `  tipo: ${masked.config.type_project === 'valkey' ? MANAGED_PROFILE_LABELS[masked.config.profile] || masked.config.profile : masked.config.type_project}`,
  ];

  if (masked.description) lines.push(`  descricao: ${masked.description}`);

  if (masked.config.type_project === 'http') {
    lines.push(`  http: exposicao ${masked.config.exposure} | porta ${masked.config.port} | instancias ${masked.config.instances} | storage ${describeStorage(masked.config.storage)}`);
    if (masked.config.autoscaling?.enabled) {
      lines.push(`  auto-scaling: ${masked.config.instances}-${masked.config.autoscaling.max_instances} instancias | CPU ${masked.config.autoscaling.target_cpu_utilization_percent}% | memoria ${masked.config.autoscaling.target_memory_utilization_percent}%`);
    }
    if (masked.config.github) {
      lines.push(`  github: ${masked.config.github.repository_owner}/${masked.config.github.repository_name}@${masked.config.github.branch} | runtime ${masked.config.github.runtime}@${masked.config.github.version}`);
    } else if (masked.config.image) {
      lines.push(`  imagem: ${masked.config.image.url} | publica: ${masked.config.image.is_public ? 'sim' : 'nao'}`);
    }
  }

  if (masked.config.type_project === 'postgresql' || masked.config.type_project === 'mariadb') {
    lines.push(`  banco: versao ${masked.config.version} | instancias ${masked.config.instances} | storage ${masked.config.storage.capacity}Gi`);
  }

  if (masked.config.type_project === 'job') {
    lines.push(`  Job: cron ${masked.config.job.cron} UTC | storage ${describeStorage(masked.config.storage)}`);
    if (masked.config.image) lines.push(`  imagem: ${masked.config.image.url} | publica: ${masked.config.image.is_public ? 'sim' : 'nao'}`);
    if (masked.config.github) lines.push(`  github: ${masked.config.github.repository_owner}/${masked.config.github.repository_name}@${masked.config.github.branch}`);
  }

  if (masked.config.type_project === 'valkey') {
    lines.push(`  Banco: ${MANAGED_PROFILE_LABELS[masked.config.profile] || masked.config.profile} | versao ${masked.config.version}${masked.config.storage ? ` | storage ${masked.config.storage.capacity}Gi persistente` : ' | sem storage persistente'}`);
  }

  process.stdout.write(`${lines.join('\n')}\n`);
}

async function buildHttpGithubConfig(runtimes) {
  const repository_owner = await promptWizardText({
    label: 'Repository owner',
    required: true,
    examples: ['zenifra'],
    docs: DOCS_RUNTIME_URL,
  });

  const repository_name = await promptWizardText({
    label: 'Repository name',
    required: true,
    examples: ['zenifra-cli'],
    docs: DOCS_RUNTIME_URL,
  });

  const branch = await promptWizardText({
    label: 'Branch',
    required: true,
    examples: ['main'],
    docs: DOCS_RUNTIME_URL,
  });

  const runtimeIds = runtimes.map((entry) => entry.id);
  const runtime = await promptWizardText({
    label: 'Runtime',
    required: true,
    examples: runtimeIds,
    docs: DOCS_RUNTIME_URL,
    allowedValues: runtimeIds,
    normalize: normalizeRuntime,
    validate: (value) => (runtimeIds.includes(value) ? null : `use ${formatAllowedValues(runtimeIds)}`),
  });
  const runtimeEntry = runtimes.find((entry) => entry.id === runtime);
  const versionIds = runtimeEntry.versions.map((entry) => entry.id);

  const version = await promptWizardSelect({
    label: 'Versao do runtime',
    docs: DOCS_RUNTIME_URL,
    examples: versionIds,
    options: versionIds.map((value) => ({ value })),
  });

  const deployMode = await promptWizardSelect({
    label: 'Modo de deploy GitHub',
    docs: DOCS_RUNTIME_URL,
    examples: ['manual', 'branch', 'tag', 'release'],
    options: [
      { value: 'manual', description: 'Deploy iniciado manualmente.' },
      { value: 'branch', description: 'Deploy quando a branch configurada for atualizada.' },
      { value: 'tag', description: 'Deploy quando uma tag corresponder ao padrao.' },
      { value: 'release', description: 'Deploy quando uma release corresponder ao padrao.' },
    ],
  });
  promptWizardSelect.ui.state.httpGithubDeployMode = deployMode;

  let versionDeploy;
  if (deployMode === 'tag' || deployMode === 'release') {
    const tagPattern = await promptWizardText({
      label: 'Padrao de tags',
      required: true,
      examples: ['v*', 'release/?*'],
      docs: DOCS_RUNTIME_URL,
      validate: (value) => isValidGithubTagPattern(value)
        ? null
        : 'use de 1 a 255 caracteres; somente * e ? sao aceitos como curingas',
    });
    const includePrereleases = deployMode === 'release'
      ? await promptWizardBoolean({
        label: 'Incluir prereleases',
        docs: DOCS_RUNTIME_URL,
        examples: ['nao', 'sim'],
      })
      : false;

    versionDeploy = {
      enabled: true,
      event: deployMode,
      tag_pattern: tagPattern,
      include_prereleases: includePrereleases,
    };
  }

  const start_command = await promptWizardText({
    label: 'Start command',
    required: true,
    examples: [runtimeEntry.default_start_command].filter(Boolean),
    docs: DOCS_RUNTIME_URL,
  });

  const preBuildCommand = await promptWizardText({
    label: 'Pre build command',
    examples: ['npm run prisma:generate', 'poetry install'],
    docs: DOCS_RUNTIME_URL,
    emptyValue: null,
  });

  const buildCommandRaw = await promptWizardText({
    label: 'Build command',
    examples: ['npm run build', 'none'],
    docs: DOCS_RUNTIME_URL,
    emptyValue: null,
    normalize: (value) => parseOptionalNullableCommand(value),
  });

  return {
    repository_owner,
    repository_name,
    branch,
    runtime,
    version,
    auto_deploy: deployMode === 'branch',
    ...(versionDeploy ? { version_deploy: versionDeploy } : {}),
    start_command,
    pre_build_command: preBuildCommand,
    build_command: buildCommandRaw,
  };
}

async function buildHttpImageConfig() {
  const isPublic = await promptWizardBoolean({
    label: 'Imagem publica',
    docs: DOCS_CREATE_HTTP_URL,
    examples: ['sim', 'nao'],
  });
  promptWizardBoolean.ui.state.httpImagePublic = isPublic;

  const image = {
    url: await promptWizardText({
      label: 'Image URL',
      required: true,
      examples: ['ghcr.io/zenifra/app:1.0.0', 'registry.example.com/team/api:2026-05-30'],
      docs: DOCS_CREATE_HTTP_URL,
    }),
    is_public: isPublic,
  };

  if (isPublic) return image;

  const authType = await promptWizardSelect({
    label: 'Tipo de autenticacao da imagem',
    docs: DOCS_CREATE_HTTP_URL,
    examples: ['username_password', 'aws'],
    options: [
      { value: 'username_password', description: 'usuario e token do registry' },
      { value: 'aws', description: 'credenciais ECR/registry AWS' },
    ],
  });
  promptWizardSelect.ui.state.httpImageAuthType = authType;

  if (authType === 'username_password') {
    image.authentication = {
      auth_type: 'username_password',
      username: await promptWizardText({
        label: 'Username do registry',
        required: true,
        examples: ['docker-user'],
        docs: DOCS_CREATE_HTTP_URL,
      }),
      token: await promptWizardSecret({
        label: 'Token do registry',
        required: true,
        examples: ['ghp_xxx'],
        docs: DOCS_CREATE_HTTP_URL,
      }),
    };
    return image;
  }

  image.authentication = {
    auth_type: 'aws',
    aws: {
      access_key_id: await promptWizardSecret({
        label: 'AWS access key id',
        required: true,
        examples: ['AKIA...'],
        docs: DOCS_CREATE_HTTP_URL,
      }),
      secret_access_key: await promptWizardSecret({
        label: 'AWS secret access key',
        required: true,
        examples: ['secret'],
        docs: DOCS_CREATE_HTTP_URL,
      }),
      region: await promptWizardText({
        label: 'AWS region',
        required: true,
        examples: ['us-east-1'],
        docs: DOCS_CREATE_HTTP_URL,
      }),
      account_id: await promptWizardText({
        label: 'AWS account id',
        required: true,
        examples: ['123456789012'],
        docs: DOCS_CREATE_HTTP_URL,
      }),
    },
  };
  return image;
}

async function buildHttpConfig({ session, flags, plan, httpPlans, availableInstances }) {
  const source = await promptWizardSelect({
    label: 'Origem do deploy HTTP',
    docs: DOCS_CREATE_HTTP_URL,
    examples: ['github', 'oci'],
    options: [
      { value: 'github', description: 'build a partir de repositorio GitHub' },
      { value: 'oci', description: 'imagem OCI pronta' },
    ],
  });
  promptWizardSelect.ui.state.httpSource = source;
  const githubRuntimes = source === 'github'
    ? (await fetchGitRuntimeCatalog(session, flags)).runtimes
      .filter((entry) => ALLOWED_RUNTIME_VALUES.has(entry?.id) && Array.isArray(entry.versions) && entry.versions.length > 0)
    : [];
  if (source === 'github' && githubRuntimes.length === 0) {
    throw new CliError('Nenhum runtime disponivel para builds GitHub no momento. Tente novamente mais tarde.');
  }

  const port = await promptWizardNumber({
    label: 'Porta da aplicacao',
    docs: DOCS_CREATE_HTTP_URL,
    examples: ['3000', '8080'],
    min: 1,
    max: 65665,
  });

  const instances = await promptWizardNumber({
    label: 'Quantidade de instancias',
    docs: DOCS_CREATE_HTTP_URL,
    examples: ['1', '2', '3'],
    min: 1,
    max: Math.max(1, Number(availableInstances?.[plan] || 1)),
  });

  let autoscaling;
  if (isAutoscalingEnabledForPlan(httpPlans, plan)) {
    const enabled = await promptWizardBoolean({
      label: 'Ativar auto-scaling',
      docs: DOCS_CONFIGURATION_URL,
      examples: ['sim', 'nao'],
    });
    promptWizardBoolean.ui.state.httpAutoscalingEnabled = enabled;
    if (enabled) {
      autoscaling = {
        enabled: true,
        max_instances: await promptWizardNumber({
          label: 'Maximo de instancias do auto-scaling',
          docs: DOCS_CONFIGURATION_URL,
          examples: [String(Math.max(instances, 2))],
          min: instances,
          max: Math.max(instances, Number(availableInstances?.[plan] || instances)),
        }),
        target_cpu_utilization_percent: await promptWizardNumber({
          label: 'CPU alvo do auto-scaling (%)',
          docs: DOCS_CONFIGURATION_URL,
          examples: ['70'],
          min: 1,
          max: 100,
        }),
        target_memory_utilization_percent: await promptWizardNumber({
          label: 'Memoria alvo do auto-scaling (%)',
          docs: DOCS_CONFIGURATION_URL,
          examples: ['80'],
          min: 1,
          max: 100,
        }),
      };
    }
  }

  // Without persistent storage the project gets the temporary disk its plan includes.
  let storage = { persistent: false };
  promptWizardBoolean.ui.state.httpStoragePersistent = false;
  if (plan !== 'free') {
    const persistent = await promptWizardBoolean({
      label: 'Storage persistente',
      docs: DOCS_CONFIGURATION_URL,
      examples: ['sim', 'nao'],
    });
    promptWizardBoolean.ui.state.httpStoragePersistent = persistent;

    if (persistent) {
      storage = {
        persistent,
        dir_path_to_persist: await promptWizardText({
          label: 'Diretorio persistente',
          required: true,
          examples: ['/data'],
          docs: DOCS_CONFIGURATION_URL,
        }),
        capacity: await promptWizardNumber({
          label: 'Capacidade de storage (Gi)',
          docs: DOCS_CONFIGURATION_URL,
          examples: ['1', '5', '10'],
          min: 1,
          max: 250,
        }),
      };
    }
  }

  const envs = await promptWizardPairs({
    introLabel: 'Deseja adicionar variaveis de ambiente?',
    docs: DOCS_CONFIGURATION_URL,
    examples: ['sim', 'nao'],
    stateKey: 'envs',
    itemLabels: [
      { key: 'name', label: 'Nome da env', required: true, examples: ['NODE_ENV'], docs: DOCS_CONFIGURATION_URL },
      { key: 'value', label: 'Valor da env', required: true, examples: ['production'], docs: DOCS_CONFIGURATION_URL },
    ],
  });

  const exposure = await promptWizardSelect({
    label: 'Exposicao HTTP',
    docs: DOCS_CREATE_HTTP_URL,
    examples: WIZARD_HTTP_EXPOSURE_OPTIONS,
    options: WIZARD_HTTP_EXPOSURE_OPTIONS.map((value) => ({ value })),
  });
  promptWizardSelect.ui.state.httpExposure = exposure;

  const isPublicExposure = exposure === 'public';
  const allowBlockIp = isIpAccessEnabled(httpPlans, plan);
  const customWhitelist = isPublicExposure && allowBlockIp
    ? await promptWizardPairs({
      introLabel: 'Deseja configurar whitelist personalizada de entrada?',
      docs: DOCS_CONFIGURATION_URL,
      examples: ['sim', 'nao'],
      stateKey: 'whitelist',
      itemLabels: [
        { key: 'cidr', label: 'CIDR liberado', required: true, examples: ['10.0.0.0/24'], docs: DOCS_CONFIGURATION_URL },
        { key: 'description', label: 'Descricao da whitelist', required: true, examples: ['office'], docs: DOCS_CONFIGURATION_URL },
      ],
    })
    : [];

  const ingress_black_list = isPublicExposure && allowBlockIp
    ? await promptWizardPairs({
      introLabel: 'Deseja adicionar blacklist de entrada?',
      docs: DOCS_CONFIGURATION_URL,
      examples: ['sim', 'nao'],
      stateKey: 'blacklist',
      itemLabels: [
        { key: 'cidr', label: 'CIDR bloqueado', required: true, examples: ['192.168.0.0/24'], docs: DOCS_CONFIGURATION_URL },
        { key: 'description', label: 'Descricao da blacklist', required: true, examples: ['bloqueio temporario'], docs: DOCS_CONFIGURATION_URL },
      ],
    })
    : [];

  const subdomain = isPublicExposure && isSubdomainCustomizable(httpPlans, plan)
    ? await promptWizardText({
      label: 'Subdomain personalizado',
      examples: ['minha-api'],
      docs: DOCS_CONFIGURATION_URL,
    })
    : '';

  return {
    type_project: 'http',
    exposure,
    ...(source === 'github'
      ? { github: await buildHttpGithubConfig(githubRuntimes) }
      : { image: await buildHttpImageConfig() }),
    port,
    instances,
    ...(autoscaling ? { autoscaling } : {}),
    storage,
    envs,
    ...(subdomain ? { subdomain } : {}),
    network_access: {
      ingress_white_list: customWhitelist.length ? customWhitelist : DEFAULT_HTTP_NETWORK_ACCESS.ingress_white_list,
      ingress_black_list,
    },
  };
}

async function buildPostgresqlConfig({ plan, databasePlans }) {
  const maxReplicas = Math.max(1, getMaxReplicasFromFeatures(getPlanFeatures(databasePlans, plan)));
  return {
    type_project: 'postgresql',
    version: await promptWizardSelect({
      label: 'Versao do PostgreSQL',
      docs: DOCS_CREATE_POSTGRESQL_URL,
      examples: ALLOWED_POSTGRESQL_VERSIONS,
      options: ALLOWED_POSTGRESQL_VERSIONS.map((value) => ({ value })),
    }),
    instances: await promptWizardSelect({
      label: 'Instancias do PostgreSQL',
      docs: DOCS_CREATE_POSTGRESQL_URL,
      examples: ['1', '2', String(maxReplicas)],
      options: Array.from({ length: maxReplicas }, (_, index) => String(index + 1)).map((value) => ({ value })),
    }).then((value) => Number(value)),
    storage: {
      persistent: true,
      capacity: plan === 'db-free'
        ? 1
        : await promptWizardNumber({
          label: 'Capacidade de storage do banco (Gi)',
          docs: DOCS_DATABASE_CONFIGURATION_URL,
          examples: ['1', '10', '20'],
          min: 1,
          max: 250,
        }),
    },
    envs: [],
    network_access: DEFAULT_HTTP_NETWORK_ACCESS,
  };
}

async function buildMariadbConfig() {
  return {
    type_project: 'mariadb',
    version: await promptWizardSelect({
      label: 'Versao do MariaDB',
      docs: DOCS_CREATE_MARIADB_URL,
      examples: ALLOWED_MARIADB_VERSIONS,
      options: ALLOWED_MARIADB_VERSIONS.map((value) => ({ value })),
    }),
    instances: 3,
    storage: {
      persistent: true,
      capacity: await promptWizardNumber({
        label: 'Capacidade de storage do banco (Gi)',
        docs: DOCS_DATABASE_CONFIGURATION_URL,
        examples: ['1', '10', '20'],
        min: 1,
        max: 250,
      }),
    },
    envs: [],
    network_access: DEFAULT_HTTP_NETWORK_ACCESS,
  };
}

async function buildManagedDatabaseConfig({ profile, plan, catalog }) {
  const planDefinition = catalog.plans.find((entry) => entry.id === plan && entry.profile === profile);
  const profileDefinition = catalog.profiles.find((entry) => entry.id === profile);
  if (!planDefinition || !profileDefinition) {
    throw new CliError('O catalogo de Key Value, Cache e Queue nao possui o plano ou perfil selecionado. Tente novamente.');
  }

  let storage;
  if (profileDefinition.persistence) {
    storage = {
      persistent: true,
      capacity: await promptWizardNumber({
        label: `Capacidade de armazenamento persistente (Gi, inclui ${planDefinition.included_storage_gb ?? 0} Gi)`,
        docs: DOCS_CREATE_MANAGED_DATABASE_URL,
        examples: [String(Math.max(1, planDefinition.included_storage_gb ?? 1)), '10', '20'],
        min: 1,
        max: 250,
      }),
    };
  }

  return {
    type_project: 'valkey',
    profile,
    version: catalog.version,
    ...(storage ? { storage } : {}),
  };
}

async function buildJobConfig() {
  const image = {
    url: await promptWizardText({
      label: 'Imagem OCI da tarefa',
      required: true,
      examples: ['ghcr.io/example/report:1.0.0', 'registry.example.com/team/job@sha256:digest'],
      docs: DOCS_CONFIGURATION_URL,
      validate: (value) => {
        const reference = value.trim();
        return reference.length >= OCI_IMAGE_REFERENCE_MIN_LENGTH
          && reference.length <= OCI_IMAGE_REFERENCE_MAX_LENGTH
          && OCI_IMAGE_REFERENCE_PATTERN.test(reference)
          ? null
          : 'use uma referencia OCI com registro e tag ou digest';
      },
    }),
    is_public: true,
  };
  const persistent = await promptWizardBoolean({
    label: 'Armazenamento persistente',
    docs: DOCS_CONFIGURATION_URL,
    examples: ['sim', 'nao'],
  });
  const storage = {
    persistent,
    capacity: await promptWizardNumber({
      label: 'Capacidade de armazenamento (Gi)',
      docs: DOCS_CONFIGURATION_URL,
      examples: ['1', '5', '10'],
      min: 1,
      max: 250,
    }),
    ...(persistent ? {
      dir_path_to_persist: await promptWizardText({
        label: 'Diretorio persistente',
        required: true,
        examples: ['/data'],
        docs: DOCS_CONFIGURATION_URL,
      }),
    } : {}),
  };
  const envs = await promptWizardPairs({
    introLabel: 'Deseja adicionar variaveis de ambiente?',
    docs: DOCS_CONFIGURATION_URL,
    examples: ['sim', 'nao'],
    stateKey: 'jobEnvs',
    itemLabels: [
      { key: 'name', label: 'Nome da env', required: true, examples: ['MODE'], docs: DOCS_CONFIGURATION_URL },
      { key: 'value', label: 'Valor da env', required: true, examples: ['daily'], docs: DOCS_CONFIGURATION_URL },
    ],
  });
  const cron = await promptWizardText({
    label: 'Cron em UTC (cinco campos)',
    required: true,
    examples: ['0 * * * *'],
    docs: DOCS_CONFIGURATION_URL,
    validate: (value) => value.split(/\s+/).filter(Boolean).length === 5 ? null : 'use exatamente cinco campos em UTC',
  });
  return { type_project: 'job', image, envs, storage, job: { cron } };
}

async function runProjectCreateWizard(session, flags) {
  const catalogs = await fetchWizardCatalogs(session, flags);
  const ui = createWizardUi();
  promptWizardText.ui = ui;
  promptWizardSecret.ui = ui;
  promptWizardBoolean.ui = ui;
  promptWizardSelect.ui = ui;
  promptWizardNumber.ui = ui;

  process.stdout.write(`${tone('Wizard interativo de criacao de projeto Zenifra', 'green')}\n`);
  process.stdout.write(`${toneDim('Digite ? para ajuda detalhada em qualquer campo.')}\n`);

  const name = await promptWizardText({
    label: 'Nome do projeto',
    required: true,
    examples: ['api-web', 'db-app-01'],
    docs: DOCS_CONFIGURATION_URL,
  });
  const description = await promptWizardText({
    label: 'Descricao',
    examples: ['API publica da empresa'],
    docs: DOCS_CONFIGURATION_URL,
  });
  const selectedType = await promptWizardSelect({
    label: 'Tipo do projeto',
    docs: DOCS_CONFIGURATION_URL,
    examples: WIZARD_TYPE_PROJECT_OPTIONS,
    options: WIZARD_TYPE_PROJECT_OPTIONS.map((value) => ({ value })),
    extraValues: ['job'],
    inlineLimit: WIZARD_TYPE_PROJECT_OPTIONS.length,
  });
  const profile = WIZARD_MANAGED_DATABASE_PROFILES[selectedType];
  const typeProject = profile ? 'valkey' : selectedType;
  ui.state.typeProject = typeProject;
  ui.state.managedProfile = profile;
  const managedDatabaseCatalog = typeProject === 'valkey'
    ? requireManagedDatabaseCatalog(unwrapData(await request(session, flags, 'GET', '/managed-services/catalog')))
    : undefined;
  const jobPlans = typeProject === 'job'
    ? requireJobPlans(unwrapData(await request(session, flags, 'GET', '/project/job/plans')))
    : undefined;
  const planOptions = typeProject === 'http'
    ? sortWizardOptions(catalogs.httpPlans
      .map((plan) => plan?.plan)
      .filter((plan) => WIZARD_HTTP_PLAN_OPTIONS.includes(plan) && Number(catalogs.availableInstances?.[plan] || 0) > 0), WIZARD_HTTP_PLAN_OPTIONS)
    : typeProject === 'valkey'
      ? managedDatabaseCatalog.plans
        .filter((planDefinition) => planDefinition.profile === profile)
        .map((planDefinition) => planDefinition.id)
      : typeProject === 'job'
        ? sortWizardOptions(jobPlans.map((plan) => plan?.plan || plan?.id).filter(Boolean), WIZARD_JOB_PLAN_OPTIONS)
    : sortWizardOptions(catalogs.databasePlans
      .map((plan) => plan?.plan)
      .filter((plan) => WIZARD_DATABASE_PLAN_OPTIONS.includes(plan) && (typeProject !== 'mariadb' || plan !== 'db-free')), WIZARD_DATABASE_PLAN_OPTIONS);
  const plan = await promptWizardSelect({
    label: 'Plano',
    docs: typeProject === 'http'
      ? DOCS_CREATE_HTTP_URL
      : typeProject === 'valkey' ? DOCS_CREATE_MANAGED_DATABASE_URL
        : typeProject === 'job' ? DOCS_CONFIGURATION_URL : DOCS_DATABASE_CONFIGURATION_URL,
    examples: [planOptions[0], planOptions.at(-1)],
    options: planOptions.map((value) => ({ value })),
  });
  ui.state.plan = plan;
  if (typeProject === 'http') {
    ui.state.planAllowsBlockIp = isIpAccessEnabled(catalogs.httpPlans, plan);
    ui.state.planAllowsSubdomain = isSubdomainCustomizable(catalogs.httpPlans, plan);
    ui.state.planAllowsAutoscaling = isAutoscalingEnabledForPlan(catalogs.httpPlans, plan);
  }
  const paymentMode = typeProject === 'job' ? 'per_minute' : await promptWizardSelect({
    label: 'Modo de pagamento',
    docs: DOCS_PAYMENTS_URL,
    examples: WIZARD_PAYMENT_MODE_OPTIONS,
    options: WIZARD_PAYMENT_MODE_OPTIONS.map((value) => ({ value })),
  });

  let config;
  if (typeProject === 'http') {
    config = await buildHttpConfig({
      session,
      flags,
      plan,
      httpPlans: catalogs.httpPlans,
      availableInstances: catalogs.availableInstances,
    });
  } else if (typeProject === 'postgresql') {
    config = await buildPostgresqlConfig({ plan, databasePlans: catalogs.databasePlans });
  } else if (typeProject === 'valkey') {
    config = await buildManagedDatabaseConfig({ profile, plan, catalog: managedDatabaseCatalog });
  } else if (typeProject === 'job') {
    config = await buildJobConfig();
  } else {
    config = await buildMariadbConfig();
  }

  const payload = {
    name,
    ...(description ? { description } : {}),
    plan,
    payment_mode: paymentMode,
    config,
  };

  printWizardSummary(payload);
  const confirmed = await promptWizardBoolean({
    label: 'Confirmar criacao do projeto',
    docs: typeProject === 'http'
      ? DOCS_CREATE_HTTP_URL
      : typeProject === 'valkey' ? DOCS_CREATE_MANAGED_DATABASE_URL : DOCS_DATABASE_CONFIGURATION_URL,
    examples: ['sim', 'nao'],
  });
  if (!confirmed) return null;
  return payload;
}

// VM plans look like "<n>vcpu-<n>gib" (see "zenifra vm plans"); a VM has its own command.
const VM_PLAN_PATTERN = /^\d+vcpu-\d+gib$/;

function rejectVmPlanInProjectCreate(plan) {
  if (!VM_PLAN_PATTERN.test(String(plan ?? '').trim().toLowerCase())) return;
  throw new CliError(`"${plan}" e um plano de maquina virtual. Crie a VM com "zenifra vm create --name <nome> --plan ${String(plan).trim().toLowerCase()} --image <imagem> --ssh-key-file ~/.ssh/id_ed25519.pub". Veja "zenifra vm plans" e "zenifra vm images".`);
}

async function handleProjectCreate(session, flags) {
  if (flags.plan && flags.plan !== true) rejectVmPlanInProjectCreate(flags.plan);
  const orgId = await resolveOrgId(session, flags);
  const wizardPayload = hasWizardCreateInput(flags) ? await runProjectCreateWizard(session, flags) : null;

  if (wizardPayload === null && hasWizardCreateInput(flags)) {
    process.stdout.write('Operacao cancelada pelo usuario.\n');
    return;
  }

  const name = wizardPayload?.name || flags.name || await prompt('Nome do projeto');
  const description = wizardPayload?.description || flags.description;
  const plan = wizardPayload?.plan || flags.plan || await prompt('Plano');
  rejectVmPlanInProjectCreate(plan);
  const config = wizardPayload?.config || await parseConfig(flags.config || await prompt('Config JSON ou @arquivo'));
  if (Array.isArray(config?.custom_domains)) {
    config.custom_domains = normalizeCustomDomains(config.custom_domains, { primaryDomain: config.domain });
  }
  const typeProject = normalizeTypeProject(config?.type_project);
  const idempotencyKey = flags.idempotencyKey !== undefined
    ? validateIdempotencyKey(flags.idempotencyKey)
    : typeProject === 'valkey' ? randomUUID() : undefined;
  const paymentMode = typeProject === 'job'
    ? flags.paymentMode || 'per_minute'
    : wizardPayload?.payment_mode || flags.paymentMode || await prompt('Modo de pagamento');
  const managedDatabaseCatalog = typeProject === 'valkey'
    ? requireManagedDatabaseCatalog(unwrapData(await request(session, flags, 'GET', '/managed-services/catalog')))
    : undefined;
  const validated = validateCreateInput({ plan, paymentMode, config, managedDatabaseCatalog });

  if (validated.config.source !== undefined || validated.config.build !== undefined) {
    if (!await supportsNeutralGitRoutes(session, flags, orgId)) {
      throw new CliError('Esta API nao oferece suporte a criacao de projetos com origem Git generica. Atualize a API ou use a configuracao GitHub legada compativel.');
    }
  }

  const payload = await request(session, flags, 'POST', '/project', {
    orgId,
    headers: idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey },
    body: {
      name,
      ...(description ? { description: String(description) } : {}),
      plan: validated.plan,
      payment_mode: validated.paymentMode,
      config: validated.config,
    },
  });

  if (flags.json) {
    return printJson(validated.config.type_project === 'job' ? sanitizeJobProjectResponse(payload) : payload);
  }
  if (wizardPayload) {
    closePromptResources();
  }
  const project = unwrapData(payload);
  const rows = [
    { field: 'Projeto', value: projectIdOf(project) || 'id indisponivel' },
    ...(validated.config.type_project === 'job' ? [] : project.domain ? [{ field: 'Dominio', value: formatPublicUrl(project.domain) }] : []),
    ...(project.api_key ? [{ field: 'API key', value: project.api_key }] : []),
  ];
  if (validated.config.type_project === 'valkey') {
    const service = project.managed_service || {};
    rows.push(
      { field: 'Perfil', value: MANAGED_PROFILE_LABELS[service.profile || validated.config.profile] || service.profile || validated.config.profile },
      { field: 'Host', value: service.host || '-' },
      { field: 'Porta', value: service.port ?? '-' },
      { field: 'TLS', value: service.tls === true ? 'sim' : 'nao' },
    );
    if (service.connection_string) {
      rows.push({ field: 'String de conexao', value: service.connection_string });
      process.stdout.write('Salve a string de conexao em um local seguro; ela pode nao ser exibida novamente.\n');
    } else {
      rows.push({ field: 'Credencial', value: 'nao retornada nesta resposta; use database credentials rotate' });
    }
  }
  process.stdout.write('\n');
  printTable(rows, [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value },
  ]);
}

async function getProject(session, flags, projectId, orgId) {
  return unwrapData(await request(session, flags, 'GET', `/project/${projectId}`, { orgId }));
}

async function handleProjectInfo(session, flags) {
  const projectId = requireProjectId(flags, 'project info');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const project = await getProject(session, flags, projectId, orgId);

  if (flags.json) return printJson(projectInfoForOutput(
    isJobProject(project) ? sanitizePublicProject(project) : project,
  ));
  printProject({ ...project, id: projectId });
}

function githubConfigFromPayload(payload) {
  const github = isRecord(payload?.github)
    ? payload.github
    : isRecord(payload?.config?.github) ? payload.config.github : payload;
  if (!isRecord(github) || !github.repository_owner || !github.repository_name) {
    throw new CliError('O projeto nao possui uma configuracao GitHub disponivel.');
  }
  return github;
}

function publicGithubConfiguration(github) {
  const output = Object.fromEntries(GITHUB_PUBLIC_CONFIG_FIELDS
    .filter((field) => github[field] !== undefined)
    .map((field) => [field, github[field]]));
  if (isRecord(github.version_deploy)) {
    output.version_deploy = Object.fromEntries(GITHUB_PUBLIC_VERSION_DEPLOY_FIELDS
      .filter((field) => github.version_deploy[field] !== undefined)
      .map((field) => [field, github.version_deploy[field]]));
  }
  return output;
}

function githubDeploymentMode(github) {
  const versionDeployEnabled = github.version_deploy?.enabled === true;
  if (github.auto_deploy === true && versionDeployEnabled) {
    throw new CliError('A configuracao GitHub do projeto possui modos de deploy conflitantes.');
  }
  if (github.auto_deploy === true) return 'branch';
  if (!versionDeployEnabled) return 'manual';
  if (!ALLOWED_GITHUB_VERSION_DEPLOY_EVENTS.has(github.version_deploy.event)) {
    throw new CliError('A configuracao GitHub do projeto possui um modo de deploy invalido.');
  }
  return github.version_deploy.event;
}

function printGithubConfiguration(github) {
  const mode = githubDeploymentMode(github);
  const rows = [
    { field: 'Repositorio', value: `${github.repository_owner}/${github.repository_name}` },
    { field: 'Branch', value: github.branch || '-' },
    { field: 'Runtime', value: github.runtime ? `${github.runtime}@${github.version || '-'}` : '-' },
    { field: 'Modo de deploy', value: mode },
  ];
  if (mode === 'tag' || mode === 'release') {
    rows.push(
      { field: 'Padrao de tags', value: github.version_deploy.tag_pattern || '-' },
      { field: 'Incluir prereleases', value: github.version_deploy.include_prereleases === true ? 'sim' : 'nao' },
    );
  }
  printTable(rows, [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value },
  ]);
}

function parseGithubDeploySettings(flags) {
  const mode = String(flags.mode || '').toLowerCase();
  if (!['manual', 'branch', 'tag', 'release'].includes(mode)) {
    throw new CliError('Informe --mode manual, branch, tag ou release.');
  }

  const usesVersionDeploy = mode === 'tag' || mode === 'release';
  const hasTagPattern = flags.tagPattern !== undefined;
  const hasPrereleaseOption = flags.includePrereleases !== undefined;
  if (hasTagPattern && typeof flags.tagPattern !== 'string') {
    throw new CliError('--tag-pattern requires a value.');
  }
  if (hasPrereleaseOption && typeof flags.includePrereleases !== 'string') {
    throw new CliError('--include-prereleases requires a value of true or false.');
  }
  if (usesVersionDeploy && !hasTagPattern) {
    throw new CliError('--tag-pattern e obrigatorio para os modos tag e release.');
  }
  if (!usesVersionDeploy && hasTagPattern) {
    throw new CliError('--tag-pattern so pode ser usado nos modos tag e release.');
  }
  if (hasPrereleaseOption && mode !== 'release') {
    throw new CliError('--include-prereleases so pode ser usado com --mode release.');
  }

  let includePrereleases = false;
  if (hasPrereleaseOption) {
    const value = String(flags.includePrereleases).toLowerCase();
    if (value !== 'true' && value !== 'false') {
      throw new CliError('--include-prereleases deve ser true ou false.');
    }
    includePrereleases = value === 'true';
  }

  const tagPattern = usesVersionDeploy ? String(flags.tagPattern) : undefined;
  if (usesVersionDeploy && !isValidGithubTagPattern(tagPattern)) {
    throw new CliError('Tag pattern invalido: use de 1 a 255 caracteres e evite caracteres de controle, [ ] { } e barra invertida.');
  }

  return {
    mode,
    includePrereleases,
    body: {
      auto_deploy: mode === 'branch',
      version_deploy: usesVersionDeploy
        ? { enabled: true, event: mode, tag_pattern: tagPattern, include_prereleases: includePrereleases }
        : { enabled: false },
    },
  };
}

function githubDeploySettingsMatch(github, desired) {
  let currentMode;
  try {
    currentMode = githubDeploymentMode(github);
  } catch {
    return false;
  }
  if (currentMode !== desired.mode) return false;
  if (desired.mode !== 'tag' && desired.mode !== 'release') return true;

  const versionDeploy = github.version_deploy || {};
  return versionDeploy.enabled === true
    && versionDeploy.event === desired.mode
    && versionDeploy.tag_pattern === desired.body.version_deploy.tag_pattern
    && (versionDeploy.include_prereleases === true) === desired.includePrereleases;
}

async function handleProjectGithub(session, flags) {
  const projectId = requireProjectId(flags, 'project github');
  if (!projectId) return;
  const orgId = await resolveOrgId(session, flags);
  const github = githubConfigFromPayload(unwrapData(await request(session, flags, 'GET', `/project/${projectId}/github`, { orgId })));
  const publicConfig = publicGithubConfiguration(github);

  if (flags.json) return printJson(publicConfig);
  printGithubConfiguration(github);
}

async function handleProjectGithubDeploySettingsSet(session, flags) {
  const projectId = requireProjectId(flags, 'project github deploy-settings set');
  if (!projectId) return;
  const desired = parseGithubDeploySettings(flags);
  const orgId = await resolveOrgId(session, flags);

  await request(session, flags, 'PATCH', `/project/${projectId}/github/deploy-settings`, {
    orgId,
    body: desired.body,
  });
  const github = githubConfigFromPayload(unwrapData(await request(session, flags, 'GET', `/project/${projectId}/github`, { orgId })));
  if (!githubDeploySettingsMatch(github, desired)) {
    throw new CliError('A configuracao solicitada nao foi confirmada pela API. Consulte "zenifra project github".');
  }

  const publicConfig = publicGithubConfiguration(github);
  if (flags.json) return printJson(publicConfig);
  process.stdout.write(`Configuracao de deploy GitHub confirmada: ${desired.mode}${desired.mode === 'tag' || desired.mode === 'release' ? ` (${desired.body.version_deploy.tag_pattern})` : ''}.\n`);
}

async function handleProjectLifecycleMutation(session, flags, action) {
  const commandKey = `project ${action}`;
  const projectId = requireProjectId(flags, commandKey);
  if (!projectId) return;

  const orgId = await resolveOrgId(session, flags);
  await request(session, flags, 'PATCH', `/project/${projectId}/${action}`, { orgId });
  const project = await getProject(session, flags, projectId, orgId);

  if (flags.json) return printJson(projectInfoForOutput(project));
  printProject({ ...project, id: projectId });
}

async function handleProjectDelete(session, flags) {
  const projectId = requireProjectId(flags, 'project delete');
  if (!projectId) return;
  if (flags.yes !== true) {
    throw new CliError('A remocao exige --yes. Nenhuma solicitacao foi enviada.');
  }

  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'DELETE', `/project/${projectId}`, { orgId });

  if (flags.json) return printJson(payload);
  process.stdout.write('Projeto removido.\n');
}

async function handleProjectUrl(session, flags) {
  const projectId = requireProjectId(flags, 'project url');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const project = await getProject(session, flags, projectId, orgId);
  const url = projectUrlOf(project);
  const payload = {
    project_id: projectId,
    url,
    domain: project.domain || null,
    custom_domains: project.custom_domains || [],
  };

  if (flags.json) return printJson(payload);
  if (!url) throw new CliError('Projeto nao possui URL disponivel.');
  process.stdout.write(`${url}\n`);
}

async function handleProjectLogs(session, flags) {
  const projectId = requireProjectId(flags, 'project logs');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const query = buildQuery(flags, ['instance']);
  const logs = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/logs${query}`, { orgId }));

  printLogs(logs, flags);
}

const PUBLIC_JOB_RUN_KEYS = [
  'status',
  'scheduled_at',
  'started_at',
  'finished_at',
  'duration_seconds',
  'billed_minutes',
  'plan',
  'currency',
  'amount',
];

function sanitizeJobRun(run) {
  if (!run || typeof run !== 'object' || Array.isArray(run)) return {};
  const output = {};
  const id = run.id || run.run_id;
  if (id !== undefined) output.id = id;
  for (const key of PUBLIC_JOB_RUN_KEYS) {
    if (run[key] !== undefined) output[key] = run[key];
  }
  return output;
}

function jobRunsDataOf(data) {
  if (Array.isArray(data)) return { runs: data.map(sanitizeJobRun), pagination: null };
  if (!data || typeof data !== 'object') return { runs: [], pagination: null };
  return {
    runs: Array.isArray(data.runs) ? data.runs.map(sanitizeJobRun) : [],
    pagination: data.pagination ?? null,
  };
}

function sanitizeJobRunResponse(data) {
  if (data && typeof data === 'object' && !Array.isArray(data) && data.run !== undefined) {
    return { run: sanitizeJobRun(data.run) };
  }
  return sanitizeJobRun(data);
}

function formatJobRunDuration(durationSeconds) {
  if (durationSeconds === undefined || durationSeconds === null || !Number.isFinite(Number(durationSeconds))) return '-';
  return `${Number(Number(durationSeconds).toFixed(1))} s`;
}

function formatJobRunAmount(run) {
  const amount = run.amount;
  if (amount === undefined || amount === null) return '-';
  return formatJobBrlFromCents(amount);
}

function printJobRuns(data) {
  const runs = asArray(data?.runs);
  printTable(runs, [
    { label: 'ID', value: (run) => run.id || '-' },
    { label: 'Status', value: (run) => run.status || '-' },
    { label: 'Agendada', value: (run) => run.scheduled_at || '-' },
    { label: 'Iniciada', value: (run) => run.started_at || '-' },
    { label: 'Finalizada', value: (run) => run.finished_at || '-' },
    { label: 'Duracao', value: (run) => formatJobRunDuration(run.duration_seconds) },
    { label: 'Minutos cobrados', value: (run) => run.billed_minutes ?? '-' },
    { label: 'Valor', value: formatJobRunAmount },
  ]);
  printPagination(data?.pagination, 'execucao');
}

function sanitizeJobRunLogEntries(logs) {
  if (!Array.isArray(logs)) return logs;
  return logs.map((entry) => {
    if (typeof entry === 'string') return entry;
    if (!entry || typeof entry !== 'object') return String(entry ?? '');
    return Object.fromEntries(['sequence', 'timestamp', 'level', 'message']
      .filter((key) => entry[key] !== undefined)
      .map((key) => [key, entry[key]]));
  });
}

function sanitizeJobRunLogs(data) {
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) return sanitizeJobRunLogEntries(data);
  if (!data || typeof data !== 'object') return data;
  const output = {};
  for (const key of ['logs', 'next_cursor', 'truncated', 'finished', 'status']) {
    if (data[key] !== undefined) output[key] = key === 'logs' ? sanitizeJobRunLogEntries(data[key]) : data[key];
  }
  return output;
}

function skipTerminalString(text, index) {
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === 0x07 || code === 0x9c) return index + 1;
    if (code === 0x1b && text.charCodeAt(index + 1) === 0x5c) return index + 2;
    index += 1;
  }
  return index;
}

function skipTerminalCsi(text, index) {
  while (index < text.length) {
    const code = text.charCodeAt(index);
    index += 1;
    if (code >= 0x40 && code <= 0x7e) break;
  }
  return index;
}

function skipTerminalEscape(text, index) {
  const next = text.charCodeAt(index);
  if (next >= 0x30 && next <= 0x7e) return index + 1;
  while (index < text.length && text.charCodeAt(index) >= 0x20 && text.charCodeAt(index) <= 0x2f) {
    index += 1;
  }
  if (index < text.length && text.charCodeAt(index) >= 0x30 && text.charCodeAt(index) <= 0x7e) {
    return index + 1;
  }
  return index;
}

function stripTerminalControls(value) {
  const text = String(value ?? '');
  let output = '';
  let index = 0;

  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === 0x1b) {
      const next = text.charCodeAt(index + 1);
      if (next === 0x5d) {
        index = skipTerminalString(text, index + 2);
      } else if (next === 0x50 || next === 0x58 || next === 0x5e || next === 0x5f) {
        index = skipTerminalString(text, index + 2);
      } else if (next === 0x5b) {
        index = skipTerminalCsi(text, index + 2);
      } else {
        index = skipTerminalEscape(text, index + 1);
      }
      continue;
    }
    if (code === 0x9b) {
      index = skipTerminalCsi(text, index + 1);
      continue;
    }
    if (code === 0x9d || code === 0x90 || code === 0x98 || code === 0x9e || code === 0x9f) {
      index = skipTerminalString(text, index + 1);
      continue;
    }
    if ((code <= 0x1f && code !== 0x09 && code !== 0x0a) || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      index += 1;
      continue;
    }
    output += text[index];
    index += 1;
  }

  return output;
}

function printHumanJobRunLogs(logs) {
  if (Array.isArray(logs)) {
    for (const log of logs) {
      const line = typeof log === 'string' ? log : buildLogLineOf(log);
      process.stdout.write(`${stripTerminalControls(line)}\n`);
    }
    return;
  }
  const value = logs || '';
  process.stdout.write(`${stripTerminalControls(value)}${String(value).endsWith('\n') ? '' : '\n'}`);
}

async function handleProjectRuns(session, flags) {
  const projectId = requireProjectId(flags, 'project runs');
  if (!projectId) return;
  validateProjectListFlags(flags, { maxLimit: 50 });
  const orgId = await resolveOrgId(session, flags);
  const query = buildQuery(flags, ['page', 'limit']);
  const data = jobRunsDataOf(unwrapData(await request(session, flags, 'GET', `/project/${projectId}/job-runs${query}`, { orgId })));

  if (flags.json) return printJson(data);
  printJobRuns(data);
}

async function handleProjectRunCancel(session, flags) {
  const projectId = requireProjectId(flags, 'project runs cancel');
  if (!projectId) return;
  if (!flags.run && !flags.runId || flags.run === true || flags.runId === true) {
    printCommandHelpAndFail('project runs cancel');
    return;
  }
  const runId = String(flags.run || flags.runId);
  const orgId = await resolveOrgId(session, flags);
  const data = unwrapData(await request(
    session,
    flags,
    'POST',
    `/project/${projectId}/job-runs/${encodeURIComponent(runId)}/cancel`,
    { orgId, body: {} },
  ));

  if (flags.json) return printJson(sanitizeJobRunResponse(data));
  const run = data?.run || data;
  process.stdout.write(`Execucao: ${run?.status || 'cancelled'}\n`);
}

async function handleProjectRunLogs(session, flags) {
  const projectId = requireProjectId(flags, 'project runs logs');
  if (!projectId) return;
  if (!flags.run && !flags.runId || flags.run === true || flags.runId === true) {
    printCommandHelpAndFail('project runs logs');
    return;
  }
  const runId = String(flags.run || flags.runId);
  const orgId = await resolveOrgId(session, flags);
  const data = sanitizeJobRunLogs(unwrapData(await request(
    session,
    flags,
    'GET',
    `/project/${projectId}/job-runs/${encodeURIComponent(runId)}/logs`,
    { orgId },
  )));

  if (flags.json) return printJson(data);
  const logs = typeof data === 'object' && data !== null && !Array.isArray(data) ? data.logs : data;
  printHumanJobRunLogs(logs);
}

async function handleProjectMetricsCapabilities(session, flags) {
  const projectId = requireProjectId(flags, 'project metrics capabilities');
  if (!projectId) return;
  const orgId = await resolveOrgId(session, flags);
  const capabilities = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/metrics/capabilities`, { orgId }));

  if (flags.json) return printJson(capabilities);
  printMetricsCapabilities(capabilities);
}

async function handleProjectMetrics(session, flags) {
  const projectId = requireProjectId(flags, 'project metrics');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const query = buildQuery(flags, ['instance']);
  const metrics = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/metrics${query}`, { orgId }));

  if (flags.json) return printJson(metrics);
  if (metrics?.type === 'valkey') {
    return printManagedDatabaseMetrics(metrics);
  }
  if (Array.isArray(metrics)) {
    return printTable(metrics, [
      { label: 'Instancia', value: (metric) => metric.instance || '-' },
      { label: 'Tipo', value: (metric) => metric.type || '-' },
      { label: 'CPU', value: (metric) => metric.cpu ?? '-' },
      { label: 'Memoria', value: (metric) => metric.memory ?? '-' },
    ]);
  }
  printJson(metrics);
}

async function handleProjectNetwork(session, flags) {
  const projectId = requireProjectId(flags, 'project network');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const view = String(flags.view || 'summary');
  const allowedViews = new Set(['summary', 'status-codes', 'routes', 'user-agents', 'request-events', 'source-ips']);

  if (!allowedViews.has(view)) {
    throw new CliError('View de rede invalida. Use summary, status-codes, routes, user-agents, request-events ou source-ips.');
  }

  const data = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/metrics/network/${view}`, { orgId }));
  if (flags.json) return printJson(data);
  printJson(data);
}

async function handleProjectImageSet(session, flags) {
  const projectId = requireProjectId(flags, 'project image set');
  if (!projectId) return
  const image = flags.image || await prompt('Imagem');
  if (!image) {
    printCommandHelpAndFail('project image set')
    return
  }

  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'PATCH', `/project/${projectId}/image`, {
    orgId,
    body: { image: String(image) },
  });

  if (flags.json) return printJson(payload);
  if (payload?.code === 'IMAGE_DOWNLOAD_IN_PROGRESS') {
    process.stdout.write('A nova imagem ainda esta baixando. A versao atual continua no ar e sera trocada assim que o download terminar.\n');
    return;
  }
  process.stdout.write('Imagem atualizada com sucesso.\n');
}

async function handleProjectExposureSet(session, flags) {
  const projectId = requireProjectId(flags, 'project exposure set');
  if (!projectId) return
  const exposure = normalizeExposure(flags.exposure);

  if (!ALLOWED_EXPOSURE_VALUES.has(exposure)) {
    throw new CliError('exposure invalido. Use public ou private.');
  }

  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'PATCH', `/project/${projectId}/exposure`, {
    orgId,
    body: { exposure },
  });

  if (flags.json) return printJson(payload);

  printTable([
    { field: 'Exposicao', value: payload.exposure || exposure },
    { field: 'Dominio', value: payload.domain ? formatPublicUrl(payload.domain) : '-' },
    { field: 'Dominios customizados', value: asArray(payload.custom_domains).join(', ') || '-' },
  ], [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value },
  ]);
}

async function getProjectEnvs(session, flags, projectId, orgId) {
  return asArray(unwrapData(await request(session, flags, 'GET', `/project/${projectId}/envs`, { orgId })));
}

async function patchProjectEnvs(session, flags, projectId, orgId, envs) {
  return request(session, flags, 'PATCH', `/project/${projectId}/envs`, {
    orgId,
    body: { envs },
  });
}

async function handleProjectEnvs(session, flags) {
  const projectId = requireProjectId(flags, 'project envs');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const envs = await getProjectEnvs(session, flags, projectId, orgId);

  printEnvs(envs, flags);
}

async function handleProjectEnvMutation(session, flags, action) {
  const helpKeyByAction = {
    add: 'project env add',
    update: 'project env update',
    remove: 'project env remove',
  }
  const helpKey = helpKeyByAction[action]
  const projectId = requireProjectId(flags, helpKey);
  if (!projectId) return
  const name = String(flags.name || '').trim();
  if (!name) {
    printCommandHelpAndFail(helpKey)
    return
  }

  const needsValue = action === 'add' || action === 'update';
  const value = needsValue ? String(flags.value ?? await promptHidden('Valor')) : undefined;
  if (needsValue && !value) {
    printCommandHelpAndFail(helpKey)
    return
  }

  const orgId = await resolveOrgId(session, flags);
  const envs = await getProjectEnvs(session, flags, projectId, orgId);
  const existingIndex = envs.findIndex((env) => env.name === name);

  if (action === 'add' && existingIndex !== -1) {
    throw new CliError(`Env ${name} ja existe. Use "zenifra project env update".`);
  }

  if ((action === 'update' || action === 'remove') && existingIndex === -1) {
    throw new CliError(`Env ${name} nao existe.`);
  }

  const nextEnvs = [...envs];
  if (action === 'add') nextEnvs.push({ name, value });
  if (action === 'update') nextEnvs[existingIndex] = { ...nextEnvs[existingIndex], name, value };
  if (action === 'remove') nextEnvs.splice(existingIndex, 1);

  const payload = await patchProjectEnvs(session, flags, projectId, orgId, nextEnvs);

  if (flags.json) {
    return printJson({
      status: payload.status || 'success',
      message: payload.message || 'updated with success',
      envs: envsForOutput(nextEnvs),
    });
  }

  process.stdout.write(`Env ${name} ${action === 'remove' ? 'removida' : 'atualizada'} com sucesso.\n`);
}

async function handleProjectInstances(session, flags) {
  const projectId = requireProjectId(flags, 'project instances');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const instances = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/instances`, { orgId }));

  if (flags.json) return printJson(instances);
  printTable(asArray(instances), [
    { label: 'Instancia', value: (instance) => instance.instance || instance.name || '-' },
  ]);
}

async function handleProjectInstancesSet(session, flags) {
  const projectId = requireProjectId(flags, 'project instances set');
  if (!projectId) return
  if (flags.count === undefined) {
    printCommandHelpAndFail('project instances set')
    return
  }
  const instances = Number(flags.count);
  if (!Number.isInteger(instances) || instances <= 0) {
    throw new CliError('Informe --count <n> com um inteiro positivo.');
  }

  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'PATCH', `/project/${projectId}/instances`, {
    orgId,
    body: { instances },
  });

  if (flags.json) return printJson(payload);
  process.stdout.write(`Quantidade de instancias atualizada para ${instances}.\n`);
}

function parseAutoscalingPositiveInteger(value, flagName) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new CliError(`Informe ${flagName} <n> com um inteiro positivo.`);
  }
  return parsed;
}

function parseAutoscalingTargetPercent(value, flagName) {
  const parsed = parseAutoscalingPositiveInteger(value, flagName);
  if (parsed > 100) {
    throw new CliError(`Informe ${flagName} entre 1 e 100.`);
  }
  return parsed;
}

function autoscalingFromProject(project) {
  return project?.additional_info?.autoscaling || project?.autoscaling || { enabled: false };
}

function printAutoscaling(autoscaling) {
  printTable([
    {
      status: autoscaling.enabled ? 'ativo' : 'inativo',
      min: autoscaling.min_instances || '-',
      max: autoscaling.max_instances || '-',
      cpu: autoscaling.target_cpu_utilization_percent ? `${autoscaling.target_cpu_utilization_percent}%` : '-',
      memory: autoscaling.target_memory_utilization_percent ? `${autoscaling.target_memory_utilization_percent}%` : '-',
    },
  ], [
    { label: 'Status', value: (item) => item.status },
    { label: 'Minimo', value: (item) => item.min },
    { label: 'Maximo', value: (item) => item.max },
    { label: 'CPU alvo', value: (item) => item.cpu },
    { label: 'Memoria alvo', value: (item) => item.memory },
  ]);
}

async function handleProjectAutoscaling(session, flags) {
  const projectId = requireProjectId(flags, 'project autoscaling');
  if (!projectId) return
  const orgId = await resolveOrgId(session, flags);
  const project = await getProject(session, flags, projectId, orgId);
  const autoscaling = autoscalingFromProject(project);

  if (flags.json) return printJson(autoscaling);
  printAutoscaling(autoscaling);
}

async function handleProjectAutoscalingSet(session, flags) {
  const projectId = requireProjectId(flags, 'project autoscaling set');
  if (!projectId) return
  if (flags.min === undefined || flags.max === undefined) {
    printCommandHelpAndFail('project autoscaling set')
    return
  }

  const minInstances = parseAutoscalingPositiveInteger(flags.min, '--min');
  const maxInstances = parseAutoscalingPositiveInteger(flags.max, '--max');
  if (maxInstances < minInstances) {
    throw new CliError('Informe --max maior ou igual a --min.');
  }

  const body = {
    enabled: true,
    min_instances: minInstances,
    max_instances: maxInstances,
  };

  if (flags.cpu !== undefined) {
    body.target_cpu_utilization_percent = parseAutoscalingTargetPercent(flags.cpu, '--cpu');
  }
  if (flags.memory !== undefined) {
    body.target_memory_utilization_percent = parseAutoscalingTargetPercent(flags.memory, '--memory');
  }

  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'PATCH', `/project/${projectId}/autoscaling`, {
    orgId,
    body,
  });

  if (flags.json) return printJson(payload);
  process.stdout.write(`Auto-scaling atualizado: ${minInstances}-${maxInstances} instancias.\n`);
}

async function handleProjectAutoscalingDisable(session, flags) {
  const projectId = requireProjectId(flags, 'project autoscaling disable');
  if (!projectId) return

  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'PATCH', `/project/${projectId}/autoscaling`, {
    orgId,
    body: { enabled: false },
  });

  if (flags.json) return printJson(payload);
  process.stdout.write('Auto-scaling desativado.\n');
}

function printAutoscalingEvents(data) {
  const directions = { scale_up: 'aumento', scale_down: 'reducao' };
  const reasons = { increased_capacity: 'capacidade aumentada', reduced_capacity: 'capacidade reduzida' };
  const events = asArray(data?.events);
  printTable(events, [
    { label: 'Quando', value: (event) => event.occurred_at || '-' },
    { label: 'Direcao', value: (event) => directions[event.direction] || event.direction || '-' },
    {
      label: 'Instancias',
      value: (event) => `${event.previous_instances ?? '-'} -> ${event.new_instances ?? '-'}`,
    },
    {
      label: 'Limites',
      value: (event) => {
        const cpu = typeof event.current_cpu_utilization_percent === 'number' || typeof event.target_cpu_utilization_percent === 'number'
          ? `CPU ${event.current_cpu_utilization_percent ?? '-'}%/${event.target_cpu_utilization_percent ?? '-'}%`
          : null;
        const memory = typeof event.current_memory_utilization_percent === 'number' || typeof event.target_memory_utilization_percent === 'number'
          ? `MEM ${event.current_memory_utilization_percent ?? '-'}%/${event.target_memory_utilization_percent ?? '-'}%`
          : null;
        return [cpu, memory].filter(Boolean).join(' ');
      },
    },
    { label: 'Motivo', value: (event) => reasons[event.reason] || event.reason || event.trigger_metric || '-' },
  ]);

  printPagination(data?.pagination, 'evento');
}

function isIsoDate(value) {
  const text = String(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
  if (!match || Number.isNaN(Date.parse(text))) return false;

  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match;
  const calendarDate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return calendarDate.getUTCFullYear() === Number(year)
    && calendarDate.getUTCMonth() === Number(month) - 1
    && calendarDate.getUTCDate() === Number(day)
    && Number(hour) <= 23
    && Number(minute) <= 59
    && Number(second) <= 59;
}

function validateProjectListFlags(flags, { maxLimit }) {
  for (const key of ['from', 'to']) {
    if (flags[key] !== undefined && !isIsoDate(flags[key])) {
      throw new CliError(`Informe --${key} <iso> com uma data ISO valida.`);
    }
  }
  if (flags.from !== undefined && flags.to !== undefined && Date.parse(String(flags.from)) > Date.parse(String(flags.to))) {
    throw new CliError('Informe --from anterior ou igual a --to.');
  }
  for (const key of ['page', 'limit']) {
    if (flags[key] === undefined) continue;
    const value = Number(flags[key]);
    if (!Number.isInteger(value) || value <= 0) {
      throw new CliError(`Informe --${key} <n> com um inteiro positivo.`);
    }
    if (key === 'limit' && value > maxLimit) {
      throw new CliError(`Informe --limit entre 1 e ${maxLimit}.`);
    }
  }
}

function printPagination(pagination, singular = 'item') {
  if (!pagination) return;
  const { page, total_pages: totalPages, total } = pagination;
  process.stdout.write(`Pagina ${page} de ${totalPages || 1} - ${total} ${singular}(s)\n`);
}

function formatMoney(value, currency = 'brl') {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '-';
  try {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: String(currency || 'brl').toUpperCase(),
    }).format(amount);
  } catch {
    return `${String(currency || 'brl').toUpperCase()} ${amount.toFixed(2)}`;
  }
}

function printBillingUsage(data) {
  const hours = asArray(data?.hours);
  printTable(hours, [
    { label: 'Inicio', value: (item) => item.hour_start || '-' },
    { label: 'Fim', value: (item) => item.hour_end || '-' },
    { label: 'Instancia-horas', value: (item) => item.compute_instance_hours ?? '-' },
    { label: 'Armazenamento', value: (item) => item.storage_gb_hours === undefined ? '-' : `${item.storage_gb_hours} GB-h` },
    { label: 'Computacao', value: (item) => formatMoney(item.compute_amount, item.currency) },
    { label: 'Storage', value: (item) => formatMoney(item.storage_amount, item.currency) },
    { label: 'Total', value: (item) => formatMoney(item.total_amount, item.currency) },
    { label: 'Status', value: (item) => item.status || '-' },
  ]);

  if (data?.summary) {
    const summary = data.summary;
    process.stdout.write(`Resumo: computacao ${formatMoney(summary.compute_amount, summary.currency)}, armazenamento ${formatMoney(summary.storage_amount, summary.currency)}, total ${formatMoney(summary.total_amount, summary.currency)}\n`);
  }
  printPagination(data?.pagination, 'hora');
}


async function handleProjectAutoscalingEvents(session, flags) {
  const projectId = requireProjectId(flags, 'project autoscaling events');
  if (!projectId) return

  if (flags.direction !== undefined && !['scale_up', 'scale_down'].includes(String(flags.direction))) {
    throw new CliError('direction invalido. Use scale_up ou scale_down.');
  }

  validateProjectListFlags(flags, { maxLimit: 100 });

  const orgId = await resolveOrgId(session, flags);
  const query = buildQuery(flags, ['direction', 'from', 'to', 'page', 'limit']);
  const data = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/autoscaling/events${query}`, { orgId }));

  if (flags.json) return printJson(data);
  printAutoscalingEvents(data);
}

function publicHealthcheckValue(value) {
  if (value === undefined || value === null || value === '') return '-';
  if (typeof value === 'object') return '-';
  return String(value);
}

function healthcheckForOutput(data) {
  if (data?.healthcheck && typeof data.healthcheck === 'object' && !Array.isArray(data.healthcheck)) {
    return data.healthcheck;
  }
  return data || {};
}

function printHealthcheck(data) {
  const healthcheck = healthcheckForOutput(data);
  const rows = [
    { field: 'Status', value: healthcheck.enabled === true ? 'ativo' : healthcheck.enabled === false ? 'inativo' : 'indisponivel' },
    { field: 'Rota', value: publicHealthcheckValue(healthcheck.path) },
    { field: 'Verificacao', value: publicHealthcheckValue(healthcheck.status || healthcheck.state || (healthcheck.enabled ? 'configurada' : 'desativada')) },
  ];
  if (healthcheck.last_check_at !== undefined) rows.push({ field: 'Ultima verificacao', value: publicHealthcheckValue(healthcheck.last_check_at) });
  if (healthcheck.last_failure_at !== undefined) rows.push({ field: 'Ultima falha', value: publicHealthcheckValue(healthcheck.last_failure_at) });
  printTable(rows, [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value },
  ]);
}

function validateHealthcheckPath(value) {
  const path = String(value || '').trim();
  if (!path.startsWith('/')
    || path.startsWith('//')
    || path.includes('?')
    || path.includes('#')
    || path.includes('\\')
    || /\s/.test(path)) {
    throw new CliError('Informe --path como uma rota absoluta, iniciada por /, sem host, query string ou fragmento.');
  }
  return path;
}

function healthcheckFailuresOf(data) {
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.failures) ? data.failures : [];
}

function printHealthcheckFailures(data) {
  const failures = healthcheckFailuresOf(data);
  printTable(failures, [
    { label: 'Quando', value: (failure) => publicHealthcheckValue(failure.occurred_at || failure.observed_at) },
    { label: 'Status', value: (failure) => publicHealthcheckValue(failure.status_code) },
  ]);

  const pagination = data?.pagination;
  if (pagination && pagination.total_pages === undefined && pagination.pages !== undefined) {
    printPagination({ ...pagination, total_pages: pagination.pages }, 'falha');
    return;
  }
  printPagination(pagination, 'falha');
}

async function handleProjectHealthcheckGet(session, flags) {
  const projectId = requireProjectId(flags, 'project healthcheck get');
  if (!projectId) return;
  const orgId = await resolveOrgId(session, flags);
  const data = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/healthcheck`, { orgId }));
  if (flags.json) return printJson(data);
  printHealthcheck(data);
}

async function handleProjectHealthcheckSet(session, flags) {
  const projectId = requireProjectId(flags, 'project healthcheck set');
  if (!projectId) return;
  if (flags.path === undefined || flags.path === true || flags.path === '') {
    printCommandHelpAndFail('project healthcheck set');
    return;
  }
  const path = validateHealthcheckPath(flags.path);
  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'PATCH', `/project/${projectId}/healthcheck`, {
    orgId,
    body: { healthcheck: { enabled: true, path } },
  });
  const data = unwrapData(payload);
  if (flags.json) return printJson(data);
  process.stdout.write(`Verificacao de saude ativada.\nRota: ${path}\n`);
}

async function handleProjectHealthcheckDisable(session, flags) {
  const projectId = requireProjectId(flags, 'project healthcheck disable');
  if (!projectId) return;
  const orgId = await resolveOrgId(session, flags);
  const payload = await request(session, flags, 'PATCH', `/project/${projectId}/healthcheck`, {
    orgId,
    body: { healthcheck: { enabled: false } },
  });
  const data = unwrapData(payload);
  if (flags.json) return printJson(data);
  process.stdout.write('Verificacao de saude desativada.\n');
}

async function handleProjectHealthcheckFailures(session, flags) {
  const projectId = requireProjectId(flags, 'project healthcheck failures');
  if (!projectId) return;
  validateProjectListFlags(flags, { maxLimit: 100 });
  const orgId = await resolveOrgId(session, flags);
  const query = buildQuery(flags, ['page', 'limit']);
  const data = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/healthcheck/failures${query}`, { orgId }));
  if (flags.json) return printJson(data);
  printHealthcheckFailures(data);
}

async function handleProjectBillingUsage(session, flags) {
  const projectId = requireProjectId(flags, 'project billing usage');
  if (!projectId) return;
  validateProjectListFlags(flags, { maxLimit: 50 });
  const orgId = await resolveOrgId(session, flags);
  const query = buildQuery(flags, ['from', 'to', 'page', 'limit']);
  const data = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/billing/hourly-usage${query}`, { orgId }));

  if (flags.json) return printJson(data);
  printBillingUsage(data);
}

const DATABASE_ENGINE_LABELS = { postgresql: 'PostgreSQL', mariadb: 'MariaDB', clickhouse: 'ClickHouse' };

async function resolveDatabaseProject(session, flags, commandKey) {
  const projectId = requireProjectId(flags, commandKey);
  if (!projectId) return null;
  const orgId = await resolveOrgId(session, flags);
  const project = await getProject(session, flags, projectId, orgId);
  const type = project?.type_project || project?.config?.type_project;
  if (type === 'valkey') return { projectId, orgId, managed: true };
  if (Object.hasOwn(DATABASE_ENGINE_LABELS, type)) return { projectId, orgId, managed: false, type };
  throw new CliError(`O projeto ${projectId} nao e um banco gerenciado. Os comandos "zenifra database" atendem PostgreSQL, MariaDB, ClickHouse, Key Value, Cache e Queue.`);
}

function printManagedServiceStatus(data) {
  printTable([data], [
    { label: 'Status', value: (service) => service.status || '-' },
    { label: 'Perfil', value: (service) => MANAGED_PROFILE_LABELS[service.profile] || service.profile || '-' },
    { label: 'Versao', value: (service) => service.version || '-' },
    { label: 'Persistente', value: (service) => service.persistence === true ? 'sim' : 'nao' },
    { label: 'Instancias', value: (service) => service.instances ?? '-' },
  ]);
}

function printDatabaseStatus(data, type) {
  const engine = data?.postgres || data?.mariadb || data?.clickhouse || {};
  const instances = engine.instances === undefined ? '-' : `${engine.readyInstances ?? '-'} de ${engine.instances} prontas`;
  printFieldTable([
    { field: 'Tipo', value: DATABASE_ENGINE_LABELS[type] },
    { field: 'Nome', value: data?.name },
    { field: 'Status', value: data?.status },
    { field: 'Plano', value: data?.plan },
    { field: 'Acesso', value: data?.exposure === 'private' ? 'privado' : 'publico' },
    { field: 'Instancias', value: instances },
    { field: 'Armazenamento', value: engine.storage_gb === undefined ? '-' : `${engine.storage_gb} GB` },
    { field: 'vCPU', value: engine.vcpu },
    { field: 'Memoria', value: engine.memory_mb === undefined ? '-' : `${engine.memory_mb} MB` },
  ]);
}

function printManagedServiceConnection(data) {
  printTable([data], [
    { label: 'Host', value: (service) => service.host || '-' },
    { label: 'Porta', value: (service) => service.port ?? '-' },
    { label: 'Usuario', value: (service) => service.username || '-' },
    { label: 'TLS', value: (service) => service.tls === true ? 'sim' : 'nao' },
    { label: 'Conexao', value: (service) => service.connection_string || '-' },
  ]);
}

function printDatabaseConnection(data) {
  printFieldTable([
    { field: 'Host', value: data?.host },
    { field: 'Porta', value: data?.port },
    ...(data?.httpsPort ? [{ field: 'Porta HTTPS', value: data.httpsPort }] : []),
    { field: 'Banco', value: data?.database },
    { field: 'Usuario', value: data?.username },
    { field: 'Conexao', value: data?.connectionString },
    ...(data?.connectionStringRO ? [{ field: 'Conexao de leitura', value: data.connectionStringRO }] : []),
    { field: 'Acesso', value: data?.exposure === 'private' ? 'privado' : 'publico' },
  ]);
}

function printManagedServiceRotation(data, { accepted = false } = {}) {
  const rows = [
    { field: accepted ? 'Operacao aceita' : 'Operacao', value: data.operation_id || '-' },
    { field: 'Estado', value: data.state || '-' },
  ];
  if (data.connection_string) {
    rows.push({ field: 'String de conexao', value: data.connection_string });
    process.stdout.write('Salve a nova string de conexao em um local seguro; ela pode nao ser exibida novamente.\n');
  }
  printFieldTable(rows);
}

async function waitForManagedServiceRotation(session, flags, projectId, operationId, orgId) {
  const intervalMs = parseSecondsOption(flags.interval, '--interval', { defaultValue: 2, min: 0.1 }) * 1000;
  const timeoutMs = parseSecondsOption(flags.timeout, '--timeout', { defaultValue: 900, min: 1 }) * 1000;
  const startedAt = Date.now();
  let lastState = 'accepted';

  while (true) {
    const data = unwrapData(await request(
      session,
      flags,
      'GET',
      `/managed-services/${projectId}/credential-rotations/${operationId}`,
      { orgId },
    ));
    lastState = data?.state || lastState;
    if (lastState === 'completed') return data;
    if (['failed', 'cancelled', 'canceled'].includes(lastState)) {
      throw new CliError(`A renovacao de credencial terminou com estado ${lastState}. Operacao: ${operationId}.`);
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw new CliError(`Timeout aguardando a renovacao ${operationId}. Ultimo estado: ${lastState}.`);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs));
  }
}

async function handleDatabaseStatus(session, flags) {
  const target = await resolveDatabaseProject(session, flags, 'database status');
  if (!target) return;
  const path = target.managed ? `/managed-services/${target.projectId}/status` : `/project/${target.projectId}/database/status`;
  const data = unwrapData(await request(session, flags, 'GET', path, { orgId: target.orgId }));
  if (flags.json) return printJson(data);
  if (target.managed) return printManagedServiceStatus(data);
  printDatabaseStatus(data, target.type);
}

async function handleDatabaseConnection(session, flags) {
  const target = await resolveDatabaseProject(session, flags, 'database connection');
  if (!target) return;
  const path = target.managed ? `/managed-services/${target.projectId}/connection` : `/project/${target.projectId}/database/connection`;
  const data = unwrapData(await request(session, flags, 'GET', path, { orgId: target.orgId }));
  if (flags.json) return printJson(data);
  if (target.managed) return printManagedServiceConnection(data);
  printDatabaseConnection(data);
}

async function saveConnectionFile(flags, data) {
  await writeConnectionFile(String(flags.connectionFile), data.connection_string);
  if (flags.json) return printJson({
    operation_id: data.operation_id,
    state: data.state,
    connection_saved: true,
    connection_file: String(flags.connectionFile),
  });
  process.stdout.write(`Credencial concluida e salva em ${flags.connectionFile}.\n`);
}

async function handleDatabaseCredentialStatus(session, flags) {
  const target = await resolveDatabaseProject(session, flags, 'database credentials status');
  if (!target) return;
  if (!flags.operation || flags.operation === true) {
    printCommandHelpAndFail('database credentials status');
    return;
  }
  if (!target.managed) return handleDatabasePasswordStatus(session, flags, target);
  const data = unwrapData(await request(
    session,
    flags,
    'GET',
    `/managed-services/${target.projectId}/credential-rotations/${flags.operation}`,
    { orgId: target.orgId },
  ));
  if (flags.connectionFile) return saveConnectionFile(flags, data);
  if (flags.json) return printJson(data);
  printManagedServiceRotation(data);
}

async function rotateManagedServiceCredential(session, flags, { projectId, orgId }, idempotencyKey) {
  const acceptedPayload = await request(session, flags, 'PATCH', `/managed-services/${projectId}/credentials`, {
    orgId,
    body: {},
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  const accepted = unwrapData(acceptedPayload);
  if (!accepted?.operation_id) throw new CliError('A API nao retornou o identificador da renovacao de credencial.');

  if (flags.wait) {
    const completed = await waitForManagedServiceRotation(session, flags, projectId, accepted.operation_id, orgId);
    if (flags.connectionFile) return saveConnectionFile(flags, completed);
    if (flags.json) return printJson(completed);
    printManagedServiceRotation(completed);
    return;
  }

  if (flags.json) return printJson(acceptedPayload);
  printManagedServiceRotation(accepted, { accepted: true });
}

function connectionWithPassword(connectionString, password) {
  const match = /^([^:]+:\/\/[^:]+:)\*+(@.+)$/.exec(String(connectionString || ''));
  return match ? `${match[1]}${encodeURIComponent(password)}${match[2]}` : null;
}

function printLinkedApplications(linkedApplications) {
  const linked = asArray(linkedApplications);
  if (linked.length === 0) return;
  process.stdout.write('Atualize a nova senha nas aplicacoes conectadas:\n');
  printTable(linked, [
    { label: 'Projeto', value: (app) => app.project_id || '-' },
    { label: 'Variaveis', value: (app) => asArray(app.variable_names).join(', ') || '-' },
  ]);
}

function printDatabasePassword(data) {
  process.stdout.write(`${tone('Credencial renovada. Guarde a nova senha agora: ela nao sera exibida novamente.', 'yellow')}\n`);
  process.stdout.write(`Senha: ${tone(data.password, 'bold')}\n`);
  printLinkedApplications(data.linked_applications);
}

const DATABASE_PASSWORD_FAILURE_MESSAGES = {
  DATABASE_CREDENTIAL_ROTATION_FAILED: 'A senha nao foi trocada e a anterior continua valendo. Tente novamente em instantes.',
  DATABASE_CREDENTIAL_ROTATION_INTERRUPTED: 'A troca de senha foi interrompida e a senha anterior esta sendo restaurada. Aguarde alguns minutos e gere uma nova.',
};

async function readDatabasePasswordRotation(session, flags, { projectId, orgId }, operationId) {
  const data = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/database/password/${encodeURIComponent(operationId)}`, { orgId }));
  if (data?.state === 'failed') {
    const error = new CliError(Object.hasOwn(DATABASE_PASSWORD_FAILURE_MESSAGES, String(data.code))
      ? DATABASE_PASSWORD_FAILURE_MESSAGES[data.code]
      : 'A troca de senha falhou. Tente novamente em instantes.');
    error.rotationFailed = true;
    throw error;
  }
  return data;
}

// Falha de rede, limite de consultas e erro temporario nao encerram a espera: a troca continua na Zenifra.
function isTemporaryRequestError(error) {
  if (!(error instanceof CliError) || error.rotationFailed) return false;
  return error.httpStatus === undefined || error.httpStatus === 429 || error.httpStatus >= 500;
}

async function waitForDatabasePassword(session, flags, target, operationId, { intervalMs, timeoutMs }) {
  const command = `zenifra database credentials status --project ${target.projectId} --operation ${operationId}`;
  const startedAt = Date.now();
  process.stderr.write(`A troca de senha continua em andamento. Se este comando for interrompido, receba a senha com:\n  ${command}\n`);

  while (true) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs));
    try {
      const data = await readDatabasePasswordRotation(session, flags, target, operationId);
      if (data?.state === 'completed') return data;
    } catch (error) {
      if (!isTemporaryRequestError(error)) throw error;
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw new CliError(`A troca de senha ainda nao terminou. Receba a senha com: ${command}`);
    }
  }
}

async function deliverDatabasePassword(session, flags, { projectId, orgId }, data) {
  if (!data?.password) {
    throw new CliError(data?.password_delivered
      ? 'A senha foi trocada, mas ja foi entregue em outra consulta e nao pode ser exibida de novo. Se voce nao a guardou, gere outra com "zenifra database credentials rotate".'
      : 'A API nao retornou a nova senha. A senha do banco pode ter mudado: confira a conexao antes de gerar outra.');
  }
  if (!flags.connectionFile) {
    if (flags.json) return printJson(data);
    return printDatabasePassword(data);
  }
  const connection = unwrapData(await request(session, flags, 'GET', `/project/${projectId}/database/connection`, { orgId }).catch(() => null));
  const connectionString = connectionWithPassword(connection?.connectionString, data.password);
  if (!connectionString) {
    printDatabasePassword(data);
    throw new CliError(`Nao foi possivel montar a conexao para ${flags.connectionFile}. Guarde a senha exibida acima.`);
  }
  try {
    await writeConnectionFile(String(flags.connectionFile), connectionString);
  } catch (error) {
    // A senha so e entregue uma vez: sem o arquivo, ela precisa aparecer aqui.
    printDatabasePassword(data);
    throw error;
  }
  if (flags.json) return printJson({ project_id: projectId, connection_saved: true, connection_file: String(flags.connectionFile), linked_applications: data.linked_applications ?? [] });
  process.stdout.write(`Credencial renovada e conexao salva em ${flags.connectionFile}.\n`);
  printLinkedApplications(data.linked_applications);
}

async function rotateDatabasePassword(session, flags, target) {
  // Opcoes invalidas sao recusadas antes de a troca comecar.
  const wait = {
    intervalMs: parseSecondsOption(flags.interval, '--interval', { defaultValue: 2, min: 0.1 }) * 1000,
    timeoutMs: parseSecondsOption(flags.timeout, '--timeout', { defaultValue: 900, min: 1 }) * 1000,
  };
  const accepted = unwrapData(await request(session, flags, 'PATCH', `/project/${target.projectId}/database/password`, { orgId: target.orgId, body: {} }));
  const data = !accepted?.password && accepted?.operation_id
    ? await waitForDatabasePassword(session, flags, target, accepted.operation_id, wait)
    : accepted;
  return deliverDatabasePassword(session, flags, target, data);
}

async function handleDatabasePasswordStatus(session, flags, target) {
  const data = await readDatabasePasswordRotation(session, flags, target, String(flags.operation));
  if (data?.state === 'completed') return deliverDatabasePassword(session, flags, target, data);
  if (flags.json) return printJson(data);
  process.stdout.write('A troca de senha ainda esta em andamento. Consulte de novo em alguns segundos.\n');
}

async function handleDatabaseCredentialRotate(session, flags) {
  if (!requireProjectId(flags, 'database credentials rotate')) return;
  const idempotencyKey = validateIdempotencyKey(flags.idempotencyKey === undefined ? randomUUID() : flags.idempotencyKey);
  const target = await resolveDatabaseProject(session, flags, 'database credentials rotate');
  if (target.managed) return rotateManagedServiceCredential(session, flags, target, idempotencyKey);
  return rotateDatabasePassword(session, flags, target);
}

const STORAGE_MAX_FILE_BYTES = 20 * 1024 ** 3;
const STORAGE_ACCESS_LEVELS = ['read', 'read_write', 'full'];
const STORAGE_CONTENT_TYPES = {
  '.txt': 'text/plain',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
};

function requireStorageFlag(flags, name, commandKey) {
  if (flags[name] === undefined || flags[name] === true || flags[name] === '') {
    printCommandHelpAndFail(commandKey);
    return null;
  }
  return String(flags[name]);
}

function requireStorageConfirmation(flags, action) {
  if (flags.yes !== true) throw new CliError(`${action} exige --yes. Nenhuma solicitacao foi enviada.`);
}

function storageListFlag(value) {
  return String(value).split(',').map((item) => item.trim()).filter(Boolean);
}

async function getStorageState(session, flags, orgId) {
  return unwrapData(await request(session, flags, 'GET', '/object-storage', { orgId }));
}

async function requireStorageService(session, flags) {
  const orgId = await resolveOrgId(session, flags);
  const state = await getStorageState(session, flags, orgId);
  if (state?.service?.id) return { orgId, service: state.service };
  if (state?.available) throw new CliError('A organizacao ainda nao criou o Armazem. Crie com "zenifra storage create".');
  throw new CliError(PUBLIC_ERROR_CODE_MESSAGES.OBJECT_STORAGE_NOT_AVAILABLE);
}

function storageBucketPath(service, bucket, suffix = '') {
  return `/object-storage/${encodeURIComponent(service.id)}/buckets/${encodeURIComponent(bucket)}${suffix}`;
}

function printFieldTable(rows) {
  printTable(rows, [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value ?? '-' },
  ]);
}

function printStorageService(service) {
  printFieldTable([
    { field: 'ID', value: service.id },
    { field: 'Nome', value: service.name },
    { field: 'Status', value: service.status },
    { field: 'Regiao', value: service.region },
    { field: 'Endpoint', value: service.endpoint },
    { field: 'Criado em', value: service.created_at },
  ]);
}

async function handleStorageStatus(session, flags) {
  const orgId = await resolveOrgId(session, flags);
  const state = await getStorageState(session, flags, orgId);
  if (flags.json) return printJson(state);
  if (state?.service) return printStorageService(state.service);
  if (state?.available) {
    process.stdout.write('O Armazem esta disponivel para a organizacao, mas ainda nao foi criado. Crie com "zenifra storage create".\n');
    return;
  }
  process.stdout.write(`${PUBLIC_ERROR_CODE_MESSAGES.OBJECT_STORAGE_NOT_AVAILABLE}\n`);
}

async function handleStorageCreate(session, flags) {
  const name = flags.name === undefined || flags.name === true ? 'Armazem' : String(flags.name).trim();
  if (!name || name.length > 60) throw new CliError('--name deve ter entre 1 e 60 caracteres.');
  const orgId = await resolveOrgId(session, flags);
  const service = unwrapData(await request(session, flags, 'POST', '/object-storage', { orgId, body: { name } }));
  if (flags.json) return printJson(service);
  process.stdout.write(`Armazem pronto: ${service.id}\nEndpoint: ${service.endpoint} (regiao ${service.region})\n`);
}

async function handleStorageBuckets(session, flags) {
  const { orgId, service } = await requireStorageService(session, flags);
  const buckets = asArray(unwrapData(await request(session, flags, 'GET', `/object-storage/${encodeURIComponent(service.id)}/buckets`, { orgId })));
  if (flags.json) return printJson(buckets);
  printTable(buckets, [
    { label: 'Bucket', value: (bucket) => bucket.name },
    { label: 'Tamanho', value: (bucket) => formatBytes(bucket.size_bytes) },
    { label: 'Arquivos', value: (bucket) => bucket.objects ?? '-' },
    { label: 'Criado em', value: (bucket) => bucket.created_at || '-' },
    { label: 'Atualizado em', value: (bucket) => bucket.last_updated_at || '-' },
  ]);
}

async function handleStorageBucketCreate(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage buckets create');
  if (!bucket) return;
  const { orgId, service } = await requireStorageService(session, flags);
  const data = unwrapData(await request(session, flags, 'POST', `/object-storage/${encodeURIComponent(service.id)}/buckets`, { orgId, body: { name: bucket } }));
  if (flags.json) return printJson(data);
  process.stdout.write(`Bucket criado: ${data?.name || bucket}\n`);
}

async function handleStorageBucketDelete(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage buckets delete');
  if (!bucket) return;
  requireStorageConfirmation(flags, 'A remocao do bucket');
  const { orgId, service } = await requireStorageService(session, flags);
  await request(session, flags, 'DELETE', storageBucketPath(service, bucket), { orgId });
  if (flags.json) return printJson({ name: bucket, status: 'deleted' });
  process.stdout.write(`Bucket removido: ${bucket}\n`);
}

async function handleStorageFiles(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage files');
  if (!bucket) return;
  if (flags.limit !== undefined) parseIntegerOption(flags.limit, '--limit', { min: 1, max: 1000 });
  const { orgId, service } = await requireStorageService(session, flags);
  const query = buildQuery(flags, ['prefix', 'continuationToken', 'limit']);
  const data = unwrapData(await request(session, flags, 'GET', storageBucketPath(service, bucket, `/objects${query}`), { orgId }));
  if (flags.json) return printJson(data);
  const rows = [
    ...asArray(data?.folders).map((folder) => ({ type: 'pasta', name: `${folder.name}/`, size: '-', visibility: '-', date: '-' })),
    ...asArray(data?.objects).map((object) => ({ type: 'arquivo', name: object.name || object.key, size: formatBytes(object.size_bytes), visibility: object.public ? 'publico' : 'privado', date: object.uploaded_at || '-' })),
  ];
  printTable(rows, [
    { label: 'Tipo', value: (row) => row.type },
    { label: 'Nome', value: (row) => row.name },
    { label: 'Tamanho', value: (row) => row.size },
    { label: 'Visibilidade', value: (row) => row.visibility },
    { label: 'Enviado em', value: (row) => row.date },
  ]);
  if (data?.next_continuation_token) {
    const prefix = data.prefix ? ` --prefix ${JSON.stringify(data.prefix)}` : '';
    process.stdout.write(`Ha mais itens. Proxima pagina: zenifra storage files --bucket ${bucket}${prefix} --continuation-token ${data.next_continuation_token}\n`);
  }
}

function assertSignedUrlAllowed(session, flags, url) {
  const target = new URL(url);
  if (target.protocol === 'https:') return target;
  if (target.protocol === 'http:' && new URL(apiBaseUrl(session, flags)).protocol === 'http:') return target;
  throw new CliError('A API devolveu um link de transferencia invalido.');
}

function sendSignedRequest(session, flags, signed, { body, headers = {} } = {}) {
  const target = assertSignedUrlAllowed(session, flags, signed.url);
  const client = target.protocol === 'https:' ? https : http;
  const timeoutMs = httpTimeoutMs();
  return new Promise((resolvePromise, reject) => {
    const req = client.request(target, {
      method: signed.method,
      headers: { ...(signed.headers || {}), ...headers },
    }, resolvePromise);
    req.setTimeout(timeoutMs, () => req.destroy(new CliError(`O Armazem nao respondeu em ate ${timeoutMs} ms.`)));
    req.on('error', (error) => reject(error instanceof CliError ? error : new CliError(`Nao foi possivel conectar ao Armazem: ${error?.message || 'erro de rede'}.`)));
    if (body) pipeline(body, req).catch(reject);
    else req.end();
  });
}

async function assertTransferSucceeded(response, action) {
  if (response.statusCode >= 200 && response.statusCode < 300) return;
  response.resume();
  const hint = response.statusCode === 403 ? ' O link pode ter expirado ou o arquivo mudou durante a transferencia; tente novamente.' : '';
  throw new CliError(`O Armazem recusou ${action} (HTTP ${response.statusCode}).${hint}`);
}

function storageUploadKey(flags, filePath) {
  const fileName = basename(filePath);
  if (flags.key === undefined || flags.key === true || flags.key === '') return fileName;
  const key = String(flags.key);
  return key.endsWith('/') ? `${key}${fileName}` : key;
}

function storageContentType(flags, key) {
  if (flags.contentType !== undefined && flags.contentType !== true) return String(flags.contentType);
  const extension = key.slice(key.lastIndexOf('.')).toLowerCase();
  return key.includes('.') && Object.hasOwn(STORAGE_CONTENT_TYPES, extension) ? STORAGE_CONTENT_TYPES[extension] : 'application/octet-stream';
}

async function handleStorageFileUpload(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage files upload');
  if (!bucket) return;
  const filePath = requireStorageFlag(flags, 'file', 'storage files upload');
  if (!filePath) return;
  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    throw new CliError(`Arquivo nao encontrado: ${filePath}.`);
  }
  if (!fileStat.isFile()) throw new CliError(`${filePath} nao e um arquivo.`);
  if (fileStat.size > STORAGE_MAX_FILE_BYTES) throw new CliError(PUBLIC_ERROR_CODE_MESSAGES.OBJECT_TOO_LARGE);
  const key = storageUploadKey(flags, filePath);
  const contentType = storageContentType(flags, key);
  const { orgId, service } = await requireStorageService(session, flags);
  const signed = unwrapData(await request(session, flags, 'POST', storageBucketPath(service, bucket, '/write-url'), {
    orgId,
    body: { operation: 'upload', key, size: fileStat.size, content_type: contentType },
  }));
  const response = await sendSignedRequest(session, flags, signed, {
    body: createReadStream(filePath),
    headers: { 'content-length': String(fileStat.size) },
  });
  await assertTransferSucceeded(response, 'o envio');
  response.resume();
  const result = { bucket, key, size_bytes: fileStat.size, content_type: contentType };
  // Every upload starts private; --public asks for the public address only after the file arrived.
  const visible = flags.public === true ? await makeUploadPublic(session, flags, { orgId, service, bucket, key }) : null;
  if (visible) Object.assign(result, { visibility: visible.visibility, public_url: visible.public_url });
  if (flags.json) return printJson(result);
  process.stdout.write(`Arquivo enviado: ${bucket}/${key} (${formatBytes(fileStat.size)})\n`);
  if (visible?.public_url) process.stdout.write(`Endereco publico: ${visible.public_url}\n`);
}

function setStorageFileVisibility(session, flags, { orgId, service, bucket, key }, visibility) {
  return request(session, flags, 'PUT', storageBucketPath(service, bucket, '/object-visibility'), { orgId, body: { key, visibility } }).then(unwrapData);
}

async function makeUploadPublic(session, flags, target) {
  try {
    return await setStorageFileVisibility(session, flags, target, 'public');
  } catch (error) {
    const reason = error instanceof CliError ? ` ${error.message}` : '';
    throw new CliError(`${target.bucket}/${target.key} foi enviado, mas continua privado.${reason} Tente: zenifra storage files public --bucket ${target.bucket} --key ${target.key} --yes`);
  }
}

async function handleStorageFileVisibility(session, flags, visibility) {
  const commandKey = `storage files ${visibility}`;
  const bucket = requireStorageFlag(flags, 'bucket', commandKey);
  if (!bucket) return;
  const key = requireStorageFlag(flags, 'key', commandKey);
  if (!key) return;
  if (visibility === 'public') requireStorageConfirmation(flags, 'Tornar o arquivo publico');
  const { orgId, service } = await requireStorageService(session, flags);
  const info = await setStorageFileVisibility(session, flags, { orgId, service, bucket, key }, visibility);
  if (flags.json) return printJson(info);
  process.stdout.write(info.public_url ? `Arquivo publico: ${info.public_url}\n` : `Arquivo privado: ${bucket}/${key}\n`);
}

async function handleStorageFileDownload(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage files download');
  if (!bucket) return;
  const key = requireStorageFlag(flags, 'key', 'storage files download');
  if (!key) return;
  const output = flags.output === undefined || flags.output === true ? basename(key) : String(flags.output);
  if (!output) throw new CliError('Informe o destino com --output <path>.');
  if (existsSync(output) && flags.yes !== true) {
    throw new CliError(`${output} ja existe. Use --yes para substituir ou --output para outro destino.`);
  }
  const { orgId, service } = await requireStorageService(session, flags);
  const signed = unwrapData(await request(session, flags, 'POST', storageBucketPath(service, bucket, '/read-url'), {
    orgId,
    body: { operation: 'download', key },
  }));
  const response = await sendSignedRequest(session, flags, signed);
  await assertTransferSucceeded(response, 'o download');
  try {
    await pipeline(response, createWriteStream(output));
  } catch (error) {
    await rm(output, { force: true });
    throw new CliError(`O download foi interrompido: ${error?.message || 'erro de rede'}.`);
  }
  const sizeBytes = (await stat(output)).size;
  if (flags.json) return printJson({ bucket, key, output, size_bytes: sizeBytes });
  process.stdout.write(`Arquivo baixado: ${output} (${formatBytes(sizeBytes)})\n`);
}

async function handleStorageFileDelete(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage files delete');
  if (!bucket) return;
  const key = requireStorageFlag(flags, 'key', 'storage files delete');
  if (!key) return;
  requireStorageConfirmation(flags, 'A exclusao do arquivo');
  const { orgId, service } = await requireStorageService(session, flags);
  const signed = unwrapData(await request(session, flags, 'POST', storageBucketPath(service, bucket, '/write-url'), {
    orgId,
    body: { operation: 'delete', key },
  }));
  const response = await sendSignedRequest(session, flags, signed);
  await assertTransferSucceeded(response, 'a exclusao');
  response.resume();
  if (flags.json) return printJson({ bucket, key, deleted: true });
  process.stdout.write(`Arquivo apagado: ${bucket}/${key}\n`);
}

async function handleStorageFileShare(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage files share');
  if (!bucket) return;
  const key = requireStorageFlag(flags, 'key', 'storage files share');
  if (!key) return;
  const { orgId, service } = await requireStorageService(session, flags);
  const signed = unwrapData(await request(session, flags, 'POST', storageBucketPath(service, bucket, '/read-url'), {
    orgId,
    body: { operation: 'share', key },
  }));
  if (flags.json) return printJson(signed);
  process.stdout.write(`Link de compartilhamento (valido ate ${signed.expires_at || '7 dias'}):\n${signed.url}\n`);
}

async function handleStorageFileInfo(session, flags) {
  const bucket = requireStorageFlag(flags, 'bucket', 'storage files info');
  if (!bucket) return;
  const key = requireStorageFlag(flags, 'key', 'storage files info');
  if (!key) return;
  const { orgId, service } = await requireStorageService(session, flags);
  const info = unwrapData(await request(session, flags, 'POST', storageBucketPath(service, bucket, '/object-info'), { orgId, body: { key } }));
  if (flags.json) return printJson(info);
  printFieldTable([
    { field: 'Arquivo', value: info.key },
    { field: 'Tamanho', value: formatBytes(info.size_bytes) },
    { field: 'Tipo', value: info.content_type },
    { field: 'Enviado em', value: info.uploaded_at },
    { field: 'ETag', value: info.etag },
    { field: 'Visibilidade', value: info.visibility === 'public' ? 'publico' : 'privado' },
    ...(info.public_url ? [{ field: 'Endereco publico', value: info.public_url }] : []),
    ...Object.entries(info.metadata || {}).map(([name, value]) => ({ field: `Metadado ${name}`, value })),
  ]);
}

function storageKeyRows(keys) {
  printTable(keys, [
    { label: 'ID', value: (key) => key.access_key_id },
    { label: 'Nome', value: (key) => key.name || '-' },
    { label: 'Buckets', value: (key) => asArray(key.buckets).join(',') || '*' },
    { label: 'Acesso', value: (key) => key.access || 'full' },
    { label: 'IPs permitidos', value: (key) => asArray(key.allowed_ips).join(',') || 'qualquer' },
    { label: 'Criada em', value: (key) => key.created_at || '-' },
  ]);
}

async function handleStorageKeys(session, flags) {
  const { orgId, service } = await requireStorageService(session, flags);
  const keys = asArray(unwrapData(await request(session, flags, 'GET', `/object-storage/${encodeURIComponent(service.id)}/access-keys`, { orgId })));
  if (flags.json) return printJson(keys);
  storageKeyRows(keys);
}

function storageKeyCreateBody(flags) {
  const name = String(flags.name).trim();
  if (!name || name.length > 64) throw new CliError('--name deve ter entre 1 e 64 caracteres.');
  const body = { name };
  if (flags.buckets !== undefined || flags.access !== undefined) {
    const buckets = flags.buckets === undefined || flags.buckets === true ? ['*'] : storageListFlag(flags.buckets);
    const access = flags.access === undefined || flags.access === true ? 'full' : String(flags.access);
    if (buckets.length === 0 || buckets.length > 10 || (buckets.includes('*') && buckets.length > 1)) {
      throw new CliError('--buckets aceita * ou de 1 a 10 nomes de bucket separados por virgula.');
    }
    if (!STORAGE_ACCESS_LEVELS.includes(access)) throw new CliError(`--access deve ser um destes valores: ${STORAGE_ACCESS_LEVELS.join(', ')}.`);
    body.scope = { buckets, access };
  }
  if (flags.allowedIps !== undefined && flags.allowedIps !== true) {
    const allowedIps = storageListFlag(flags.allowedIps);
    if (allowedIps.length > 20) throw new CliError('--allowed-ips aceita ate 20 IPs ou redes.');
    body.allowed_ips = allowedIps;
  }
  return body;
}

async function handleStorageKeyCreate(session, flags) {
  if (!requireStorageFlag(flags, 'name', 'storage keys create')) return;
  const body = storageKeyCreateBody(flags);
  const { orgId, service } = await requireStorageService(session, flags);
  const key = unwrapData(await request(session, flags, 'POST', `/object-storage/${encodeURIComponent(service.id)}/access-keys`, { orgId, body }));
  if (flags.json) return printJson(key);
  process.stdout.write(`${tone('Chave de acesso criada. Guarde o segredo agora: ele nao sera exibido novamente.', 'yellow')}\n`);
  printTable([
    { field: 'ID da chave', value: key.access_key_id },
    { field: 'Segredo', value: tone(key.secret_access_key, 'bold') },
    { field: 'Endpoint', value: service.endpoint },
    { field: 'Regiao', value: service.region },
    { field: 'Buckets', value: asArray(key.buckets).join(',') || '*' },
    { field: 'Acesso', value: key.access || 'full' },
    { field: 'IPs permitidos', value: asArray(key.allowed_ips).join(',') || 'qualquer' },
  ], [
    { label: 'Campo', value: (row) => row.field },
    { label: 'Valor', value: (row) => row.value ?? '-' },
  ]);
}

async function handleStorageKeyRevoke(session, flags) {
  const accessKeyId = requireStorageFlag(flags, 'accessKey', 'storage keys revoke');
  if (!accessKeyId) return;
  requireStorageConfirmation(flags, 'A revogacao da chave');
  const { orgId, service } = await requireStorageService(session, flags);
  await request(session, flags, 'DELETE', `/object-storage/${encodeURIComponent(service.id)}/access-keys/${encodeURIComponent(accessKeyId)}`, { orgId });
  if (flags.json) return printJson({ access_key_id: accessKeyId, revoked: true });
  process.stdout.write(`Chave revogada: ${accessKeyId}\n`);
}

function formatStorageAmount(value) {
  return value === null || value === undefined ? '-' : formatJobBrlFromCents(value, 4);
}

function printStorageUsage(usage) {
  const free = usage.free_requests || {};
  process.stdout.write(`Periodo: ${usage.period_start || '-'} ate ${usage.period_end || '-'} (${usage.closed ? 'fechado' : 'em aberto'})\n`);
  printFieldTable([
    { field: 'Armazenamento', value: `${Number(usage.storage_gb_months ?? 0).toFixed(4)} GB-mes (franquia usada: ${Number(usage.free_storage_gb_months ?? 0).toFixed(4)} GB-mes)` },
    { field: 'Gravacoes e listagens', value: `${usage.class_a_requests ?? 0} (franquia: ${free.class_a_used ?? 0} de ${free.class_a_limit ?? '-'})` },
    { field: 'Leituras', value: `${usage.class_b_requests ?? 0} (franquia: ${free.class_b_used ?? 0} de ${free.class_b_limit ?? '-'})` },
    { field: 'Saida', value: `${Number(usage.egress_gb ?? 0).toFixed(4)} GB` },
    { field: 'Valor armazenamento', value: formatStorageAmount(usage.amounts?.storage) },
    { field: 'Valor requisicoes', value: formatStorageAmount(usage.amounts?.requests) },
    { field: 'Valor saida', value: formatStorageAmount(usage.amounts?.egress) },
    { field: 'Franquia de armazenamento', value: formatStorageAmount(usage.free_storage_amount) },
    { field: 'Estimado no periodo', value: formatStorageAmount(usage.estimated_amount) },
    { field: 'Ja debitado', value: formatStorageAmount(usage.charged_amount) },
  ]);
  const buckets = asArray(usage.buckets);
  if (buckets.length === 0) return;
  process.stdout.write('\nPor bucket:\n');
  printTable(buckets, [
    { label: 'Bucket', value: (bucket) => bucket.name },
    { label: 'Status', value: (bucket) => (bucket.status === 'deleted' ? `removido em ${bucket.deleted_at || '-'}` : 'ativo') },
    { label: 'Tamanho atual', value: (bucket) => formatBytes(bucket.current_size_bytes) },
    { label: 'Maximo', value: (bucket) => formatBytes(bucket.peak_size_bytes) },
    { label: 'GB-mes', value: (bucket) => Number(bucket.storage_gb_months ?? 0).toFixed(4) },
    { label: 'Valor', value: (bucket) => formatStorageAmount(bucket.storage_amount) },
  ]);
}

async function handleStorageUsage(session, flags) {
  if (flags.month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(flags.month))) {
    throw new CliError('--month deve estar no formato AAAA-MM, por exemplo 2026-09.');
  }
  const { orgId, service } = await requireStorageService(session, flags);
  const query = buildQuery(flags, ['month']);
  const usage = unwrapData(await request(session, flags, 'GET', `/object-storage/${encodeURIComponent(service.id)}/usage${query}`, { orgId }));
  if (flags.json) return printJson(usage);
  printStorageUsage(usage);
}

function buildQuery(flags, allowedKeys) {
  const params = new URLSearchParams();
  for (const key of allowedKeys) {
    if (flags[key] !== undefined && flags[key] !== true) {
      const apiKey = key.replace(/[A-Z]/g, (value) => `_${value.toLowerCase()}`);
      params.set(apiKey, String(flags[key]));
    }
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

async function handleDeployments(session, flags) {
  const projectId = flags.project;
  if (!projectId) {
    printCommandHelpAndFail(flags.__commandKey || 'builds')
    return
  }
  const orgId = await resolveOrgId(session, flags);
  const projectApiPath = await resolveGitProjectApiPath(session, flags, projectId, orgId);
  const query = buildQuery(flags, ['page', 'limit', 'branch', 'status']);
  const data = unwrapData(await request(session, flags, 'GET', `${projectApiPath}/builds${query}`, { orgId }));
  const builds = asArray(data);

  if (flags.json) return printJson(data);
  printTable(builds, [
    { label: 'Build', value: (build) => buildIdOf(build) || '-' },
    { label: 'Status', value: (build) => build.status || '-' },
    { label: 'Branch', value: (build) => build.branch || '-' },
    { label: 'Commit', value: (build) => build.commit_sha || '-' },
    { label: 'Inicio', value: (build) => build.started_at || build.created_at || '-' },
  ]);
}

async function handleDeploy(session, flags) {
  const projectId = flags.project;
  if (!projectId) {
    process.stdout.write(commandHelp(['deploy']));
    process.exitCode = 1;
    return;
  }
  const orgId = await resolveOrgId(session, flags);
  const projectApiPath = await resolveGitProjectApiPath(session, flags, projectId, orgId);
  const body = {};
  if (flags.branch) body.branch = String(flags.branch);
  if (flags.commitSha) body.commit_sha = String(flags.commitSha);

  const payload = await request(session, flags, 'POST', `${projectApiPath}/deploy`, {
    orgId,
    body,
  });

  if (flags.json) return printJson(payload);
  const buildId = unwrapData(payload)?.build_id || payload?.build_id || unwrapData(payload)?.id;
  process.stdout.write(`Deploy iniciado${buildId ? `: ${buildId}` : '.'}\n`);
}

async function getBuildLogs(session, flags, projectApiPath, buildId, orgId, { cursor = 0, limit = 200 } = {}) {
  const query = buildQuery({ cursor, limit }, ['cursor', 'limit'])
  return unwrapData(await request(session, flags, 'GET', `${projectApiPath}/builds/${buildId}/logs${query}`, { orgId }))
}

function parseIntegerOption(value, flagName, { defaultValue, min, max }) {
  if (value === undefined) return defaultValue;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || (max !== undefined && parsed > max)) {
    const range = max === undefined ? `maior ou igual a ${min}` : `entre ${min} e ${max}`;
    throw new CliError(`Informe ${flagName} com um inteiro ${range}.`);
  }
  return parsed;
}

function parseSecondsOption(value, flagName, { defaultValue, min }) {
  if (value === undefined) return defaultValue;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min) {
    throw new CliError(`Informe ${flagName} com um numero maior ou igual a ${min}.`);
  }
  return parsed;
}

function validateIdempotencyKey(value) {
  const key = String(value);
  if (key.length < 16 || key.length > 200) {
    throw new CliError('--idempotency-key deve ter entre 16 e 200 caracteres.');
  }

  const invalidIndex = Array.from(key).findIndex((character) => !/[A-Za-z0-9._-]/.test(character));
  if (invalidIndex !== -1) {
    throw new CliError(`--idempotency-key contem caractere invalido na posicao ${invalidIndex + 1}. Use apenas letras, numeros, ponto, underscore ou hifen.`);
  }

  return key;
}

function printBuildLogs(logs) {
  for (const log of asArray(logs)) {
    if (log?.source === 'summary') {
      process.stdout.write('Este build possui apenas um resumo; eventos detalhados nao estavam disponiveis.\n');
    }
    process.stdout.write(`${buildLogLineOf(log)}\n`)
  }
}

function printBuildLogEventsJson(logs) {
  for (const log of asArray(logs)) {
    process.stdout.write(`${JSON.stringify(log)}\n`)
  }
}

async function followBuildLogs(session, flags, projectApiPath, buildId, orgId, {
  initialCursor = 0,
  limit = 200,
  intervalSeconds = 5,
  timeoutSeconds = 900,
} = {}) {
  let cursor = parseIntegerOption(initialCursor, '--cursor', { defaultValue: 0, min: 0 })
  const pollLimit = parseIntegerOption(limit, '--limit', { defaultValue: 200, min: 1, max: 500 })
  const intervalMs = parseSecondsOption(intervalSeconds, '--interval', { defaultValue: 5, min: 0.1 }) * 1000
  const timeoutMs = parseSecondsOption(timeoutSeconds, '--timeout', { defaultValue: 900, min: 1 }) * 1000
  const startedAt = Date.now()

  while (true) {
    const result = await getBuildLogs(session, flags, projectApiPath, buildId, orgId, {
      cursor,
      limit: pollLimit,
    })
    const logs = asArray(result?.logs)

    if (flags.json) {
      printBuildLogEventsJson(logs)
    } else {
      printBuildLogs(logs)
    }

    if (typeof result?.next_cursor === 'number') {
      cursor = result.next_cursor
    } else if (logs.length > 0) {
      cursor = logs[logs.length - 1].sequence || cursor
    }

    if (result?.finished) {
      if (result?.status === 'failed') {
        process.exitCode = 1
      }
      return result
    }

    if (Date.now() - startedAt > timeoutMs) {
      throw new CliError(`Timeout aguardando build ${buildId}. Ultimo status: ${result?.status || 'unknown'}`)
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

async function handleBuildLogs(session, flags) {
  const projectId = flags.project;
  const buildId = flags.build;
  if (!projectId || !buildId) {
    printCommandHelpAndFail('builds logs')
    return
  }

  const cursor = parseIntegerOption(flags.cursor, '--cursor', { defaultValue: 0, min: 0 })
  const limit = parseIntegerOption(flags.limit, '--limit', { defaultValue: 200, min: 1, max: 500 })
  const intervalSeconds = flags.follow
    ? parseSecondsOption(flags.interval, '--interval', { defaultValue: 5, min: 0.1 })
    : undefined;
  const timeoutSeconds = flags.follow
    ? parseSecondsOption(flags.timeout, '--timeout', { defaultValue: 900, min: 1 })
    : undefined;
  const orgId = await resolveOrgId(session, flags);
  const projectApiPath = await resolveGitProjectApiPath(session, flags, projectId, orgId);

  if (flags.follow) {
    return followBuildLogs(session, flags, projectApiPath, buildId, orgId, {
      initialCursor: cursor,
      limit,
      intervalSeconds,
      timeoutSeconds,
    })
  }

  const result = await getBuildLogs(session, flags, projectApiPath, buildId, orgId, { cursor, limit })
  if (flags.json) return printJson(result)
  printBuildLogs(result?.logs)
}

async function handleDeployWatch(session, flags) {
  const projectId = flags.project;
  const buildId = flags.build;
  if (!projectId || !buildId) {
    printCommandHelpAndFail('deploy watch')
    return;
  }

  const intervalSeconds = parseSecondsOption(flags.interval, '--interval', { defaultValue: 5, min: 0.1 });
  const timeoutSeconds = parseSecondsOption(flags.timeout, '--timeout', { defaultValue: 900, min: 1 });
  const orgId = await resolveOrgId(session, flags);
  const projectApiPath = await resolveGitProjectApiPath(session, flags, projectId, orgId);
  return followBuildLogs(session, flags, projectApiPath, buildId, orgId, {
    initialCursor: 0,
    limit: 200,
    intervalSeconds,
    timeoutSeconds,
  })
}

const PROFILE_TARGET_COMMANDS = new Set(['auth', 'login', 'logout']);

/**
 * --profile <name> (or ZENIFRA_PROFILE) runs a single command with that profile without touching the active one, so
 * automations that rely on the active profile keep working. auth commands read it as the profile to authenticate;
 * "profile ..." commands manage profiles by name and ignore it.
 */
function selectExecutionProfile(session, flags, command) {
  if (command === 'profile' || command === 'help' || flags.help) return session;
  const fromEnv = process.env.ZENIFRA_PROFILE ? String(process.env.ZENIFRA_PROFILE) : undefined;
  if (flags.profile === true) throw new CliError('Informe o nome do perfil: --profile <nome>.');
  if (PROFILE_TARGET_COMMANDS.has(command)) {
    if (!flags.profile && fromEnv) flags.profile = fromEnv;
    return session;
  }
  const requested = flags.profile || fromEnv;
  if (!requested) return session;
  const name = normalizeProfileName(requested);
  const store = getStore(session);
  if (!store.profiles[name]) {
    const source = flags.profile ? '--profile' : 'ZENIFRA_PROFILE';
    throw new CliError(`Perfil nao encontrado: ${name} (${source}). Veja os perfis com "zenifra profile list" ou crie com "zenifra auth login --profile ${name}".`);
  }
  return buildProfileSession(store, name);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const { flags } = parsed;
  const positional = resolveCommandAliases(parsed.positional);
  if (parsed.positional[0] === 'valkey') {
    process.stderr.write('Aviso: "zenifra valkey" foi substituido por "zenifra database". Use "zenifra database".\n');
  }
  validateKnownFlags(flags);
  const [command, subcommand] = positional;
  const session = selectExecutionProfile(await readSession(), flags, command);
  try {
    if (isRemovedProjectsCreate(positional)) {
      throw new CliError(removedProjectsCreateMessage());
    }

    if (command === 'help') {
      process.stdout.write(commandHelp(positional.slice(1)));
      return;
    }

    if (!command) {
      process.stdout.write(usage());
      return;
    }

    if (flags.help) {
      process.stdout.write(commandHelp(positional));
      return;
    }

    if (isNamespaceCommand(command) && !subcommand) {
      process.stdout.write(commandHelp([command]));
      return;
    }

    if (command === 'auth' && subcommand === 'login') return await handleLogin(session, flags);
    if (command === 'auth' && subcommand === 'api-key') return handleApiKeyLogin(session, flags);
    if (command === 'auth' && subcommand === 'logout') return handleLogout(session, flags);
    if (command === 'profile' && subcommand === 'list') return handleProfileList(session, flags);
    if (command === 'profile' && subcommand === 'show') return handleProfileShow(session, flags, positional);
    if (command === 'profile' && subcommand === 'add') return handleProfileAdd(session, flags);
    if (command === 'profile' && subcommand === 'edit') return handleProfileEdit(session, flags, positional);
    if (command === 'profile' && subcommand === 'use') return handleProfileUse(session, flags, positional);
    if (command === 'profile' && subcommand === 'remove') return handleProfileRemove(session, flags, positional);
    if (command === 'login') return await handleLogin(session, flags);
    if (command === 'logout') return handleLogout(session, flags);
    if (command === 'plans') return handlePlans(session, flags);
    if (command === 'git' && subcommand === 'providers') return handleGitProviders(session, flags);
    if (command === 'git' && subcommand === 'runtimes') return handleGitRuntimes(session, flags);
    if (command === 'git' && subcommand === 'connections') return handleGitConnections(session, flags);
    if (command === 'git' && subcommand === 'repositories' && positional.length === 2) {
      process.stdout.write(commandHelp(['git', 'repositories']));
      return;
    }
    if (command === 'git' && subcommand === 'repositories' && positional[2] === 'resolve') return handleGitRepositoryResolve(session, flags);
    if (command === 'git' && subcommand === 'branches') return handleGitBranches(session, flags);
    if (command === 'create' && subcommand === 'project') return handleProjectCreate(session, flags);
    if (command === 'orgs') return handleOrgs(session, flags);
    if (command === 'whoami') return handleWhoami(session, flags);
    if (command === 'org' && subcommand === 'set') return handleOrgSet(session, flags);
    if (command === 'projects') return handleProjects(session, flags);
    if (command === 'database' && subcommand === 'credentials' && positional.length === 2) {
      process.stdout.write(commandHelp(['database', 'credentials']));
      return;
    }
    if (command === 'database' && subcommand === 'status') return handleDatabaseStatus(session, flags);
    if (command === 'database' && subcommand === 'connection') return handleDatabaseConnection(session, flags);
    if (command === 'database' && subcommand === 'credentials' && positional[2] === 'rotate') return handleDatabaseCredentialRotate(session, flags);
    if (command === 'database' && subcommand === 'credentials' && positional[2] === 'status') return handleDatabaseCredentialStatus(session, flags);
    if (command === 'storage' && subcommand === 'status') return handleStorageStatus(session, flags);
    if (command === 'storage' && subcommand === 'create') return handleStorageCreate(session, flags);
    if (command === 'storage' && subcommand === 'buckets' && positional[2] === 'create') return handleStorageBucketCreate(session, flags);
    if (command === 'storage' && subcommand === 'buckets' && positional[2] === 'delete') return handleStorageBucketDelete(session, flags);
    if (command === 'storage' && subcommand === 'buckets' && positional.length === 2) return handleStorageBuckets(session, flags);
    if (command === 'storage' && subcommand === 'files' && positional[2] === 'upload') return handleStorageFileUpload(session, flags);
    if (command === 'storage' && subcommand === 'files' && positional[2] === 'download') return handleStorageFileDownload(session, flags);
    if (command === 'storage' && subcommand === 'files' && positional[2] === 'delete') return handleStorageFileDelete(session, flags);
    if (command === 'storage' && subcommand === 'files' && positional[2] === 'share') return handleStorageFileShare(session, flags);
    if (command === 'storage' && subcommand === 'files' && positional[2] === 'info') return handleStorageFileInfo(session, flags);
    if (command === 'storage' && subcommand === 'files' && (positional[2] === 'public' || positional[2] === 'private')) return handleStorageFileVisibility(session, flags, positional[2]);
    if (command === 'storage' && subcommand === 'files' && positional.length === 2) return handleStorageFiles(session, flags);
    if (command === 'storage' && subcommand === 'keys' && positional[2] === 'create') return handleStorageKeyCreate(session, flags);
    if (command === 'storage' && subcommand === 'keys' && positional[2] === 'revoke') return handleStorageKeyRevoke(session, flags);
    if (command === 'storage' && subcommand === 'keys' && positional.length === 2) return handleStorageKeys(session, flags);
    if (command === 'storage' && subcommand === 'usage') return handleStorageUsage(session, flags);
    if (command === 'vm' && subcommand === 'plans') return handleVmPlans(session, flags);
    if (command === 'vm' && subcommand === 'list') return handleProjects(session, { ...flags, type: 'vm' });
    if (command === 'vm' && subcommand === 'images') return handleVmImages(session, flags);
    if (command === 'vm' && subcommand === 'create') return handleVmCreate(session, flags);
    if (command === 'vm' && subcommand === 'status') return handleVmStatus(session, flags);
    if (command === 'vm' && ['start', 'stop', 'restart'].includes(subcommand)) return handleVmPower(session, flags, subcommand);
    if (command === 'vm' && subcommand === 'delete') return handleVmDelete(session, flags);
    if (command === 'project' && subcommand === 'healthcheck' && positional.length === 2) {
      process.stdout.write(commandHelp(['project', 'healthcheck']));
      return;
    }
    if (command === 'project' && subcommand === 'healthcheck' && positional[2] === 'get') return handleProjectHealthcheckGet(session, flags);
    if (command === 'project' && subcommand === 'healthcheck' && positional[2] === 'set') return handleProjectHealthcheckSet(session, flags);
    if (command === 'project' && subcommand === 'healthcheck' && positional[2] === 'disable') return handleProjectHealthcheckDisable(session, flags);
    if (command === 'project' && subcommand === 'healthcheck' && positional[2] === 'failures') return handleProjectHealthcheckFailures(session, flags);
    if (command === 'project' && subcommand === 'github' && positional[2] === 'deploy-settings' && positional[3] === 'set') return handleProjectGithubDeploySettingsSet(session, flags);
    if (command === 'project' && subcommand === 'github' && positional[2] === 'deploy-settings') {
      process.stdout.write(commandHelp(['project', 'github', 'deploy-settings', 'set']));
      return;
    }
    if (command === 'project' && subcommand === 'github' && positional.length === 2) return handleProjectGithub(session, flags);
    if (command === 'project' && subcommand === 'source' && positional.length === 2) return handleProjectSource(session, flags);
    if (command === 'project' && subcommand === 'source' && positional[2] === 'branches') return handleProjectSourceBranches(session, flags);
    if (command === 'project' && subcommand === 'source' && positional[2] === 'deploy-settings' && positional[3] === 'set') {
      return handleProjectSourceDeploySettingsSet(session, flags);
    }
    if (command === 'project' && subcommand === 'source' && positional[2] === 'deploy-settings') {
      process.stdout.write(commandHelp(['project', 'source', 'deploy-settings']));
      return;
    }
    if (command === 'project' && subcommand === 'info') return handleProjectInfo(session, flags);
    if (command === 'project' && subcommand === 'stop') return handleProjectLifecycleMutation(session, flags, 'stop');
    if (command === 'project' && subcommand === 'resume') return handleProjectLifecycleMutation(session, flags, 'resume');
    if (command === 'project' && subcommand === 'delete') return handleProjectDelete(session, flags);
    if (command === 'project' && subcommand === 'url') return handleProjectUrl(session, flags);
    if (command === 'project' && subcommand === 'runs' && positional[2] === 'cancel') return handleProjectRunCancel(session, flags);
    if (command === 'project' && subcommand === 'runs' && positional[2] === 'logs') return handleProjectRunLogs(session, flags);
    if (command === 'project' && subcommand === 'runs') return handleProjectRuns(session, flags);
    if (command === 'project' && subcommand === 'run' && positional[2] === 'logs') return handleProjectRunLogs(session, flags);
    if (command === 'project' && subcommand === 'logs') return handleProjectLogs(session, flags);
    if (command === 'project' && subcommand === 'metrics' && positional[2] === 'capabilities') return handleProjectMetricsCapabilities(session, flags);
    if (command === 'project' && subcommand === 'metrics') return handleProjectMetrics(session, flags);
    if (command === 'project' && subcommand === 'network') return handleProjectNetwork(session, flags);
    if (command === 'project' && subcommand === 'image' && positional[2] === 'set') return handleProjectImageSet(session, flags);
    if (command === 'project' && subcommand === 'exposure' && positional[2] === 'set') return handleProjectExposureSet(session, flags);
    if (command === 'project' && subcommand === 'envs') return handleProjectEnvs(session, flags);
    if (command === 'project' && subcommand === 'env' && positional[2] === 'add') return handleProjectEnvMutation(session, flags, 'add');
    if (command === 'project' && subcommand === 'env' && positional[2] === 'update') return handleProjectEnvMutation(session, flags, 'update');
    if (command === 'project' && subcommand === 'env' && positional[2] === 'remove') return handleProjectEnvMutation(session, flags, 'remove');
    if (command === 'project' && subcommand === 'autoscaling' && positional[2] === 'set') return handleProjectAutoscalingSet(session, flags);
    if (command === 'project' && subcommand === 'autoscaling' && positional[2] === 'disable') return handleProjectAutoscalingDisable(session, flags);
    if (command === 'project' && subcommand === 'autoscaling' && positional[2] === 'events') return handleProjectAutoscalingEvents(session, flags);
    if (command === 'project' && subcommand === 'autoscaling') return handleProjectAutoscaling(session, flags);
    if (command === 'project' && subcommand === 'billing' && positional[2] === 'usage') return handleProjectBillingUsage(session, flags);
    if (command === 'project' && subcommand === 'instances' && positional[2] === 'set') return handleProjectInstancesSet(session, flags);
    if (command === 'project' && subcommand === 'instances') return handleProjectInstances(session, flags);
    if (command === 'builds' && subcommand === 'logs') return handleBuildLogs(session, flags);
    if (command === 'builds') return handleDeployments(session, { ...flags, __commandKey: 'builds' });
    if (command === 'deployments') return handleDeployments(session, { ...flags, __commandKey: 'deployments' });
    if (command === 'deploy' && subcommand === 'watch') return handleDeployWatch(session, flags);
    if (command === 'deploy') return handleDeploy(session, flags);

    throw new CliError(`Comando desconhecido: ${positional.join(' ')}`);
  } finally {
    closePromptResources();
  }
}

main().catch((error) => {
  if (error instanceof CliError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(error.exitCode);
  }

  process.stderr.write(`${error.stack || error.message}\n`);
  process.exit(1);
});
