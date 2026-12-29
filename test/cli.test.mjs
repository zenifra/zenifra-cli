import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cliPath = resolve('bin/zenifra.mjs');
const stagingAutoscalingScriptPath = resolve('scripts/staging-autoscaling-regression.mjs');
const apiKey = 'znf_0123456789abcdef01234567_abcdefghijklmnopqrstuvwxyzABCDEFGHI';
const HTTP_PLAN_CATALOG = [
  { plan: 'free', prices: { hourly: 0, monthly: 0, yearly: 0 }, features: ['1 GB Armazenamento Efêmero'] },
  { plan: 'static', prices: { hourly: 1, monthly: 10, yearly: 100 }, features: ['2 GB Armazenamento Efêmero'] },
  { plan: 'basic', prices: { hourly: 2, monthly: 20, yearly: 200 }, features: ['2 instâncias'] },
  {
    plan: 'premium',
    prices: { hourly: 3, monthly: 30, yearly: 300 },
    features: ['Sub-domínio HTTP personalizado', 'Bloqueio de IPs', '3 instâncias'],
  },
  { plan: 'premium_plus', prices: { hourly: 4, monthly: 40, yearly: 400 }, features: ['Bloqueio de IPs', '4 instâncias'] },
  { plan: 'business', prices: { hourly: 5, monthly: 50, yearly: 500 }, features: ['5 instâncias'] },
  { plan: 'deep_learning_basic', prices: { hourly: 6, monthly: 60, yearly: 600 }, features: ['2 instâncias'] },
  { plan: 'deep_learning_premium', prices: { hourly: 7, monthly: 70, yearly: 700 }, features: ['Bloqueio de IPs', '4 instâncias'] },
];
const JOB_PLAN_CATALOG = [
  {
    plan: 'job-basic',
    price_per_minute: 2,
    currency: 'brl',
    payment_mode: 'per_minute',
    features: ['500m CPU', '512Mi memory'],
  },
];
const DATABASE_PLAN_CATALOG = [
  { plan: 'db-free', prices: { hourly: 0, monthly: 0, yearly: 0 }, features: ['1 réplica'] },
  { plan: 'db-starter', prices: { hourly: 1, monthly: 10, yearly: 100 }, features: ['1 réplica'] },
  { plan: 'db-basic', prices: { hourly: 2, monthly: 20, yearly: 200 }, features: ['Até 3 réplicas'] },
  { plan: 'db-premium', prices: { hourly: 3, monthly: 30, yearly: 300 }, features: ['Até 4 réplicas'] },
  { plan: 'db-enterprise', prices: { hourly: 4, monthly: 40, yearly: 400 }, features: ['Até 5 réplicas'] },
  { plan: 'analytics-starter', engines: { clickhouse: {} }, prices: { hourly: 5, monthly: 50, yearly: 500 }, features: ['3 réplicas'] },
];
const VALKEY_CATALOG = {
  engine: 'valkey',
  version: '9.1.1',
  currency: 'brl',
  profiles: [
    { id: 'key_value', persistence: true },
    { id: 'cache', persistence: false },
    { id: 'queue', persistence: true },
  ],
  plans: [
    {
      id: 'db-free',
      profile: 'key_value',
      prices: { hourly: 0, monthly: 0, yearly: 0 },
      features: ['1 GB incluído'],
      included_storage_gb: 1,
      high_availability: { key_value: false, cache: false, queue: false },
      resources: { cpu: '250m', memory: '256Mi', vcpu: 0.25, memory_mb: 256 },
    },
    {
      id: 'db-basic',
      profile: 'key_value',
      prices: { hourly: 2, monthly: 20, yearly: 200 },
      features: ['Alta disponibilidade'],
      included_storage_gb: 5,
      high_availability: { key_value: true, cache: false, queue: true },
      resources: { cpu: '1000m', memory: '1Gi', vcpu: 1, memory_mb: 1024 },
    },
    {
      id: 'cache-free',
      profile: 'cache',
      prices: { hourly: 0, monthly: 0, yearly: 0 },
      features: ['Dados temporários'],
      included_storage_gb: 0,
      high_availability: { key_value: false, cache: false, queue: false },
      resources: { cpu: '250m', memory: '256Mi', vcpu: 0.25, memory_mb: 256 },
    },
    {
      id: 'cache-basic',
      profile: 'cache',
      prices: { hourly: 2, monthly: 20, yearly: 200 },
      features: ['Dados temporários'],
      included_storage_gb: 0,
      high_availability: { key_value: true, cache: false, queue: true },
      resources: { cpu: '1000m', memory: '1Gi', vcpu: 1, memory_mb: 1024 },
    },
    {
      id: 'queue-free',
      profile: 'queue',
      prices: { hourly: 0, monthly: 0, yearly: 0 },
      features: ['1 GB incluído'],
      included_storage_gb: 1,
      high_availability: { key_value: false, cache: false, queue: false },
      resources: { cpu: '250m', memory: '256Mi', vcpu: 0.25, memory_mb: 256 },
    },
    {
      id: 'queue-basic',
      profile: 'queue',
      prices: { hourly: 2, monthly: 20, yearly: 200 },
      features: ['Alta disponibilidade'],
      included_storage_gb: 5,
      high_availability: { key_value: true, cache: false, queue: true },
      resources: { cpu: '1000m', memory: '1Gi', vcpu: 1, memory_mb: 1024 },
    },
  ],
};
const STORAGE_PLAN_CATALOG = [
  { storage: '1gb_persistente', prices: { hourly: 0.06111111111111111, monthly: 44, yearly: 484 }, persistent: true },
  { storage: '1gb_efêmero', prices: { hourly: 0.022222222222222223, monthly: 16, yearly: 176 }, persistent: false },
];
const GIT_RUNTIME_CATALOG = [
  { id: 'nodejs', label: 'Node.js', default_version: '24', default_start_command: 'npm start', versions: [{ id: '26', label: '26' }, { id: '24', label: '24' }, { id: '22', label: '22' }, { id: '20', label: '20' }] },
  { id: 'python', label: 'Python', default_version: '3.14', default_start_command: 'python main.py', versions: [{ id: '3.14', label: '3.14' }, { id: '3.13', label: '3.13' }] },
  { id: 'bun', label: 'Bun', default_version: '1.4', default_start_command: 'bun run start', versions: [{ id: '1.4', label: '1.4' }, { id: '1.3', label: '1.3' }] },
];
const AVAILABLE_INSTANCES = {
  free: 1,
  static: 2,
  basic: 2,
  premium: 3,
  premium_plus: 4,
  business: 5,
  deep_learning_basic: 2,
  deep_learning_premium: 4,
};

function jsonResponse(res, statusCode, payload) {
  res.writeHead(statusCode, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function gitProvidersApiV1Response(res, providers) {
  const capabilities = { repositoryDiscovery: true, pushDeploy: true, nativePreviews: false };
  jsonResponse(res, 200, {
    status: 'success',
    data: {
      api_version: 1,
      providers: providers || [
        { id: 'github', capabilities, available: true },
        { id: 'forgejo', capabilities, available: true },
      ],
    },
  });
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function withServer(handler) {
  const requests = [];
  const server = createServer(async (req, res) => {
    requests.push(req);
    try {
      await handler(req, res);
    } catch (error) {
      jsonResponse(res, 500, { status: 'failed', message: error.message });
    }
  });

  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  const { port } = server.address();

  return {
    requests,
    apiBase: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolvePromise) => server.close(resolvePromise)),
  };
}

async function runCli(args, { apiBase = 'http://127.0.0.1:1/v1', configDir, stdin, envApiKey = apiKey, extraEnv = {} } = {}) {
  const env = {
    ...process.env,
    ZENIFRA_API_URL: apiBase,
    ZENIFRA_CONFIG_DIR: configDir,
    ...extraEnv,
  };
  if (envApiKey === null) {
    delete env.ZENIFRA_API_KEY;
  } else {
    env.ZENIFRA_API_KEY = envApiKey;
  }
  const child = spawn(process.execPath, [cliPath, ...args], {
    cwd: resolve('.'),
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  if (stdin !== undefined) child.stdin.end(stdin);

  const code = await new Promise((resolvePromise) => child.on('close', resolvePromise));
  return { code, stdout, stderr };
}

async function runNodeScript(scriptPath, extraEnv = {}) {
  const child = spawn(process.execPath, [scriptPath], {
    cwd: resolve('.'),
    env: {
      ...process.env,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const code = await new Promise((resolvePromise) => child.on('close', resolvePromise));
  return { code, stdout, stderr };
}

async function runCliPty(args, { apiBase = 'http://127.0.0.1:1/v1', configDir, stdin, interactions, timeoutMs = 5000 } = {}) {
  const command = [process.execPath, cliPath, ...args]
    .map((part) => `"${String(part).replaceAll('"', '\\"')}"`)
    .join(' ');
  const child = spawn('script', ['-q', '-e', '-c', command, '/dev/null'], {
    cwd: resolve('.'),
    env: {
      ...process.env,
      ZENIFRA_API_URL: apiBase,
      ZENIFRA_API_KEY: apiKey,
      ZENIFRA_CONFIG_DIR: configDir,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const writer = interactions?.length
    ? new Promise((resolvePromise, reject) => {
      let index = 0;
      const trySend = () => {
        while (index < interactions.length) {
          const { waitFor, send } = interactions[index];
          const matched = waitFor instanceof RegExp ? waitFor.test(stdout) : stdout.includes(waitFor);
          if (!matched) return;
          child.stdin.write(send);
          index += 1;
        }
        child.stdin.end();
        resolvePromise();
      };
      child.stdout.on('data', trySend);
      child.stderr.on('data', trySend);
      setTimeout(() => {
        if (index < interactions.length) {
          reject(new Error(`CLI PTY interactions stalled at step ${index + 1}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
        }
      }, timeoutMs - 250);
    })
    : stdin === undefined
      ? Promise.resolve()
      : (async () => {
        const lines = String(stdin).split('\n');
        for (const line of lines) {
          child.stdin.write(`${line}\n`);
          await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
        }
        child.stdin.end();
      })();

  const code = await new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`CLI PTY timed out after ${timeoutMs}ms\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, timeoutMs);
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      resolvePromise(exitCode);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  await writer;

  return { code, stdout, stderr };
}

async function writeProfiles(configDir, payload) {
  await writeFile(join(configDir, 'profiles.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

test('global help shows the command index and points to command-specific help', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['--help'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Zenifra CLI/);
    assert.match(result.stdout, /zenifra help <command>/);
    assert.match(result.stdout, /project logs/);
    assert.match(result.stdout, /project metrics capabilities/);
    assert.match(result.stdout, /project healthcheck get/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('help examples name identifiers with public fields only', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const orgs = await runCli(['help', 'orgs'], { configDir });
    const create = await runCli(['help', 'create', 'project'], { configDir });

    assert.equal(orgs.code, 0, orgs.stderr);
    assert.equal(create.code, 0, create.stderr);
    assert.match(orgs.stdout, /\[\{"id":"/);
    assert.match(create.stdout, /\{"status":"success","data":\{"project_id":"/);
    for (const output of [orgs.stdout, create.stdout]) assert.doesNotMatch(output, /"_id"/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('project namespace help includes scheduled Job run cancellation', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['help', 'project'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /zenifra project runs cancel --project <id> --run <id>/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('project run cancellation help explains selected-run scope and safe cancellation limits', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['help', 'project', 'runs', 'cancel'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /somente a execucao selecionada/i);
    assert.match(result.stdout, /cron.*continua|futuras? execucoes/i);
    assert.match(result.stdout, /paus(?:e|ar) o projeto/i);
    assert.match(result.stdout, /30 segundos/i);
    assert.match(result.stdout, /concluir|limite de tempo/i);
    assert.doesNotMatch(result.stdout, /k8s|kubernetes|namespace|runtime/i);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('subcommand help is specific and does not require authentication', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['project', 'logs', '--help'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Usage:\n  zenifra project logs --project <id>/);
    assert.match(result.stdout, /Description:/);
    assert.match(result.stdout, /Examples:/);
    assert.match(result.stdout, /Example output:/);
    assert.doesNotMatch(result.stdout, /zenifra auth login \[--api-base/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('deploy without required arguments prints the command help instead of a short validation error', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['deploy'], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stdout, /Zenifra CLI - deploy/);
    assert.match(result.stdout, /Usage:\n  zenifra deploy --project <id> \[--branch <name>] \[--commit-sha <sha>] \[--json]/);
    assert.match(result.stdout, /zenifra deploy watch --project <id> --build <build_id>/);
    assert.match(result.stdout, /acompanha status e logs incrementais/i);
    assert.match(result.stdout, /Examples:/);
    assert.match(result.stdout, /Deploy iniciado: build_123/);
    assert.equal(result.stderr, '');
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('deploy watch help explains that it streams incremental build logs until completion', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['help', 'deploy', 'watch'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Zenifra CLI - deploy watch/);
    assert.match(result.stdout, /logs incrementais do build/i);
    assert.match(result.stdout, /estado terminal/i);
    assert.match(result.stdout, /zenifra deploy watch --project 507f1f77bcf86cd799439012 --build build_123 --interval 2/);
    assert.match(result.stdout, /\[2026-05-27T12:00:00.000Z] install: npm ci/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('deploy watch without required arguments prints the command help instead of a short validation error', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['deploy', 'watch'], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stdout, /Zenifra CLI - deploy watch/);
    assert.match(result.stdout, /Usage:\n  zenifra deploy watch --project <id> --build <id> \[--interval <seconds>] \[--timeout <seconds>] \[--json]/);
    assert.match(result.stdout, /logs incrementais do build/i);
    assert.match(result.stdout, /\[2026-05-27T12:00:00.000Z] install: npm ci/);
    assert.equal(result.stderr, '');
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('commands with missing required arguments print command-specific help instead of terse validation errors', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  const cases = [
    { args: ['builds'], title: 'Zenifra CLI - builds' },
    { args: ['deployments'], title: 'Zenifra CLI - deployments' },
    { args: ['builds', 'logs'], title: 'Zenifra CLI - builds logs' },
    { args: ['project', 'info'], title: 'Zenifra CLI - project info' },
    { args: ['project', 'stop'], title: 'Zenifra CLI - project stop' },
    { args: ['project', 'resume'], title: 'Zenifra CLI - project resume' },
    { args: ['project', 'delete'], title: 'Zenifra CLI - project delete' },
    { args: ['project', 'url'], title: 'Zenifra CLI - project url' },
    { args: ['project', 'logs'], title: 'Zenifra CLI - project logs' },
    { args: ['project', 'metrics'], title: 'Zenifra CLI - project metrics' },
    { args: ['project', 'metrics', 'capabilities'], title: 'Zenifra CLI - project metrics capabilities' },
    { args: ['project', 'healthcheck', 'get'], title: 'Zenifra CLI - project healthcheck get' },
    { args: ['project', 'healthcheck', 'set'], title: 'Zenifra CLI - project healthcheck set' },
    { args: ['project', 'healthcheck', 'disable'], title: 'Zenifra CLI - project healthcheck disable' },
    { args: ['project', 'healthcheck', 'failures'], title: 'Zenifra CLI - project healthcheck failures' },
    { args: ['project', 'network'], title: 'Zenifra CLI - project network' },
    { args: ['project', 'image', 'set'], title: 'Zenifra CLI - project image set' },
    { args: ['project', 'exposure', 'set'], title: 'Zenifra CLI - project exposure set' },
    { args: ['project', 'envs'], title: 'Zenifra CLI - project envs' },
    { args: ['project', 'env', 'add'], title: 'Zenifra CLI - project env add' },
    { args: ['project', 'env', 'update'], title: 'Zenifra CLI - project env update' },
    { args: ['project', 'env', 'remove'], title: 'Zenifra CLI - project env remove' },
    { args: ['project', 'autoscaling'], title: 'Zenifra CLI - project autoscaling' },
    { args: ['project', 'autoscaling', 'set'], title: 'Zenifra CLI - project autoscaling set' },
    { args: ['project', 'autoscaling', 'disable'], title: 'Zenifra CLI - project autoscaling disable' },
    { args: ['project', 'autoscaling', 'events'], title: 'Zenifra CLI - project autoscaling events' },
    { args: ['project', 'billing', 'usage'], title: 'Zenifra CLI - project billing usage' },
    { args: ['project', 'instances'], title: 'Zenifra CLI - project instances' },
    { args: ['project', 'instances', 'set'], title: 'Zenifra CLI - project instances set' },
    { args: ['profile', 'use'], title: 'Zenifra CLI - profile use' },
    { args: ['profile', 'edit'], title: 'Zenifra CLI - profile edit' },
    { args: ['profile', 'remove'], title: 'Zenifra CLI - profile remove' },
  ];

  try {
    for (const testCase of cases) {
      const result = await runCli(testCase.args, { configDir });
      assert.equal(result.code, 1, `${testCase.args.join(' ')}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stdout, new RegExp(testCase.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(result.stdout, /Usage:/);
      assert.equal(result.stderr, '', `${testCase.args.join(' ')}\n${result.stderr}`);
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('help command resolves compound commands with examples and JSON output', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['help', 'project', 'env', 'add'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Usage:\n  zenifra project env add --project <id> --name <name> --value <value>/);
    assert.match(result.stdout, /--name <name>/);
    assert.match(result.stdout, /zenifra project env add --project/);
    assert.match(result.stdout, /Example JSON output:/);
    assert.match(result.stdout, /\*\*\*\*\*\*\*\*/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('project help examples use the clients.zenifra.com domain', async (t) => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    for (const command of [['create', 'project'], ['project', 'info'], ['project', 'url']]) {
      for (const args of [['help', ...command], [...command, '--help']]) {
        await t.test(args.join(' '), async () => {
          const result = await runCli(args, { configDir, envApiKey: null });
          assert.equal(result.code, 0, result.stderr);
          assert.doesNotMatch(result.stdout, /\.client\.zenifra\.com\b/);
          assert.match(result.stdout, /https:\/\/api-web\.clients\.zenifra\.com/);
        });
      }
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('unknown help command fails with a clear message', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['help', 'project', 'missing'], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Ajuda nao encontrada para: project missing/);
    assert.match(result.stderr, /zenifra help <command>/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('unknown flags fail locally with the normalized flag name', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['plans', '--limti', '10'], { configDir });

    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Flag desconhecida: --limti/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('every routed command has command-specific help', async () => {
  const commands = [
    ['auth'],
    ['auth', 'login'],
    ['auth', 'api-key'],
    ['auth', 'logout'],
    ['profile'],
    ['profile', 'list'],
    ['profile', 'show'],
    ['profile', 'add'],
    ['profile', 'edit'],
    ['profile', 'use'],
    ['profile', 'remove'],
    ['org'],
    ['orgs'],
    ['whoami'],
    ['plans'],
    ['git'],
    ['git', 'providers'],
    ['git', 'runtimes'],
    ['git', 'connections'],
    ['git', 'repositories', 'resolve'],
    ['git', 'branches'],
    ['org', 'set'],
    ['project'],
    ['project', 'source'],
    ['project', 'source', 'branches'],
    ['project', 'source', 'deploy-settings', 'set'],
    ['projects'],
    ['create', 'project'],
    ['project', 'info'],
    ['project', 'stop'],
    ['project', 'resume'],
    ['project', 'delete'],
    ['project', 'url'],
    ['project', 'logs'],
    ['project', 'metrics'],
    ['project', 'metrics', 'capabilities'],
    ['project', 'healthcheck'],
    ['project', 'healthcheck', 'get'],
    ['project', 'healthcheck', 'set'],
    ['project', 'healthcheck', 'disable'],
    ['project', 'healthcheck', 'failures'],
    ['project', 'network'],
    ['project', 'image', 'set'],
    ['project', 'exposure', 'set'],
    ['project', 'envs'],
    ['project', 'env', 'add'],
    ['project', 'env', 'update'],
    ['project', 'env', 'remove'],
    ['project', 'instances'],
    ['project', 'instances', 'set'],
    ['builds'],
    ['builds', 'logs'],
    ['deployments'],
    ['deploy'],
    ['deploy', 'watch'],
    ['vm', 'create'],
    ['vm', 'images'],
  ];
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));

  try {
    for (const command of commands) {
      const result = await runCli([...command, '--help'], { configDir });
      assert.equal(result.code, 0, `${command.join(' ')}\n${result.stderr}`);
      assert.match(result.stdout, new RegExp(`zenifra ${command.join(' ')}`));
      assert.match(result.stdout, /Examples:/);
      assert.doesNotMatch(result.stdout, /Environment:\n  ZENIFRA_API_URL/);
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('namespace commands show group help for --help, help <namespace>, and bare namespace', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  const namespaces = [
    ['auth', /zenifra auth login/, /Gerencia a autenticacao/],
    ['profile', /zenifra profile list/, /Gerencia perfis de ambiente/],
    ['project', /zenifra project info --project <id>/, /Agrupa comandos operacionais/],
    ['git', /zenifra git providers/, /Consulta provedores/],
    ['org', /zenifra org set/, /Agrupa comandos relacionados a organizacao/],
  ];

  try {
    for (const [namespace, usagePattern, descriptionPattern] of namespaces) {
      const helpFlag = await runCli([namespace, '--help'], { configDir });
      const helpCommand = await runCli(['help', namespace], { configDir });
      const bareCommand = await runCli([namespace], { configDir });

      for (const result of [helpFlag, helpCommand, bareCommand]) {
        assert.equal(result.code, 0, `${namespace}\n${result.stderr}`);
        assert.match(result.stdout, new RegExp(`Zenifra CLI - ${namespace}`));
        assert.match(result.stdout, usagePattern);
        assert.match(result.stdout, descriptionPattern);
        assert.match(result.stdout, /Examples:/);
      }
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

async function withCliServer(handler, callback) {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  const server = await withServer(handler);
  try {
    return await callback({ ...server, configDir });
  } finally {
    await server.close();
    await rm(configDir, { recursive: true, force: true });
  }
}

async function withPlansCatalogServer(handler, callback) {
  return withCliServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/project/plans') {
      jsonResponse(res, 200, { status: 'success', data: HTTP_PLAN_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/database/plans') {
      jsonResponse(res, 200, { status: 'success', data: DATABASE_PLAN_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/storage/plans') {
      jsonResponse(res, 200, { status: 'success', data: STORAGE_PLAN_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/job/plans') {
      jsonResponse(res, 200, { status: 'success', data: JOB_PLAN_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
      assert.equal(req.headers.authorization, undefined);
      jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
      return;
    }

    await handler(req, res);
  }, callback);
}

test('plans help works without authentication', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    for (const args of [['plans', '--help'], ['help', 'plans']]) {
      const result = await runCli(args, { configDir, envApiKey: null });
      assert.equal(result.code, 0, `${args.join(' ')}\n${result.stderr}`);
      assert.match(result.stdout, /Usage:\n  zenifra plans \[--type <all\|http\|database\|analytics\|jobs\|queue\|cache\|storage>] \[--json]/);
      assert.match(result.stdout, /Examples:/);
      assert.doesNotMatch(result.stdout, /Voce precisa autenticar primeiro/);
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('builds logs help is specific and documents follow mode', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['builds', 'logs', '--help'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Usage:\n  zenifra builds logs --project <id> --build <id>/);
    assert.match(result.stdout, /--follow/);
    assert.match(result.stdout, /Example output:/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('plans lists all catalogs without authentication by default', async () => {
  await withPlansCatalogServer(async (req, res) => {
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir, requests }) => {
    const result = await runCli(['plans'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /HTTP/);
    assert.match(result.stdout, /Bancos de dados \(PostgreSQL e MariaDB\)/);
    assert.match(result.stdout, /Analytics \(ClickHouse\)/);
    assert.match(result.stdout, /Armazenamento/);
    assert.match(result.stdout, /Jobs agendados/);
    assert.match(result.stdout, /job-basic/);
    assert.match(result.stdout, /free/);
    assert.match(result.stdout, /db-basic/);
    assert.match(result.stdout, /1 GB/);
    assert.match(result.stdout, /Persistente/);
    assert.match(result.stdout, /Efemero/);
    assert.match(result.stdout, /Key Value/);
    assert.match(result.stdout, /Cache/);
    assert.match(result.stdout, /Queue/);
    assert.deepEqual(
      requests.map((request) => request.url).sort(),
      ['/v1/managed-services/catalog', '/v1/project/database/plans', '/v1/project/job/plans', '/v1/project/plans', '/v1/project/storage/plans'].sort(),
    );
  });
});

test('plans --json includes Scheduled Jobs in the default grouped payload', async () => {
  await withPlansCatalogServer(async (req, res) => {
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--json'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.deepEqual(payload.job, JOB_PLAN_CATALOG);
  });
});

test('plans formats HTTP catalog prices from centavos to BRL', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/plans');
    jsonResponse(res, 200, { status: 'success', data: HTTP_PLAN_CATALOG });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'http'], { apiBase, configDir, envApiKey: apiKey });

    assert.equal(result.code, 0, result.stderr);
    const premiumPlusRow = result.stdout.split('\n').find((line) => line.includes('premium_plus'));
    assert.ok(premiumPlusRow);
    assert.match(premiumPlusRow, /R\$[\s\u00a0]*0,04/);
    assert.match(premiumPlusRow, /R\$[\s\u00a0]*0,40/);
    assert.match(premiumPlusRow, /R\$[\s\u00a0]*4,00/);
  });
});

test('plans converts storage catalog prices from cents to BRL', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/storage/plans');
    jsonResponse(res, 200, { status: 'success', data: STORAGE_PLAN_CATALOG });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'storage'], { apiBase, configDir, envApiKey: apiKey });

    assert.equal(result.code, 0, result.stderr);
    const persistentRow = result.stdout.split('\n').find((line) => line.includes('Persistente'));
    assert.ok(persistentRow);
    assert.match(persistentRow, /R\$[\s\u00a0]*0,000611/);
    assert.match(persistentRow, /R\$[\s\u00a0]*0,44/);
    assert.match(persistentRow, /R\$[\s\u00a0]*4,84/);
  });
});

test('plans --type valkey and database show hourly, monthly and yearly prices', async () => {
  await withCliServer(async (req, res) => {
    jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'valkey'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Hora[\s\S]*Mes[\s\S]*Ano/);
  });
  await withPlansCatalogServer(null, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'database'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Hora[\s\S]*Mes[\s\S]*Ano/);
  });
});

test('plans --type groups match the product: http, database, analytics, jobs, queue and cache', async () => {
  const scenarios = [
    { type: 'database', expected: [/Bancos de dados/, /db-basic/, /Key Value/], absent: [/analytics-starter/, /cache-free/, /queue-free/] },
    { type: 'analytics', expected: [/Analytics/, /analytics-starter/], absent: [/db-basic/, /Key Value/] },
    { type: 'jobs', expected: [/Jobs agendados/], absent: [/db-basic/] },
    { type: 'queue', expected: [/Queue/, /queue-free/], absent: [/db-basic/, /cache-free/] },
    { type: 'cache', expected: [/Cache/, /cache-free/], absent: [/db-basic/, /queue-free/] },
  ];
  for (const scenario of scenarios) {
    await withPlansCatalogServer(null, async ({ apiBase, configDir }) => {
      const result = await runCli(['plans', '--type', scenario.type], { apiBase, configDir, envApiKey: null });
      assert.equal(result.code, 0, `${scenario.type}\n${result.stderr}`);
      for (const pattern of scenario.expected) assert.match(result.stdout, pattern, scenario.type);
      for (const pattern of scenario.absent) assert.doesNotMatch(result.stdout, pattern, scenario.type);
    });
  }
  await withPlansCatalogServer(null, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'redis'], { apiBase, configDir, envApiKey: null });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /all, http, database, analytics, jobs, queue, cache ou storage/);
  });
});

test('plans --type valkey and profile aliases use the managed services catalog', async () => {
  const scenarios = [
    { type: 'valkey', expectedProfile: null, expectedText: /Key Value/ },
    { type: 'key-value', expectedProfile: 'key_value', expectedText: /db-free/ },
    { type: 'cache', expectedProfile: 'cache', expectedText: /cache-free/ },
    { type: 'queue', expectedProfile: 'queue', expectedText: /queue-free/ },
  ];

  for (const scenario of scenarios) {
    await withCliServer(async (req, res) => {
      assert.equal(req.method, 'GET');
      assert.equal(req.url, '/v1/managed-services/catalog');
      assert.equal(req.headers.authorization, undefined);
      jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
    }, async ({ apiBase, configDir, requests }) => {
      const result = await runCli(['plans', '--type', scenario.type], { apiBase, configDir, envApiKey: null });

      assert.equal(result.code, 0, `${scenario.type}\n${result.stderr}`);
      assert.match(result.stdout, scenario.expectedText);
      assert.match(result.stdout, /0\.25 vCPU \/ 256 MB/);
      assert.doesNotMatch(result.stdout, /250m|256Mi/);
      assert.deepEqual(requests.map((request) => request.url), ['/v1/managed-services/catalog']);
      if (scenario.expectedProfile) {
        const otherProfiles = ['key_value', 'cache', 'queue'].filter((profile) => profile !== scenario.expectedProfile);
        for (const profile of otherProfiles) assert.doesNotMatch(result.stdout, new RegExp(profile));
      }
    });
  }
});

test('plans --type key-value shows catalog prices in reais from cents, like the database plans', async () => {
  const catalog = {
    ...VALKEY_CATALOG,
    plans: [{ ...VALKEY_CATALOG.plans[0], id: 'db-starter', prices: { hourly: 1.8, monthly: 1190, yearly: 13090 } }],
  };
  await withCliServer(async (req, res) => {
    jsonResponse(res, 200, { status: 'success', data: catalog });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'key-value'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /R\$\s?0,02/);
    assert.match(result.stdout, /R\$\s?11,90/);
    assert.match(result.stdout, /R\$\s?130,90/);
    assert.doesNotMatch(result.stdout, /1\.190,00|13\.090,00|R\$\s?1,80/);
  });
});

test('plans --type valkey --json returns the live catalog without requiring authentication', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/managed-services/catalog');
    assert.equal(req.headers.authorization, undefined);
    jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'valkey', '--json'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.deepEqual(payload.http, []);
    assert.deepEqual(payload.database, []);
    assert.deepEqual(payload.storage, []);
    assert.deepEqual(payload.valkey, VALKEY_CATALOG);
  });
});

test('plans fails clearly when the Valkey catalog is malformed', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/managed-services/catalog');
    jsonResponse(res, 200, { status: 'success', data: { engine: 'valkey' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'valkey'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Falha ao carregar|catalogo.*Valkey|catalogo.*serviço/i);
  });
});

test('plans --type filters the requested catalog and aliases database types', async () => {
  const scenarios = [
    { type: 'http', expectedPath: '/v1/project/plans', unexpected: ['/v1/project/database/plans', '/v1/project/storage/plans'], expectedText: /HTTP/ },
    { type: 'database', expectedPath: ['/v1/project/database/plans', '/v1/managed-services/catalog'], unexpected: ['/v1/project/plans', '/v1/project/storage/plans'], expectedText: /Bancos de dados \(PostgreSQL e MariaDB\)/ },
    { type: 'db', expectedPath: ['/v1/project/database/plans', '/v1/managed-services/catalog'], unexpected: ['/v1/project/plans', '/v1/project/storage/plans'], expectedText: /Bancos de dados \(PostgreSQL e MariaDB\)/ },
    { type: 'postgresql', expectedPath: ['/v1/project/database/plans', '/v1/managed-services/catalog'], unexpected: ['/v1/project/plans', '/v1/project/storage/plans'], expectedText: /Bancos de dados \(PostgreSQL e MariaDB\)/ },
    { type: 'mariadb', expectedPath: ['/v1/project/database/plans', '/v1/managed-services/catalog'], unexpected: ['/v1/project/plans', '/v1/project/storage/plans'], expectedText: /Bancos de dados \(PostgreSQL e MariaDB\)/ },
    { type: 'storage', expectedPath: '/v1/project/storage/plans', unexpected: ['/v1/project/plans', '/v1/project/database/plans'], expectedText: /Armazenamento/ },
  ];

  for (const scenario of scenarios) {
    await withCliServer(async (req, res) => {
      assert.equal(req.headers.authorization, undefined);
      if (req.method === 'GET' && req.url === '/v1/project/plans') {
        jsonResponse(res, 200, { status: 'success', data: HTTP_PLAN_CATALOG });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/project/database/plans') {
        jsonResponse(res, 200, { status: 'success', data: DATABASE_PLAN_CATALOG });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/project/storage/plans') {
        jsonResponse(res, 200, { status: 'success', data: STORAGE_PLAN_CATALOG });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
        jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
        return;
      }
      jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
    }, async ({ apiBase, configDir, requests }) => {
      const result = await runCli(['plans', '--type', scenario.type], { apiBase, configDir, envApiKey: null });

      assert.equal(result.code, 0, `${scenario.type}\n${result.stderr}`);
      assert.match(result.stdout, scenario.expectedText);
      assert.deepEqual(
        requests.map((request) => request.url).sort(),
        [scenario.expectedPath].flat().sort(),
        `${scenario.type}\n${requests.map((request) => request.url).join('\n')}`,
      );
      for (const path of scenario.unexpected) {
        assert.doesNotMatch(result.stdout, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      }
    });
  }
});

test('plans --json returns a stable grouped payload', async () => {
  await withPlansCatalogServer(async (req, res) => {
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'storage', '--json'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.deepEqual(payload.http, []);
    assert.deepEqual(payload.database, []);
    assert.deepEqual(payload.storage, STORAGE_PLAN_CATALOG);
  });
});

test('plans fails clearly on invalid type', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['plans', '--type', 'redis'], { configDir, envApiKey: null });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Tipo de catalogo invalido/);
    assert.match(result.stderr, /all, http, database, analytics, jobs, queue, cache ou storage/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('plans fails instead of printing partial data when one requested catalog fails', async () => {
  await withCliServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/project/plans') {
      jsonResponse(res, 200, { status: 'success', data: HTTP_PLAN_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/database/plans') {
      jsonResponse(res, 500, { status: 'failed', message: 'database catalog unavailable' });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/storage/plans') {
      jsonResponse(res, 200, { status: 'success', data: STORAGE_PLAN_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/job/plans') {
      jsonResponse(res, 200, { status: 'success', data: JOB_PLAN_CATALOG });
      return;
    }

    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /database catalog unavailable/);
    assert.equal(result.stdout, '');
  });
});

test('staging autoscaling regression refuses production and requires explicit mutation opt-in', async () => {
  const missingTarget = await runNodeScript(stagingAutoscalingScriptPath, {
    ZENIFRA_API_KEY_STG: 'znf_test_only',
    ZENIFRA_API_URL_STG: '',
    ZENIFRA_API_URL: '',
    ZENIFRA_STAGING_ALLOW_MUTATIONS: '0',
  });
  assert.notEqual(missingTarget.code, 0);
  assert.match(missingTarget.stderr, /Missing explicit test API URL/);
  assert.equal(missingTarget.stdout, '');

  const missingOptIn = await runNodeScript(stagingAutoscalingScriptPath, {
    ZENIFRA_API_KEY_STG: 'znf_test_only',
    ZENIFRA_API_URL_STG: 'http://127.0.0.1:1/v1',
    ZENIFRA_STAGING_ALLOW_MUTATIONS: '0',
  });
  assert.notEqual(missingOptIn.code, 0);
  assert.match(missingOptIn.stderr, /ZENIFRA_STAGING_ALLOW_MUTATIONS=1/);

  const production = await runNodeScript(stagingAutoscalingScriptPath, {
    ZENIFRA_API_KEY_STG: 'znf_test_only',
    ZENIFRA_API_URL_STG: 'https://api.zenifra.com/v1',
    ZENIFRA_STAGING_ALLOW_MUTATIONS: '1',
  });
  assert.notEqual(production.code, 0);
  assert.match(production.stderr, /Refusing mutating regression against non-staging host: api\.zenifra\.com/);
  assert.equal(missingOptIn.stdout, '');
  assert.equal(production.stdout, '');
});

async function withWizardCatalogServer(postHandler, callback, { httpPlans = HTTP_PLAN_CATALOG } = {}) {
  return withCliServer(async (req, res) => {
    assertApiKeyAuth(req);

    if (req.method === 'GET' && req.url === '/v1/project/plans') {
      jsonResponse(res, 200, { status: 'success', data: httpPlans });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/projects/available') {
      jsonResponse(res, 200, { status: 'success', data: AVAILABLE_INSTANCES });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/database/plans') {
      jsonResponse(res, 200, { status: 'success', data: DATABASE_PLAN_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
      jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/git/runtime-catalog') {
      jsonResponse(res, 200, { status: 'success', data: GIT_RUNTIME_CATALOG });
      return;
    }

    await postHandler(req, res);
  }, callback);
}

function assertApiKeyAuth(req) {
  assert.equal(req.headers.authorization, `Bearer ${apiKey}`);
  assert.equal(req.headers['x-organization-id'], undefined);
}

test('legacy session is auto-migrated into the default profile', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer legacy_key_123');
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project?type=http&page=1&limit=15');
    jsonResponse(res, 200, { status: 'success', data: { projects: [], pagination: { page: 1, limit: 15, total: 0, pages: 0 } } });
  }, async ({ apiBase, configDir }) => {
    await writeFile(join(configDir, 'session.json'), `${JSON.stringify({
      apiKey: 'legacy_key_123',
      apiBaseUrl: apiBase,
      updatedAt: '2026-05-31T00:00:00.000Z',
    }, null, 2)}\n`, 'utf8');

    const result = await runCli(['projects', '--type', 'http'], { apiBase, configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.activeProfile, 'default');
    assert.equal(profiles.profiles.default.apiKey, 'legacy_key_123');
    assert.equal(profiles.profiles.default.apiBaseUrl, apiBase);
    await assert.rejects(stat(join(configDir, 'session.json')), { code: 'ENOENT' });
  });
});

test('builds logs reads a build log snapshot', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      gitProvidersApiV1Response(res);
      return;
    }
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_123/builds/build_123/logs?cursor=7&limit=25');
    jsonResponse(res, 200, {
      status: 'success',
      message: 'build logs retrieved successfully',
      data: {
        logs: [
          {
            sequence: 1,
            timestamp: '2026-06-03T12:00:00.000Z',
            level: 'info',
            step: 'install',
            message: 'added 512 packages',
            final: false,
          },
          {
            sequence: 2,
            timestamp: '2026-06-03T12:00:05.000Z',
            level: 'info',
            step: 'build',
            message: 'build completed',
            final: true,
          },
        ],
        next_cursor: 2,
        status: 'success',
        finished: true,
        truncated: false,
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['builds', 'logs', '--project', 'proj_123', '--build', 'build_123', '--cursor', '7', '--limit', '25'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /\[2026-06-03T12:00:00.000Z] install: added 512 packages/);
    assert.match(result.stdout, /\[2026-06-03T12:00:05.000Z] build: build completed/);
  });
});

test('deploy watch streams build logs until the build succeeds', async () => {
  let logPollCount = 0;

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      gitProvidersApiV1Response(res);
      return;
    }
    assert.equal(req.method, 'GET');

    if (req.url === '/v1/project/proj_123/builds/build_123/logs?cursor=0&limit=200') {
      logPollCount += 1;
      jsonResponse(res, 200, {
        status: 'success',
        message: 'build logs retrieved successfully',
        data: {
          logs: [
            {
              sequence: 1,
              timestamp: '2026-06-03T12:00:00.000Z',
              level: 'info',
              step: 'install',
              message: 'npm ci',
              final: false,
            },
          ],
          next_cursor: 1,
          status: 'running',
          finished: false,
          truncated: false,
        },
      });
      return;
    }

    if (req.url === '/v1/project/proj_123/builds/build_123/logs?cursor=1&limit=200') {
      logPollCount += 1;
      jsonResponse(res, 200, {
        status: 'success',
        message: 'build logs retrieved successfully',
        data: {
          logs: [
            {
              sequence: 2,
              timestamp: '2026-06-03T12:00:03.000Z',
              level: 'info',
              step: 'build',
              message: 'vite build',
              final: false,
            },
            {
              sequence: 3,
              timestamp: '2026-06-03T12:00:06.000Z',
              level: 'info',
              step: 'build',
              message: 'GitHub build and deployment completed successfully',
              final: true,
            },
          ],
          next_cursor: 3,
          status: 'success',
          finished: true,
          truncated: false,
        },
      });
      return;
    }

    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['deploy', 'watch', '--project', 'proj_123', '--build', 'build_123', '--interval', '0.1'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(logPollCount, 2);
    assert.match(result.stdout, /\[2026-06-03T12:00:00.000Z] install: npm ci/);
    assert.match(result.stdout, /\[2026-06-03T12:00:03.000Z] build: vite build/);
    assert.match(result.stdout, /\[2026-06-03T12:00:06.000Z] build: GitHub build and deployment completed successfully/);
  });
});

test('projects command lists Valkey projects with the public type filter', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project?type=valkey&page=1&limit=15');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        projects: [{ id: 'proj_valkey', name: 'cache-main', status: 'running', plan: 'cache-free', type_project: 'valkey' }],
        pagination: { page: 1, pages: 1, total: 1 },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['projects', '--type', 'valkey'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /proj_valkey/);
    assert.match(result.stdout, /valkey/);
  });
});

test('project info shows Valkey product fields without HTTP-only labels', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_valkey');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        id: 'proj_valkey',
        name: 'cache-main',
        status: 'running',
        type_project: 'valkey',
        plan: 'cache-free',
        managed_service: {
          engine: 'valkey',
          profile: 'cache',
          version: '9.1.1',
          topology: { persistent: false },
        },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['project', 'info', '--project', 'proj_valkey'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Perfil: cache/);
    assert.match(result.stdout, /Versao: 9\.1\.1/);
    assert.match(result.stdout, /Persistente: nao/);
    assert.doesNotMatch(result.stdout, /URL:|Imagem:|Exposicao:/);
  });
});

test('project info json masks environment and credential values', async () => {
  const backendProject = {
    id: 'proj_passthrough',
    name: 'api-web',
    status: 'running',
    envs: [{ name: 'EXAMPLE', value: 'example-value' }],
    additional_info: { envs: [{ name: 'SECOND_EXAMPLE', value: 'second-example-value' }] },
    api_key: 'example-key',
    connection_string: 'example-connection',
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_passthrough');
    jsonResponse(res, 200, { status: 'success', data: backendProject });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['project', 'info', '--project', 'proj_passthrough', '--json'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      ...backendProject,
      envs: [{ name: 'EXAMPLE', value: '********' }],
      additional_info: { envs: [{ name: 'SECOND_EXAMPLE', value: '********' }] },
      api_key: '********',
      connection_string: '********',
    });
  });
});

test('projects command requests paginated project lists and prints pagination summary', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${apiKey}`);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project?type=http&page=2&limit=15');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        projects: [
          {
            id: '507f1f77bcf86cd799439012',
            name: 'api-web',
            status: 'running',
            plan: 'free',
            type_project: 'http',
          },
        ],
        pagination: { page: 2, limit: 15, total: 31, pages: 3 },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['projects', '--type', 'http', '--page', '2', '--limit', '15'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /api-web/);
    assert.match(result.stdout, /Pagina 2 de 3 \(31 projeto\(s\)\)/);
  });
});

test('profile list and show expose the active profile with masked credentials', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'prod',
      profiles: {
        prod: {
          name: 'prod',
          description: 'Producao',
          authMode: 'api_key',
          apiBaseUrl: 'https://api.zenifra.com/v1',
          apiKey,
        },
        staging: {
          name: 'staging',
          description: 'Homologacao',
          authMode: 'access_token',
          apiBaseUrl: 'https://api.example.test/v1',
          accessToken: 'token_staging',
          selectedOrganizationId: 'org_stg',
        },
      },
    });

    const list = await runCli(['profile', 'list'], { configDir, envApiKey: null });
    const show = await runCli(['profile', 'show'], { configDir, envApiKey: null });

    assert.equal(list.code, 0, list.stderr);
    assert.match(list.stdout, /prod\s+api_key\s+https:\/\/api\.zenifra\.com\/v1\s+yes/);
    assert.match(list.stdout, /staging\s+access_token\s+https:\/\/api\.example\.test\/v1\s+no/);
    assert.equal(show.code, 0, show.stderr);
    assert.match(show.stdout, /Nome: prod/);
    assert.match(show.stdout, /API key: znf_0123\.\.\.FGHI/);
    assert.doesNotMatch(show.stdout, new RegExp(apiKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('auth api-key with --profile creates and activates the target profile', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['auth', 'api-key', '--profile', 'staging', '--api-base', 'https://api.example.test/v1', '--key', apiKey], {
      configDir,
      envApiKey: null,
    });

    assert.equal(result.code, 0, result.stderr);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.activeProfile, 'staging');
    assert.equal(profiles.profiles.staging.apiBaseUrl, 'https://api.example.test/v1');
    assert.equal(profiles.profiles.staging.apiKey, apiKey);
    assert.equal(profiles.profiles.staging.selectedOrganizationId, undefined);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('auth api-key --profile keeps the active profile used by automations unless --activate', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'prod',
      profiles: { prod: { name: 'prod', apiBaseUrl: 'https://api.zenifra.com/v1', authMode: 'api_key', apiKey: 'prod_key' } },
    });
    const kept = await runCli(['auth', 'api-key', '--profile', 'staging', '--key', apiKey], { configDir, envApiKey: null });
    assert.equal(kept.code, 0, kept.stderr);
    assert.match(kept.stdout, /Perfil "staging" salvo\. O perfil ativo continua "prod".*--profile staging, ZENIFRA_PROFILE=staging ou "zenifra profile use staging"/);
    let profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.activeProfile, 'prod');
    assert.equal(profiles.profiles.staging.apiKey, apiKey);
    assert.equal(profiles.profiles.prod.apiKey, 'prod_key');

    const activated = await runCli(['auth', 'api-key', '--profile', 'staging', '--key', apiKey, '--activate'], { configDir, envApiKey: null });
    assert.equal(activated.code, 0, activated.stderr);
    assert.doesNotMatch(activated.stdout, /continua/);
    profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.activeProfile, 'staging');
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('--profile and ZENIFRA_PROFILE run one command with another profile without switching the active one', async () => {
  const seen = [];
  await withCliServer(async (req, res) => {
    seen.push(req.headers.authorization);
    jsonResponse(res, 200, { status: 'success', data: { projects: [], pagination: { page: 1, limit: 15, total: 0, pages: 0 } } });
  }, async ({ apiBase, configDir }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'one',
      profiles: {
        one: { name: 'one', apiBaseUrl: apiBase, authMode: 'api_key', apiKey: 'key_one' },
        two: { name: 'two', apiBaseUrl: apiBase, authMode: 'api_key', apiKey: 'key_two' },
      },
    });
    const flag = await runCli(['projects', '--profile', 'two'], { apiBase, configDir, envApiKey: null });
    const env = await runCli(['projects'], { apiBase, configDir, envApiKey: null, extraEnv: { ZENIFRA_PROFILE: 'two' } });
    const active = await runCli(['projects'], { apiBase, configDir, envApiKey: null });
    for (const result of [flag, env, active]) assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(seen, ['Bearer key_two', 'Bearer key_two', 'Bearer key_one']);
    const whoami = await runCli(['whoami', '--json'], { apiBase, configDir, envApiKey: null, extraEnv: { ZENIFRA_PROFILE: 'two' } });
    assert.equal(JSON.parse(whoami.stdout).profile, 'two');
    const missing = await runCli(['projects', '--profile', 'nope'], { apiBase, configDir, envApiKey: null });
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /Perfil nao encontrado: nope \(--profile\)/);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.activeProfile, 'one');
  });
});

function loginServerHandler(organizations, calls = []) {
  return async (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.method === 'PATCH' && req.url === '/v1/authentication') return jsonResponse(res, 200, { status: 'success', data: { token: 'fresh_user_token' } });
    if (req.method === 'GET' && req.url === '/v1/organizations') {
      assert.equal(req.headers.authorization, 'Bearer fresh_user_token');
      return jsonResponse(res, 200, { status: 'success', data: organizations });
    }
    jsonResponse(res, 404, { status: 'failed', message: 'not found' });
  };
}
const LOGIN_ARGS = ['auth', 'login', '--email', 'pessoa-de-teste', '--password', 'fixture-pass'];
const TWO_ORGS = [{ id: 'org_1', name: 'Pessoal' }, { id: 'org_2', name: 'Empresa' }];

test('auth login without a terminal and without --org saves the session and lists the organizations to choose', async () => {
  await withCliServer(loginServerHandler(TWO_ORGS), async ({ apiBase, configDir }) => {
    const result = await runCli(LOGIN_ARGS, { apiBase, configDir, envApiKey: null, stdin: '' });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Login realizado com sucesso\./);
    assert.doesNotMatch(result.stderr, /Organizacao invalida/);
    assert.match(result.stderr, /Login salvo\. Este usuario tem 2 organizacoes e nenhuma foi escolhida.*"zenifra org set --org <id>"/);
    assert.match(result.stderr, /org_1\s+Pessoal\n\s+org_2\s+Empresa/);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.profiles.default.accessToken, 'fresh_user_token');
    assert.equal(profiles.profiles.default.selectedOrganizationId, undefined);
  });
});

test('auth login --org selects the organization, and a single organization is chosen alone', async () => {
  await withCliServer(loginServerHandler(TWO_ORGS), async ({ apiBase, configDir }) => {
    const result = await runCli([...LOGIN_ARGS, '--org', 'org_2'], { apiBase, configDir, envApiKey: null, stdin: '' });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Organizacao ativa: org_2/);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.profiles.default.selectedOrganizationId, 'org_2');

    const unknown = await runCli([...LOGIN_ARGS, '--org', 'org_9'], { apiBase, configDir, envApiKey: null, stdin: '' });
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /Login salvo, mas a organizacao org_9 nao esta disponivel para este usuario.*\n\s+org_1\s+Pessoal/);
  });
  await withCliServer(loginServerHandler([TWO_ORGS[0]]), async ({ apiBase, configDir }) => {
    const result = await runCli(LOGIN_ARGS, { apiBase, configDir, envApiKey: null, stdin: '' });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Organizacao ativa: org_1/);
  });
});

test('commands without a terminal explain how to pick the organization instead of "Organizacao invalida"', async () => {
  await withCliServer(loginServerHandler(TWO_ORGS), async ({ apiBase, configDir }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'default',
      profiles: { default: { name: 'default', apiBaseUrl: apiBase, authMode: 'access_token', accessToken: 'fresh_user_token' } },
    });
    const result = await runCli(['vm', 'list'], { apiBase, configDir, envApiKey: null, stdin: '' });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Nenhuma organizacao escolhida\. Escolha uma com "zenifra org set --org <id>" ou use --org <id> no comando:\n\s+org_1\s+Pessoal/);
  });
});

test('profile use switches the active profile used by existing commands', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer key_two');
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project?page=1&limit=15');
    jsonResponse(res, 200, { status: 'success', data: { projects: [], pagination: { page: 1, limit: 15, total: 0, pages: 0 } } });
  }, async ({ apiBase, configDir }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'one',
      profiles: {
        one: { name: 'one', apiBaseUrl: apiBase, authMode: 'api_key', apiKey: 'key_one' },
        two: { name: 'two', apiBaseUrl: apiBase, authMode: 'api_key', apiKey: 'key_two' },
      },
    });

    const useResult = await runCli(['profile', 'use', 'two'], { apiBase, configDir, envApiKey: null });
    const projects = await runCli(['projects'], { apiBase, configDir, envApiKey: null });

    assert.equal(useResult.code, 0, useResult.stderr);
    assert.equal(projects.code, 0, projects.stderr);
    assert.match(useResult.stdout, /Perfil ativo: two/);
  });
});

test('environment overrides win over the active profile without mutating profiles.json', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer env_key_override');
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project?page=1&limit=15');
    jsonResponse(res, 200, { status: 'success', data: { projects: [], pagination: { page: 1, limit: 15, total: 0, pages: 0 } } });
  }, async ({ apiBase, configDir }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'prod',
      profiles: {
        prod: { name: 'prod', apiBaseUrl: 'https://api.zenifra.com/v1', authMode: 'api_key', apiKey: 'persisted_key' },
      },
    });

    const result = await runCli(['projects'], {
      apiBase,
      configDir,
      envApiKey: 'env_key_override',
      extraEnv: { ZENIFRA_API_URL: apiBase },
    });

    assert.equal(result.code, 0, result.stderr);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.profiles.prod.apiKey, 'persisted_key');
    assert.equal(profiles.profiles.prod.apiBaseUrl, 'https://api.zenifra.com/v1');
  });
});

test('auth logout clears only the target profile authentication', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'prod',
      profiles: {
        prod: { name: 'prod', description: 'Producao', apiBaseUrl: 'https://api.zenifra.com/v1', authMode: 'api_key', apiKey },
        staging: { name: 'staging', description: 'Homologacao', apiBaseUrl: 'https://api.example.test/v1', authMode: 'access_token', accessToken: 'token_1', selectedOrganizationId: 'org_1' },
      },
    });

    const result = await runCli(['auth', 'logout', '--profile', 'staging'], { configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.match(result.stdout, /Autenticacao removida do perfil staging/);
    assert.equal(profiles.profiles.staging.accessToken, undefined);
    assert.equal(profiles.profiles.staging.apiKey, undefined);
    assert.equal(profiles.profiles.staging.selectedOrganizationId, undefined);
    assert.equal(profiles.profiles.staging.description, 'Homologacao');
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('auth logout --revoke revokes the user session before clearing local authentication', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'DELETE');
    assert.equal(req.url, '/v1/authentication');
    assert.equal(req.headers.authorization, 'Bearer user_token_1');
    assert.equal(req.headers['x-organization-id'], undefined);
    jsonResponse(res, 200, { status: 'success', message: 'logout with success' });
  }, async ({ apiBase, configDir }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'default',
      profiles: {
        default: {
          name: 'default',
          apiBaseUrl: apiBase,
          authMode: 'access_token',
          accessToken: 'user_token_1',
          selectedOrganizationId: 'org_1',
        },
      },
    });

    const result = await runCli(['auth', 'logout', '--revoke'], {
      apiBase,
      configDir,
      envApiKey: 'environment_key_must_not_override_user_token',
    });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /sessoes de usuario revogadas/);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.profiles.default.accessToken, undefined);
    assert.equal(profiles.profiles.default.selectedOrganizationId, undefined);
  });
});

test('auth logout --revoke rejects API-key profiles without clearing them', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'default',
      profiles: {
        default: { name: 'default', apiBaseUrl: 'https://api.zenifra.com/v1', authMode: 'api_key', apiKey },
      },
    });

    const result = await runCli(['auth', 'logout', '--revoke'], { configDir, envApiKey: null });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /API keys devem ser revogadas na organizacao/);
    const profiles = JSON.parse(await readFile(join(configDir, 'profiles.json'), 'utf8'));
    assert.equal(profiles.profiles.default.apiKey, apiKey);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('profile remove rejects deleting the active profile', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'prod',
      profiles: {
        prod: { name: 'prod', apiBaseUrl: 'https://api.zenifra.com/v1', authMode: 'api_key', apiKey },
      },
    });

    const result = await runCli(['profile', 'remove', 'prod'], { configDir, envApiKey: null });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Nao e permitido remover o perfil ativo/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('project env add reads current envs, sends the full updated list, and does not print secret values', async () => {
  let patchedBody;

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);

    if (req.method === 'GET' && req.url === '/v1/project/proj_1/envs') {
      jsonResponse(res, 200, {
        status: 'success',
        data: [{ name: 'EXISTING', value: 'old-value' }],
      });
      return;
    }

    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/envs') {
      patchedBody = await readJson(req);
      jsonResponse(res, 200, { status: 'success', message: 'updated with success' });
      return;
    }

    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'env', 'add',
      '--project', 'proj_1',
      '--name', 'NEW_SECRET',
      '--value', 'super-secret',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(patchedBody, {
      envs: [
        { name: 'EXISTING', value: 'old-value' },
        { name: 'NEW_SECRET', value: 'super-secret' },
      ],
    });
    assert.match(result.stdout, /NEW_SECRET/);
    assert.doesNotMatch(result.stdout, /super-secret/);
  });
});

test('project metrics uses API-key auth without organization header and preserves query flags', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics?instance=web-1');
    jsonResponse(res, 200, {
      status: 'success',
      data: { type: 'application', instance: 'web-1', cpu: 0.2, memory: 64 },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics',
      '--project', 'proj_1',
      '--instance', 'web-1',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).instance, 'web-1');
  });
});

test('project metrics reports missing access with a user-facing message', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics?instance=instance-1');
    jsonResponse(res, 402, { status: 'failed', message: 'plan dont support metrics' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics',
      '--project', 'proj_1',
      '--instance', 'instance-1',
    ], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Este projeto nao possui acesso a metricas/);
    assert.doesNotMatch(result.stderr, /plan dont support metrics/);
  });
});

const lifecycleRefusals = [
  [409, 'PROJECT_STATE_CONFLICT', 'Esta acao nao esta disponivel no estado atual do projeto.'],
  [409, 'PROJECT_OPERATION_IN_PROGRESS', 'Outra operacao esta em andamento neste projeto. Tente novamente em instantes.'],
  [402, 'ORGANIZATION_BILLING_BLOCKED', 'A organizacao tem pagamentos pendentes. Regularize para aumentar o uso.'],
  [422, 'PROJECT_OPERATION_NOT_SUPPORTED', 'Esta acao nao esta disponivel para este tipo de projeto.'],
  [409, 'PROJECT_PLAN_ALREADY_SELECTED', 'O projeto ja usa este plano.'],
  [409, 'SOME_UNKNOWN_CODE', 'Projeto bloqueado por regra desconhecida'],
];

for (const [status, code, expected] of lifecycleRefusals) {
  test(`project instances set prints the public message for ${code}`, async () => {
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      assert.equal(req.method, 'PATCH');
      assert.equal(req.url, '/v1/project/proj_1/instances');
      jsonResponse(res, status, { status: 'failed', code, message: 'Projeto bloqueado por regra desconhecida' });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'project', 'instances', 'set',
        '--project', 'proj_1',
        '--count', '3',
      ], { apiBase, configDir });

      assert.equal(result.code, 1);
      assert.ok(result.stderr.includes(expected), result.stderr);
    });
  });
}

const stateRefusals = [
  ['resume', 'running', 'The project is already running, so no action is needed.', 'O projeto ja esta em execucao. Nada precisa ser feito.'],
  ['stop', 'stopped', 'The project is already stopped, so no action is needed.', 'O projeto ja esta parado. Nada precisa ser feito.'],
  ['resume', 'failed', 'raw', 'Veja os logs com "zenifra project logs"'],
];

for (const [action, projectStatus, apiMessage, expected] of stateRefusals) {
  test(`project ${action} on a ${projectStatus} project says the state and what to do`, async () => {
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      assert.equal(req.url, `/v1/project/proj_1/${action}`);
      jsonResponse(res, 409, { status: 'failed', code: 'PROJECT_STATE_CONFLICT', message: apiMessage, project_status: projectStatus });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli(['project', action, '--project', 'proj_1'], { apiBase, configDir });

      assert.equal(result.code, 1);
      assert.ok(result.stderr.includes(expected), result.stderr);
    });
  });
}

test('project metrics renders native Valkey cache metrics for humans', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics?instance=instance-1');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        instance: 'instance-1',
        type: 'valkey',
        cpu: 0.25,
        memory: 134217728,
        observed_at: '2026-08-28T12:00:00.000Z',
        availability: 'available',
        valkey: {
          schema_version: 1,
          profile: 'cache',
          availability: 'available',
          memory: {
            used_bytes: 104857600,
            peak_bytes: 125829120,
            limit_bytes: 536870912,
            fragmentation_ratio: 1.02,
          },
          clients: { connected: 12, blocked: 0 },
          activity: {
            operations_per_second: 240,
            input_bytes_per_second: 1048576,
            output_bytes_per_second: 2097152,
          },
          keys: { expired_total: 120, evicted_total: 3 },
          uptime_seconds: 86400,
          cache: { hits_total: 3900, misses_total: 100, hit_ratio: 0.975 },
          reliability: {
            replication: {
              status: 'not_applicable',
              replicas_available: null,
              replicas_expected: 1,
              lag_seconds: null,
            },
            persistence: {
              enabled: true,
              status: 'healthy',
              last_success_at: '2026-08-28T11:59:55.000Z',
            },
          },
        },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics',
      '--project', 'proj_1',
      '--instance', 'instance-1',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Perfil\s+cache/);
    assert.match(result.stdout, /Disponibilidade\s+available/);
    assert.match(result.stdout, /Observado em\s+2026-08-28T12:00:00.000Z/);
    assert.match(result.stdout, /Memoria\s+128 MB/);
    assert.match(result.stdout, /Memoria usada\s+100 MB/);
    assert.match(result.stdout, /Clientes conectados\s+12/);
    assert.match(result.stdout, /Operacoes por segundo\s+240/);
    assert.match(result.stdout, /Hit ratio\s+97\.5%/);
    assert.match(result.stdout, /Persistencia\s+healthy/);
  });
});

test('project metrics preserves the native Valkey JSON contract', async () => {
  const snapshot = {
    instance: 'instance-1',
    type: 'valkey',
    cpu: 0.25,
    memory: 128,
    observed_at: '2026-08-28T12:00:00.000Z',
    availability: 'available',
    valkey: {
      schema_version: 1,
      profile: 'queue',
      availability: 'available',
      memory: { used_bytes: 1024, peak_bytes: 2048, limit_bytes: 4096, fragmentation_ratio: 1 },
      clients: { connected: 1, blocked: 0 },
      activity: { operations_per_second: 2, input_bytes_per_second: 3, output_bytes_per_second: 4 },
      keys: { expired_total: 5, evicted_total: 6 },
      uptime_seconds: 7,
      reliability: null,
    },
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics?instance=instance-1');
    jsonResponse(res, 200, { status: 'success', data: snapshot });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics',
      '--project', 'proj_1',
      '--instance', 'instance-1',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), snapshot);
  });
});

test('project metrics formats zero cache hit ratio without punctuation', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics?instance=instance-zero');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        instance: 'instance-zero',
        type: 'valkey',
        cpu: 0,
        memory: 1,
        availability: 'available',
        valkey: {
          schema_version: 1,
          profile: 'cache',
          availability: 'available',
          memory: { used_bytes: 0, peak_bytes: 0, limit_bytes: 0, fragmentation_ratio: 0 },
          clients: { connected: 0, blocked: 0 },
          activity: { operations_per_second: 0, input_bytes_per_second: 0, output_bytes_per_second: 0 },
          keys: { expired_total: 0, evicted_total: 0 },
          uptime_seconds: 0,
          cache: { hits_total: 0, misses_total: 0, hit_ratio: 0 },
          reliability: null,
        },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics',
      '--project', 'proj_1',
      '--instance', 'instance-zero',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Hit ratio\s+0%/);
    assert.doesNotMatch(result.stdout, /0\.%/);
  });
});

test('project metrics reports unavailable native Valkey snapshots without inventing values', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics?instance=instance-2');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        instance: 'instance-2',
        type: 'valkey',
        cpu: 0,
        memory: 64,
        observed_at: null,
        availability: 'unavailable',
        valkey: null,
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics',
      '--project', 'proj_1',
      '--instance', 'instance-2',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Disponibilidade\s+unavailable/);
    assert.match(result.stdout, /CPU\s+0/);
    assert.match(result.stdout, /Metricas do banco\s+indisponivel/);
    assert.doesNotMatch(result.stdout, /Memoria usada|Clientes conectados|Hit ratio/);
  });
});

test('project metrics renders native Valkey key-value inventory', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics?instance=instance-3');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        instance: 'instance-3',
        type: 'valkey',
        cpu: 0.1,
        memory: 64,
        availability: 'partial',
        valkey: {
          schema_version: 1,
          profile: 'key-value',
          availability: 'partial',
          memory: { used_bytes: null, peak_bytes: null, limit_bytes: null, fragmentation_ratio: null },
          clients: { connected: 0, blocked: 0 },
          activity: { operations_per_second: 0, input_bytes_per_second: 0, output_bytes_per_second: 0 },
          keys: { expired_total: 0, evicted_total: 0 },
          uptime_seconds: 10,
          key_value: { keys_total: 42, keys_with_expiration: 7 },
          reliability: null,
        },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics',
      '--project', 'proj_1',
      '--instance', 'instance-3',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Perfil\s+key-value/);
    assert.match(result.stdout, /Total de chaves\s+42/);
    assert.match(result.stdout, /Chaves com expiracao\s+7/);
    assert.match(result.stdout, /Clientes conectados\s+0/);
    assert.match(result.stdout, /Entrada\s+0 B\/s/);
  });
});

test('project metrics capabilities prints public access details', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics/capabilities');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        access: 'snapshot',
        groups: ['resources', 'capacity', 'clients', 'activity', 'key_lifecycle', 'profile', 'reliability'],
        refresh_seconds: 60,
        history: null,
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics', 'capabilities',
      '--project', 'proj_1',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Acesso\s+snapshot/);
    assert.match(result.stdout, /Atualizacao\s+60 s/);
    assert.match(result.stdout, /Grupos\s+resources, capacity, clients, activity, key_lifecycle, profile, reliability/);
    assert.match(result.stdout, /Historico\s+indisponivel/);
  });
});

test('project metrics capabilities preserves the public JSON contract for unavailable access', async () => {
  const capabilities = {
    access: 'none',
    groups: [],
    refresh_seconds: null,
    history: null,
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/metrics/capabilities');
    jsonResponse(res, 200, { status: 'success', data: capabilities });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'metrics', 'capabilities',
      '--project', 'proj_1',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), capabilities);
  });
});

test('project logs prints log snapshots from the logs endpoint', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_1/logs?instance=web-1');
    jsonResponse(res, 200, {
      status: 'success',
      data: 'server started\nrequest completed',
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'logs',
      '--project', 'proj_1',
      '--instance', 'web-1',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /server started/);
    assert.match(result.stdout, /request completed/);
  });
});

test('project autoscaling events lists paginated autoscaling history', async () => {
  const calls = [];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    calls.push({ method: req.method, url: req.url });

    if (req.method === 'GET' && req.url === '/v1/project/proj_1/autoscaling/events?direction=scale_up&from=2026-06-01T00%3A00%3A00.000Z&page=2&limit=10') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          events: [{
            id: 'event-1',
            direction: 'scale_up',
            previous_instances: 2,
            new_instances: 5,
            desired_instances: 5,
            trigger_metric: 'cpu',
            current_cpu_utilization_percent: 91,
            target_cpu_utilization_percent: 70,
            current_memory_utilization_percent: 62,
            target_memory_utilization_percent: 80,
            reason: 'increased_capacity',
            occurred_at: '2026-06-05T21:40:00.000Z',
          }],
          pagination: { page: 2, limit: 10, total: 11, total_pages: 2 },
        },
      });
      return;
    }

    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'autoscaling', 'events',
      '--project', 'proj_1',
      '--direction', 'scale_up',
      '--from', '2026-06-01T00:00:00.000Z',
      '--page', '2',
      '--limit', '10',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /aumento/);
    assert.match(result.stdout, /2 -> 5/);
    assert.match(result.stdout, /CPU 91%\/70%/);
    assert.match(result.stdout, /capacidade aumentada/);
    assert.doesNotMatch(result.stdout, /increased_capacity/);
    assert.doesNotMatch(result.stdout, /Kubernetes|HPA|kubernetes_/i);
    assert.match(result.stdout, /Pagina 2 de 2/);
    assert.deepEqual(calls, [
      { method: 'GET', url: '/v1/project/proj_1/autoscaling/events?direction=scale_up&from=2026-06-01T00%3A00%3A00.000Z&page=2&limit=10' },
    ]);
  });
});

test('project autoscaling events preserves public API values in json output', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.url, '/v1/project/proj_1/autoscaling/events?limit=1');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        events: [{ direction: 'scale_up', reason: 'increased_capacity' }],
        pagination: { page: 1, limit: 1, total: 1, total_pages: 1 },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'autoscaling', 'events',
      '--project', 'proj_1',
      '--limit', '1',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).events[0], {
      direction: 'scale_up',
      reason: 'increased_capacity',
    });
  });
});

test('project billing usage preserves filters, summaries and json contract', async () => {
  const calls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    calls.push(req.url);
    if (req.url === '/v1/project/proj_1/billing/hourly-usage?from=2026-06-01T00%3A00%3A00Z&to=2026-06-02T00%3A00%3A00Z&page=2&limit=20') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          hours: [{
            id: 'hour_1',
            hour_start: '2026-06-01T10:00:00.000Z',
            hour_end: '2026-06-01T11:00:00.000Z',
            currency: 'brl',
            compute_amount: 0.2,
            storage_amount: 0.1,
            total_amount: 0.3,
            compute_instance_hours: 2,
            storage_gb_hours: 1.5,
            status: 'closed',
          }],
          summary: { currency: 'brl', compute_amount: 0.2, storage_amount: 0.1, total_amount: 0.3 },
          pagination: { page: 2, limit: 20, total: 21, total_pages: 2 },
        },
      });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const usage = await runCli([
      'project', 'billing', 'usage',
      '--project', 'proj_1',
      '--from', '2026-06-01T00:00:00Z',
      '--to', '2026-06-02T00:00:00Z',
      '--page', '2',
      '--limit', '20',
    ], { apiBase, configDir });
    const usageJsonResult = await runCli([
      'project', 'billing', 'usage',
      '--project', 'proj_1',
      '--from', '2026-06-01T00:00:00Z',
      '--to', '2026-06-02T00:00:00Z',
      '--page', '2',
      '--limit', '20',
      '--json',
    ], { apiBase, configDir });
    assert.equal(usage.code, 0, usage.stderr);
    assert.match(usage.stdout, /1\.5 GB-h/);
    assert.match(usage.stdout, /Resumo: computacao R\$\s*0,20/);
    assert.match(usage.stdout, /Pagina 2 de 2 - 21 hora\(s\)/);
    assert.equal(usageJsonResult.code, 0, usageJsonResult.stderr);
    const usageJson = JSON.parse(usageJsonResult.stdout);
    assert.equal(usageJson.hours[0].compute_instance_hours, 2);
    assert.deepEqual(usageJson.summary, {
      currency: 'brl',
      compute_amount: 0.2,
      storage_amount: 0.1,
      total_amount: 0.3,
    });
    assert.deepEqual(calls, [
      '/v1/project/proj_1/billing/hourly-usage?from=2026-06-01T00%3A00%3A00Z&to=2026-06-02T00%3A00%3A00Z&page=2&limit=20',
      '/v1/project/proj_1/billing/hourly-usage?from=2026-06-01T00%3A00%3A00Z&to=2026-06-02T00%3A00%3A00Z&page=2&limit=20',
    ]);
  });
});

test('project billing usage validates dates and pagination before calling the API', async () => {
  const invalidCases = [
    [['project', 'billing', 'usage', '--project', 'proj_1', '--from', 'not-a-date'], /data ISO valida/],
    [['project', 'billing', 'usage', '--project', 'proj_1', '--from', '2026\/06\/01'], /data ISO valida/],
    [['project', 'billing', 'usage', '--project', 'proj_1', '--from', '123'], /data ISO valida/],
    [['project', 'billing', 'usage', '--project', 'proj_1', '--from', '2026-02-30'], /data ISO valida/],
    [['project', 'billing', 'usage', '--project', 'proj_1', '--from', '2026-06-02', '--to', '2026-06-01'], /--from anterior/],
    [['project', 'billing', 'usage', '--project', 'proj_1', '--limit', '51'], /--limit entre 1 e 50/],
  ];

  for (const [args, expected] of invalidCases) {
    const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
    try {
      const result = await runCli(args, { configDir });
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, expected);
    } finally {
      await rm(configDir, { recursive: true, force: true });
    }
  }
});

test('build polling options reject invalid numeric values before requesting logs', async () => {
  const invalidCases = [
    [['builds', 'logs', '--project', 'proj_1', '--build', 'build_1', '--cursor', '-1'], /--cursor.*maior ou igual a 0/],
    [['builds', 'logs', '--project', 'proj_1', '--build', 'build_1', '--limit', '501'], /--limit.*entre 1 e 500/],
    [['builds', 'logs', '--project', 'proj_1', '--build', 'build_1', '--follow', '--interval', '0'], /--interval.*maior ou igual a 0\.1/],
    [['deploy', 'watch', '--project', 'proj_1', '--build', 'build_1', '--timeout', 'abc'], /--timeout.*maior ou igual a 1/],
  ];

  for (const [args, expected] of invalidCases) {
    const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
    try {
      const result = await runCli(args, { configDir });
      assert.equal(result.code, 1, result.stderr);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, expected);
    } finally {
      await rm(configDir, { recursive: true, force: true });
    }
  }
});

test('project creation waits beyond thirty seconds without retrying the mutation', { timeout: 45000 }, async () => {
  let creations = 0;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
      jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
      return;
    }
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    assert.equal(req.headers['idempotency-key'], 'slow-create-test-001');
    await readJson(req);
    creations++;
    await new Promise(resolvePromise => setTimeout(resolvePromise, 31000));
    jsonResponse(res, 201, { status: 'success', data: { project_id: 'slow-project' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['create', 'project', '--name', 'slow-cache', '--plan', 'cache-free',
      '--payment-mode', 'hourly', '--idempotency-key', 'slow-create-test-001',
      '--config', JSON.stringify({ type_project: 'valkey', profile: 'cache', version: '9.1.1' }), '--json'],
    { apiBase, configDir, extraEnv: { ZENIFRA_HTTP_TIMEOUT_MS: undefined } });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).data.project_id, 'slow-project');
    assert.equal(creations, 1);
  });
});

test('HTTP requests use a configurable timeout and report it clearly', async () => {
  await withCliServer(async (_req, res) => {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150));
    jsonResponse(res, 200, { status: 'success', data: [] });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['plans', '--type', 'http'], {
      apiBase,
      configDir,
      extraEnv: { ZENIFRA_HTTP_TIMEOUT_MS: '25' },
    });

    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /nao respondeu em ate 25 ms/);
  });

  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const invalid = await runCli(['plans', '--type', 'http'], {
      configDir,
      extraEnv: { ZENIFRA_HTTP_TIMEOUT_MS: 'invalid' },
    });
    assert.equal(invalid.code, 1);
    assert.match(invalid.stderr, /ZENIFRA_HTTP_TIMEOUT_MS deve ser um inteiro positivo/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('API errors distinguish authentication, authorization and retry guidance', async () => {
  const cases = [
    {
      status: 401,
      payload: { message: 'invalid token' },
      expected: /Verifique se a API key esta ativa/,
      forbidden: /permissao RBAC/,
    },
    {
      status: 403,
      payload: { code: 'AUTOSCALING_NOT_AVAILABLE_FOR_PLAN', message: 'HTTP autoscaling is not available for this plan' },
      expected: /not available for this plan/,
      forbidden: /auth login|API key esta ativa|IP atual/,
    },
    {
      status: 429,
      payload: { code: 'AUTOSCALING_TOGGLE_COOLDOWN_ACTIVE', message: 'Auto-scaling was recently changed.', retry_after_seconds: 37 },
      expected: /37 segundo\(s\)/,
      forbidden: /auth login/,
    },
  ];

  for (const item of cases) {
    await withCliServer(async (_req, res) => {
      jsonResponse(res, item.status, item.payload);
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'project', 'autoscaling', 'set',
        '--project', 'proj_1',
        '--min', '1',
        '--max', '2',
      ], { apiBase, configDir });

      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, item.expected);
      assert.doesNotMatch(result.stderr, item.forbidden);
    });
  }
});

test('project autoscaling set validates target percentages before calling the API', async () => {
  const calls = [];

  await withCliServer(async (req, res) => {
    calls.push({ method: req.method, url: req.url });
    jsonResponse(res, 500, { status: 'failed', message: 'unexpected API call' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'autoscaling', 'set',
      '--project', 'proj_1',
      '--min', '1',
      '--max', '5',
      '--cpu', '101',
    ], { apiBase, configDir });

    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /Informe --cpu entre 1 e 100/);
    assert.deepEqual(calls, []);
  });
});

test('project image set says the current version stays online while a big image is still downloading', async () => {
  const accepted = { status: 'accepted', code: 'IMAGE_DOWNLOAD_IN_PROGRESS', message: 'still downloading' };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/image') {
      jsonResponse(res, 202, accepted);
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const args = ['project', 'image', 'set', '--project', 'proj_1', '--image', 'ghcr.io/acme/big:2'];
    const text = await runCli(args, { apiBase, configDir });
    const json = await runCli([...args, '--json'], { apiBase, configDir });

    assert.equal(text.code, 0);
    assert.match(text.stdout, /ainda esta baixando. A versao atual continua no ar/);
    assert.doesNotMatch(text.stdout, /atualizada com sucesso/);
    assert.deepEqual(JSON.parse(json.stdout), accepted);
  });
});

test('project image, autoscaling and instances commands call their project operation endpoints', async () => {
  const calls = [];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    calls.push({ method: req.method, url: req.url, body: req.method === 'GET' ? null : await readJson(req) });

    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/image') {
      jsonResponse(res, 200, { status: 'success', message: 'updated with success' });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/proj_1/instances') {
      jsonResponse(res, 200, { status: 'success', data: [{ instance: 'web-1' }] });
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/project/proj_1') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          id: 'proj_1',
          additional_info: {
            autoscaling: {
              enabled: true,
              min_instances: 2,
              max_instances: 8,
              target_cpu_utilization_percent: 70,
              target_memory_utilization_percent: 80,
            },
          },
        },
      });
      return;
    }

    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/autoscaling') {
      jsonResponse(res, 200, { status: 'success', message: 'project autoscaling updated with success' });
      return;
    }

    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/instances') {
      jsonResponse(res, 200, { status: 'success', message: 'project instances changed with success' });
      return;
    }

    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const setImage = await runCli([
      'project', 'image', 'set',
      '--project', 'proj_1',
      '--image', 'ghcr.io/zenifra/app:1.2.3',
    ], { apiBase, configDir });
    const listInstances = await runCli([
      'project', 'instances',
      '--project', 'proj_1',
      '--json',
    ], { apiBase, configDir });
    const showAutoscaling = await runCli([
      'project', 'autoscaling',
      '--project', 'proj_1',
    ], { apiBase, configDir });
    const setAutoscaling = await runCli([
      'project', 'autoscaling', 'set',
      '--project', 'proj_1',
      '--min', '2',
      '--max', '8',
      '--cpu', '70',
      '--memory', '80',
    ], { apiBase, configDir });
    const disableAutoscaling = await runCli([
      'project', 'autoscaling', 'disable',
      '--project', 'proj_1',
    ], { apiBase, configDir });
    const setInstances = await runCli([
      'project', 'instances', 'set',
      '--project', 'proj_1',
      '--count', '3',
    ], { apiBase, configDir });

    assert.equal(setImage.code, 0, setImage.stderr);
    assert.equal(listInstances.code, 0, listInstances.stderr);
    assert.equal(showAutoscaling.code, 0, showAutoscaling.stderr);
    assert.match(showAutoscaling.stdout, /ativo/);
    assert.equal(setAutoscaling.code, 0, setAutoscaling.stderr);
    assert.equal(disableAutoscaling.code, 0, disableAutoscaling.stderr);
    assert.equal(setInstances.code, 0, setInstances.stderr);
    assert.deepEqual(calls, [
      { method: 'PATCH', url: '/v1/project/proj_1/image', body: { image: 'ghcr.io/zenifra/app:1.2.3' } },
      { method: 'GET', url: '/v1/project/proj_1/instances', body: null },
      { method: 'GET', url: '/v1/project/proj_1', body: null },
      { method: 'PATCH', url: '/v1/project/proj_1/autoscaling', body: { enabled: true, min_instances: 2, max_instances: 8, target_cpu_utilization_percent: 70, target_memory_utilization_percent: 80 } },
      { method: 'PATCH', url: '/v1/project/proj_1/autoscaling', body: { enabled: false } },
      { method: 'PATCH', url: '/v1/project/proj_1/instances', body: { instances: 3 } },
    ]);
  });
});

test('project info and url preserve legacy and custom domains returned by the API', async () => {
  for (const domain of ['api-web.client.zenifra.com', 'app.example.com']) {
    const project = {
      id: 'proj_1',
      name: 'api-web',
      type_project: 'http',
      status: 'running',
      domain,
      custom_domains: ['www.example.com'],
    };
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      assert.equal(req.method, 'GET');
      assert.equal(req.url, '/v1/project/proj_1');
      jsonResponse(res, 200, { status: 'success', data: project });
    }, async ({ apiBase, configDir }) => {
      for (const command of ['info', 'url']) {
        const args = ['project', command, '--project', 'proj_1'];
        const text = await runCli(args, { apiBase, configDir });
        assert.equal(text.code, 0, text.stderr);
        assert.ok(text.stdout.includes(`https://${domain}`), text.stdout);
        assert.doesNotMatch(text.stdout, /\.clients\.zenifra\.com\b/);

        const json = await runCli([...args, '--json'], { apiBase, configDir });
        assert.equal(json.code, 0, json.stderr);
        assert.deepEqual(JSON.parse(json.stdout), command === 'info' ? project : {
          project_id: 'proj_1',
          url: `https://${domain}`,
          domain,
          custom_domains: project.custom_domains,
        });
      }
    });
  }
});

test('project exposure set updates project exposure', async () => {
  const calls = [];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    calls.push({ method: req.method, url: req.url, body: await readJson(req) });

    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/exposure') {
      jsonResponse(res, 200, {
        status: 'success',
        message: 'project exposure updated with success',
        exposure: 'public',
        domain: 'proj-1.client.zenifra.com',
        custom_domains: [],
      });
      return;
    }

    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'exposure', 'set',
      '--project', 'proj_1',
      '--exposure', 'public',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(calls, [
      { method: 'PATCH', url: '/v1/project/proj_1/exposure', body: { exposure: 'public' } },
    ]);
    assert.match(result.stdout, /Exposicao\s+public/);
    assert.match(result.stdout, /Dominio\s+https:\/\/proj-1\.client\.zenifra\.com/);
  });
});

test('project exposure set supports json output and rejects invalid exposure early', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);

    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/exposure') {
      jsonResponse(res, 200, {
        status: 'success',
        message: 'project exposure updated with success',
        exposure: 'private',
        custom_domains: [],
      });
      return;
    }

    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'exposure', 'set',
      '--project', 'proj_1',
      '--exposure', 'privado',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).exposure, 'private');

    const invalid = await runCli([
      'project', 'exposure', 'set',
      '--project', 'proj_1',
      '--exposure', 'internal',
    ], { apiBase, configDir });

    assert.equal(invalid.code, 1);
    assert.match(invalid.stderr, /exposure invalido/);
  });
});

test('create project fails early when plan is invalid', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'unknown-plan',
      '--payment-mode', 'hourly',
      '--config', '{"type_project":"http","github":{"runtime":"nodejs"}}',
    ], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Plano invalido/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create project json preserves the backend response', async () => {
  const backendResponse = {
    status: 'success',
    data: {
      id: 'proj_passthrough',
      name: 'api-web',
      status: 'creating',
      domain: 'api-web.example.test',
      result_details: { operation_id: 'operation-example' },
    },
    request_id: 'request-example',
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    await readJson(req);
    jsonResponse(res, 201, backendResponse);
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'free',
      '--payment-mode', 'hourly',
      '--config', '{"type_project":"http","exposure":"public","github":{"runtime":"nodejs"}}',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), backendResponse);
  });
});

test('create project accepts ClickHouse analytics plans and forwards the exact database config', async () => {
  let request;
  const config = {
    type_project: 'clickhouse',
    version: '26.8.6.5',
    instances: 1,
    storage: { capacity: 20, persistent: true },
    envs: [],
    network_access: {
      ingress_white_list: [{ cidr: '203.0.113.10/32', description: 'CLI validation' }],
      ingress_black_list: [],
    },
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    request = {
      idempotencyKey: req.headers['idempotency-key'],
      body: await readJson(req),
    };
    jsonResponse(res, 201, {
      status: 'success',
      data: {
        project_id: 'proj_clickhouse',
        name: 'analytics-cli',
        status: 'creating',
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'create', 'project',
      '--name', 'analytics-cli',
      '--description', 'ClickHouse Starter created by CLI',
      '--plan', 'analytics-starter',
      '--payment-mode', 'hourly',
      '--idempotency-key', 'clickhouse-create-001',
      '--config', JSON.stringify(config),
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).data.project_id, 'proj_clickhouse');
    assert.deepEqual(request, {
      idempotencyKey: 'clickhouse-create-001',
      body: {
        name: 'analytics-cli',
        description: 'ClickHouse Starter created by CLI',
        plan: 'analytics-starter',
        payment_mode: 'hourly',
        config,
      },
    });
  });
});

test('create project fails early when payment mode is invalid', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'free',
      '--payment-mode', 'weekly',
      '--config', '{"type_project":"http","github":{"runtime":"nodejs"}}',
    ], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Modo de pagamento invalido/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

for (const [type, plan, mode, extra] of [['postgresql', 'db-basic', 'monthly', {}], ['mariadb', 'db-basic', 'yearly', {}], ['clickhouse', 'analytics-starter', 'monthly', {}], ['valkey', 'db-free', 'yearly', { profile: 'key_value', storage: { persistent: true, capacity: 1 } }]]) {
  test(`create project sends ${mode} billing for ${type} to the API`, async () => {
    const posts = [];
    await withCliServer(async (req, res) => {
      if (req.method === 'POST') {
        posts.push(await readJson(req));
        jsonResponse(res, 201, { status: 'success', data: { project_id: 'proj-1' } });
        return;
      }
      jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'create', 'project',
        '--name', 'db-app',
        '--plan', plan,
        '--payment-mode', mode,
        '--config', JSON.stringify({ type_project: type, version: VALKEY_CATALOG.version, ...extra }),
      ], { apiBase, configDir });

      assert.equal(result.code, 0, result.stderr);
      assert.doesNotMatch(result.stderr, /Modo de pagamento invalido/);
      assert.equal(posts.length, 1);
      assert.equal(posts[0].payment_mode, mode);
    });
  });
}

test('create scheduled Job accepts job-starter and rejects job-free before calling the API', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const run = (plan) => runCli([
      'create', 'project',
      '--name', 'nightly-job',
      '--plan', plan,
      '--payment-mode', 'per_minute',
      '--config', JSON.stringify({
        type_project: 'job',
        image: { url: 'invalid-image-without-tag', is_public: true },
        envs: [],
        storage: { persistent: false, capacity: 1 },
        job: { cron: '0 3 * * *' },
      }),
    ], { configDir });

    const starter = await run('job-starter');
    assert.equal(starter.code, 1);
    assert.doesNotMatch(starter.stderr, /Plano invalido/);

    const free = await run('job-free');
    assert.equal(free.code, 1);
    assert.match(free.stderr, /Plano invalido para Jobs: "job[-_]free"/);
    assert.match(free.stderr, /job-starter/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create scheduled Job only requires the storage capacity for persistent storage', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const run = (storage) => runCli([
      'create', 'project',
      '--name', 'nightly-job',
      '--plan', 'job-basic',
      '--payment-mode', 'per_minute',
      '--config', JSON.stringify({
        type_project: 'job',
        image: { url: 'registry.example.com/team/worker:1.0.0', is_public: true },
        envs: [],
        storage,
        job: { cron: '0 3 * * *' },
      }),
    ], { configDir });

    const temporary = await run({ persistent: false });
    assert.doesNotMatch(temporary.stderr, /config\.storage\.capacity/);

    const persistent = await run({ persistent: true, dir_path_to_persist: '/data' });
    assert.equal(persistent.code, 1);
    assert.match(persistent.stderr, /config\.storage\.capacity deve ser um inteiro entre 1 e 250 GiB/);

    const tooBig = await run({ persistent: false, capacity: 251 });
    assert.equal(tooBig.code, 1);
    assert.match(tooBig.stderr, /config\.storage\.capacity deve ser um inteiro entre 1 e 250 GiB/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create scheduled Job rejects an invalid image reference before calling the API', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli([
      'create', 'project',
      '--name', 'nightly-job',
      '--plan', 'job-basic',
      '--payment-mode', 'per_minute',
      '--config', JSON.stringify({
        type_project: 'job',
        image: { url: 'invalid-image-without-tag', is_public: true },
        envs: [],
        storage: { persistent: false, capacity: 1 },
        job: { cron: '0 3 * * *' },
      }),
    ], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /config\.image\.url|referencia.*imagem|imagem.*valida/i);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create project accepts bun as github runtime in the JSON config', async () => {
  let body;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 201, { status: 'success', data: { id: 'proj_bun' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-bun',
      '--plan', 'free',
      '--payment-mode', 'hourly',
      '--config', '{"type_project":"http","exposure":"public","github":{"runtime":"bun","version":"1.4"}}',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.config.github.runtime, 'bun');
  });
});

for (const runtime of ['go', 'java', 'php']) {
  test(`create project accepts ${runtime} as github runtime in the JSON config`, async () => {
    let body;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      body = await readJson(req);
      jsonResponse(res, 201, { status: 'success', data: { id: `proj_${runtime}` } });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'create', 'project',
        '--name', `api-${runtime}`,
        '--plan', 'free',
        '--payment-mode', 'hourly',
        '--config', JSON.stringify({ type_project: 'http', exposure: 'public', github: { runtime } }),
        '--json',
      ], { apiBase, configDir });

      assert.equal(result.code, 0, result.stderr);
      assert.equal(body.config.github.runtime, runtime);
    });
  });
}

test('create project fails when github runtime is missing for http github project', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'free',
      '--payment-mode', 'hourly',
      '--config', '{"type_project":"http","github":{"repository_owner":"zenifra","repository_name":"api-web","branch":"main"}}',
    ], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Runtime invalido/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create project forwards generic Git source and build settings after API v1 discovery', async () => {
  const source = {
    connection_id: 'connection_from_console',
    repository_id: 'repository_from_connection',
    branch: 'main',
    auto_deploy: true,
  };
  const build = {
    runtime: 'nodejs',
    version: '24',
    start_command: 'npm start',
    pre_build_command: null,
    build_command: 'npm run build',
  };
  let postedBody;
  let discovered = false;

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      discovered = true;
      gitProvidersApiV1Response(res);
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/project') {
      assert.equal(discovered, true);
      postedBody = await readJson(req);
      jsonResponse(res, 201, { status: 'success', data: { project_id: 'proj_git_source' } });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const config = {
      type_project: 'http',
      exposure: 'public',
      source,
      build,
    };
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'free',
      '--payment-mode', 'hourly',
      '--config', JSON.stringify(config),
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(postedBody.config.source, source);
    assert.deepEqual(postedBody.config.build, build);
    assert.equal(postedBody.config.github, undefined);
  });
});

test('generic Git project creation fails closed when API v1 discovery is unsupported or invalid', async () => {
  const config = {
    type_project: 'http',
    exposure: 'public',
    source: { connection_id: 'connection_from_console', repository_id: 'repository_from_connection', branch: 'main', auto_deploy: true },
    build: { runtime: 'nodejs', version: '24', start_command: 'npm start' },
  };
  const scenarios = [
    { name: 'unsupported route', status: 404, payload: { status: 'failed', message: 'not found' } },
    { name: 'method unsupported route', status: 405, payload: { status: 'failed', message: 'method not allowed' } },
    { name: 'unimplemented route', status: 501, payload: { status: 'failed', message: 'not implemented' } },
    { name: 'unauthorized route', status: 401, payload: { status: 'failed', message: 'invalid API key' } },
    { name: 'forbidden route', status: 403, payload: { status: 'failed', message: 'not authorized' } },
    { name: 'malformed v1 response', status: 200, payload: { status: 'success', data: { api_version: 2, providers: [] } } },
    { name: 'incomplete provider capabilities', status: 200, payload: { status: 'success', data: { api_version: 1, providers: [{ id: 'forgejo', available: true, capabilities: { repositoryDiscovery: true } }] } } },
    { name: 'invalid provider slug', status: 200, payload: { status: 'success', data: { api_version: 1, providers: [{ id: 'git.lab', available: true, capabilities: { repositoryDiscovery: true, pushDeploy: true, nativePreviews: false } }] } } },
  ];

  for (const scenario of scenarios) {
    let createRequests = 0;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/git/providers') {
        jsonResponse(res, scenario.status, scenario.payload);
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/project') createRequests += 1;
      jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'create', 'project',
        '--name', 'api-web',
        '--plan', 'free',
        '--payment-mode', 'hourly',
        '--config', JSON.stringify(config),
      ], { apiBase, configDir });

      assert.equal(result.code, 1, scenario.name);
      assert.equal(createRequests, 0, scenario.name);
      assert.notEqual(result.stderr, '', scenario.name);
    });
  }
});

test('generic Git project creation requires both source and build settings', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'free',
      '--payment-mode', 'hourly',
      '--config', JSON.stringify({ type_project: 'http', exposure: 'public', source: { connection_id: 'connection_123' } }),
    ], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /config.source e config.build devem ser informados juntos/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('Git provider and runtime catalogs use their public API routes', async () => {
  const providerCapabilities = {
    repositoryDiscovery: false,
    pushDeploy: true,
    nativePreviews: false,
    versionDeploy: true,
  };
  const runtimeCatalog = [{
    id: 'nodejs',
    label: 'Node.js',
    default_version: '24',
    default_port: 3000,
    default_start_command: 'npm start',
    default_build_command: 'npm run build',
    versions: [{ id: '24', label: '24' }],
  }];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      gitProvidersApiV1Response(res, [{ id: 'forgejo', available: true, capabilities: providerCapabilities }]);
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/git/runtime-catalog') {
      jsonResponse(res, 200, { status: 'success', data: runtimeCatalog });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const providers = await runCli(['git', 'providers', '--json'], { apiBase, configDir });
    assert.equal(providers.code, 0, providers.stderr);
    assert.deepEqual(JSON.parse(providers.stdout).data.providers[0], {
      id: 'forgejo',
      available: true,
      capabilities: providerCapabilities,
    });

    const runtimes = await runCli(['git', 'runtimes', '--json'], { apiBase, configDir });
    assert.equal(runtimes.code, 0, runtimes.stderr);
    assert.deepEqual(JSON.parse(runtimes.stdout).data, runtimeCatalog);
  });
});

test('Git connections lists the selected organization projection', async () => {
  const connection = {
    id: 'connection-123',
    provider_id: 'forgejo',
    instance_url: 'https://forgejo.example.test',
    display_name: 'Team Forgejo',
    status: 'active',
    connection_revision: 1,
    capabilities: {
      repositoryDiscovery: false,
      pushDeploy: true,
      nativePreviews: false,
      versionDeploy: true,
    },
  };
  let requestCount = 0;

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    requestCount += 1;
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/git/connections');
    jsonResponse(res, 200, { status: 'success', data: [connection] });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['git', 'connections', '--json'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).data, [connection]);
    assert.equal(requestCount, 1);
  });
});

test('Git repository resolution accepts nested paths and branch IDs stay in one encoded segment', async () => {
  const connectionId = 'connection:team';
  const repositoryId = 'repo:opaque-id';
  const resolved = {
    id: repositoryId,
    path: 'team/platform/apps/web',
    default_branch: 'main',
    private: true,
    web_url: 'https://forgejo.example.test/team/platform/apps/web',
  };
  let resolveBody;
  const requested = [];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    requested.push({ method: req.method, url: req.url });
    if (req.method === 'POST' && req.url === '/v1/git/connections/connection%3Ateam/repositories/resolve') {
      resolveBody = await readJson(req);
      jsonResponse(res, 200, { status: 'success', data: resolved });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/git/connections/connection%3Ateam/repositories/repo%3Aopaque-id/branches') {
      jsonResponse(res, 200, { status: 'success', data: [
        { name: 'main', commit_sha: 'a'.repeat(40) },
        { name: 'release/1.0', commit_sha: 'b'.repeat(40) },
      ] });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const resolution = await runCli([
      'git', 'repositories', 'resolve',
      '--connection', connectionId,
      '--path', 'team/platform/apps/web',
      '--json',
    ], { apiBase, configDir });
    assert.equal(resolution.code, 0, resolution.stderr);
    assert.deepEqual(JSON.parse(resolution.stdout).data, resolved);
    assert.deepEqual(resolveBody, { path: 'team/platform/apps/web' });

    const branches = await runCli([
      'git', 'branches',
      '--connection', connectionId,
      '--repository', repositoryId,
      '--json',
    ], { apiBase, configDir });
    assert.equal(branches.code, 0, branches.stderr);
    assert.equal(JSON.parse(branches.stdout).data[1].name, 'release/1.0');
    assert.deepEqual(requested.map((item) => item.url), [
      '/v1/git/connections/connection%3Ateam/repositories/resolve',
      '/v1/git/connections/connection%3Ateam/repositories/repo%3Aopaque-id/branches',
    ]);
  });
});

test('project source reads and lists branches through generic Git routes', async () => {
  const sourceProjection = {
    source: {
      connection_id: 'connection-123',
      repository_id: 'repo:opaque',
      branch: 'main',
      auto_deploy: false,
      provider_id: 'forgejo',
      repository_path: 'team/app',
    },
    build: { runtime: 'nodejs', version: '24', start_command: 'npm start', context_path: '.' },
    source_revision: 4,
    capabilities: {
      repositoryDiscovery: false,
      pushDeploy: true,
      nativePreviews: false,
      versionDeploy: true,
    },
  };
  const requested = [];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    requested.push(req.url);
    if (req.method === 'GET' && req.url === '/v1/project/proj_git/source') {
      jsonResponse(res, 200, { status: 'success', data: sourceProjection });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_git/source/branches') {
      jsonResponse(res, 200, { status: 'success', data: [{ name: 'main', commit_sha: 'a'.repeat(40) }] });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const source = await runCli(['project', 'source', '--project', 'proj_git', '--json'], { apiBase, configDir });
    assert.equal(source.code, 0, source.stderr);
    assert.deepEqual(JSON.parse(source.stdout).data, sourceProjection);

    sourceProjection.source.provider_id = 'github';
    delete sourceProjection.source.version_deploy;
    const githubProjection = await runCli(['project', 'source', '--project', 'proj_git'], { apiBase, configDir });
    assert.equal(githubProjection.code, 0, githubProjection.stderr);
    assert.match(githubProjection.stdout, /consulte project github/i);
    assert.doesNotMatch(githubProjection.stdout, /Modo de deploy\s+manual/i);

    const branches = await runCli(['project', 'source', 'branches', '--project', 'proj_git', '--json'], { apiBase, configDir });
    assert.equal(branches.code, 0, branches.stderr);
    assert.equal(JSON.parse(branches.stdout).data[0].name, 'main');
    assert.deepEqual(requested, [
      '/v1/project/proj_git/source',
      '/v1/project/proj_git/source',
      '/v1/project/proj_git/source/branches',
    ]);
  });
});

test('generic Git deploy mode updates preserve Forgejo identity and build settings, then verify readback', async () => {
  const original = {
    source: {
      connection_id: 'connection-123',
      repository_id: 'repo:opaque',
      branch: 'main',
      auto_deploy: true,
      provider_id: 'forgejo',
      repository_path: 'team/app',
      version_deploy: { enabled: false, event: 'tag', tag_pattern: '*', include_prereleases: false },
    },
    build: {
      runtime: 'nodejs',
      version: '24',
      start_command: 'npm start',
      pre_build_command: null,
      build_command: 'npm run build',
      dockerfile_path: 'Dockerfile',
      context_path: '.',
      ignored_projection_field: 'must-not-be-sent',
    },
    source_revision: 4,
    capabilities: {
      repositoryDiscovery: false,
      pushDeploy: true,
      nativePreviews: false,
      versionDeploy: true,
    },
  };
  const scenarios = [
    { mode: 'manual', expected: { auto_deploy: false } },
    { mode: 'branch', expected: { auto_deploy: true } },
    {
      mode: 'tag',
      pattern: 'v*',
      expected: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'tag', tag_pattern: 'v*', include_prereleases: false },
      },
    },
    {
      mode: 'release',
      pattern: 'release/?*',
      includePrereleases: true,
      expected: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'release', tag_pattern: 'release/?*', include_prereleases: true },
      },
    },
  ];

  for (const scenario of scenarios) {
    let getCount = 0;
    let saved;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/project/proj_git/source') {
        getCount += 1;
        jsonResponse(res, 200, { status: 'success', data: saved || original });
        return;
      }
      if (req.method === 'PUT' && req.url === '/v1/project/proj_git/source') {
        const body = await readJson(req);
        assert.deepEqual(body.source, {
          connection_id: original.source.connection_id,
          repository_id: original.source.repository_id,
          branch: original.source.branch,
          ...scenario.expected,
        });
        assert.deepEqual(body.build, {
          runtime: original.build.runtime,
          version: original.build.version,
          start_command: original.build.start_command,
          pre_build_command: original.build.pre_build_command,
          build_command: original.build.build_command,
          dockerfile_path: original.build.dockerfile_path,
          context_path: original.build.context_path,
        });
        saved = {
          ...body,
          source: { ...body.source, provider_id: 'forgejo', repository_path: 'team/app' },
          source_revision: original.source_revision + 1,
          capabilities: original.capabilities,
        };
        jsonResponse(res, 200, {
          status: 'success',
          data: saved,
        });
        return;
      }
      jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
    }, async ({ apiBase, configDir }) => {
      const args = [
        'project', 'source', 'deploy-settings', 'set',
        '--project', 'proj_git',
        '--mode', scenario.mode,
        ...(scenario.pattern ? ['--tag-pattern', scenario.pattern] : []),
        ...(scenario.includePrereleases === undefined ? [] : ['--include-prereleases', String(scenario.includePrereleases)]),
        '--json',
      ];
      const result = await runCli(args, { apiBase, configDir });
      assert.equal(result.code, 0, scenario.mode + ': ' + result.stderr);
      assert.equal(getCount, 2);
      const saved = JSON.parse(result.stdout).data;
      assert.equal(saved.source.branch, 'main');
      assert.equal(saved.build.context_path, '.');
      assert.equal(saved.source.auto_deploy, scenario.expected.auto_deploy);
      assert.equal(saved.source.version_deploy?.event, scenario.expected.version_deploy?.event);
    });
  }
});

test('generic Git deploy settings fail closed for unsupported capabilities and invalid modes', async () => {
  let putCount = 0;
  let requestCount = 0;
  await withCliServer(async (req, res) => {
    requestCount += 1;
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/project/proj_git/source') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          source: {
            connection_id: 'connection-123',
            repository_id: 'repo_1',
            branch: 'main',
            auto_deploy: false,
            provider_id: 'forgejo',
          },
          build: { runtime: 'nodejs', version: '24', start_command: 'npm start' },
          capabilities: { pushDeploy: false, versionDeploy: false },
        },
      });
      return;
    }
    if (req.method === 'PUT') putCount += 1;
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    for (const scenario of [
      { mode: 'branch', args: ['--mode', 'branch'], requests: 1 },
      { mode: 'release', args: ['--mode', 'release', '--tag-pattern', 'v*'], requests: 1 },
      { mode: 'missing tag pattern', args: ['--mode', 'tag'], requests: 0 },
      { mode: 'pattern on manual', args: ['--mode', 'manual', '--tag-pattern', 'v*'], requests: 0 },
      { mode: 'prereleases on tag', args: ['--mode', 'tag', '--tag-pattern', 'v*', '--include-prereleases', 'true'], requests: 0 },
      { mode: 'invalid mode', args: ['--mode', 'commit'], requests: 0 },
    ]) {
      requestCount = 0;
      const result = await runCli([
        'project', 'source', 'deploy-settings', 'set', '--project', 'proj_git', ...scenario.args,
      ], { apiBase, configDir });
      assert.equal(result.code, 1, scenario.mode);
      assert.equal(requestCount, scenario.requests, scenario.mode);
      assert.match(result.stderr, /deploy|pattern|versao|capacidade|origem|mode/i, scenario.mode);
    }
    assert.equal(putCount, 0);
  });
});

test('generic Git deploy settings reject GitHub and unknown source projections without changing them', async () => {
  for (const providerId of ['github', 'gitlab', undefined]) {
    let putCount = 0;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/project/proj_git/source') {
        jsonResponse(res, 200, {
          status: 'success',
          data: {
          source: {
            connection_id: 'connection-123',
            repository_id: 'repo_1',
            branch: 'main',
            auto_deploy: false,
            ...(providerId ? { provider_id: providerId } : {}),
          },
            build: { runtime: 'nodejs', version: '24', start_command: 'npm start' },
            capabilities: { pushDeploy: true, versionDeploy: true },
          },
        });
        return;
      }
      if (req.method === 'PUT') putCount += 1;
      jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'project', 'source', 'deploy-settings', 'set', '--project', 'proj_git', '--mode', 'branch',
      ], { apiBase, configDir });

      assert.equal(result.code, 1);
      assert.equal(putCount, 0);
      assert.match(result.stderr, providerId === 'github' ? /project github deploy-settings set/i : /origem Git generica|provedor da origem nao e suportado/i);
    });
  }
});

test('generic Git deploy settings reject a stale readback after PUT', async () => {
  let sourceReads = 0;
  let putCount = 0;
  const original = {
    source: {
      connection_id: 'connection-123',
      repository_id: 'repo:opaque',
      branch: 'main',
      auto_deploy: false,
      provider_id: 'forgejo',
    },
    build: { runtime: 'nodejs', version: '24', start_command: 'npm start' },
    capabilities: { pushDeploy: true, versionDeploy: true },
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/project/proj_git/source') {
      sourceReads += 1;
      jsonResponse(res, 200, { status: 'success', data: original });
      return;
    }
    if (req.method === 'PUT' && req.url === '/v1/project/proj_git/source') {
      putCount += 1;
      jsonResponse(res, 200, { status: 'success', data: original });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'source', 'deploy-settings', 'set',
      '--project', 'proj_git', '--mode', 'branch', '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.equal(sourceReads, 2);
    assert.equal(putCount, 1);
    assert.match(result.stderr, /nao foi confirmada pela API/i);
    assert.doesNotMatch(result.stdout, /"status":\s*"success"/);
  });
});

test('generic Git deploy settings do not fall back to legacy GitHub routes on authorization errors', async () => {
  const requested = [];

  await withCliServer(async (req, res) => {
    requested.push({ method: req.method, url: req.url });
    assertApiKeyAuth(req);
    jsonResponse(res, 403, { status: 'failed', message: 'not authorized' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'source', 'deploy-settings', 'set',
      '--project', 'proj_git', '--mode', 'branch',
    ], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.deepEqual(requested, [{ method: 'GET', url: '/v1/project/proj_git/source' }]);
    assert.match(result.stderr, /not authorized/i);
  });
});

test('403 names the missing permission when the API tells which one', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    jsonResponse(res, 403, {
      status: 'failed',
      message: 'insufficient organization permission',
      required_permission: { resource: 'organization', action: 'template.create' },
      docs_url: 'https://docs.zenifra.com/pt/docs/organizations/api-keys',
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['project', 'source', 'deploy-settings', 'set', '--project', 'proj_git', '--mode', 'branch'], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /esta API key nao tem template\.create\. Use uma API key com essa permissao ou o Console\. Veja as permissoes em https:\/\/docs\.zenifra\.com\/pt\/docs\/organizations\/api-keys/);
  });
});

test('deploy and build history use neutral routes when API v1 is advertised', async () => {
  const build = { id: 'build_123', status: 'success', branch: 'release', commit_sha: 'abc123' };
  let deployBody;

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      gitProvidersApiV1Response(res);
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_123/builds?page=2&limit=15&branch=release&status=success') {
      jsonResponse(res, 200, {
        status: 'success',
        data: [build],
        pagination: { total: 1, page: 2, limit: 15 },
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/project/proj_123/deploy') {
      deployBody = await readJson(req);
      jsonResponse(res, 202, { status: 'success', message: 'Build accepted.', data: { build_id: 'build_456' } });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const builds = await runCli([
      'builds', '--project', 'proj_123', '--page', '2', '--limit', '15', '--branch', 'release', '--status', 'success', '--json',
    ], { apiBase, configDir });
    const deploy = await runCli([
      'deploy', '--project', 'proj_123', '--branch', 'release', '--commit-sha', 'abc123', '--json',
    ], { apiBase, configDir });

    assert.equal(builds.code, 0, builds.stderr);
    assert.deepEqual(JSON.parse(builds.stdout), [build]);
    assert.equal(deploy.code, 0, deploy.stderr);
    assert.deepEqual(deployBody, { branch: 'release', commit_sha: 'abc123' });
    assert.deepEqual(JSON.parse(deploy.stdout), {
      status: 'success',
      message: 'Build accepted.',
      data: { build_id: 'build_456' },
    });
  });
});

const tagDeployMessage = 'Tag and release deployments publish the latest matching version; a branch or commit cannot be chosen.';
const deployRefusals = [
  ['GIT_VERSION_REF_OVERRIDE', tagDeployMessage, 'Este projeto publica a versao mais recente da tag ou release. Rode o deploy sem --branch e sem --commit-sha.'],
  [undefined, tagDeployMessage, tagDeployMessage],
  [undefined, 'pod build-1 failed in namespace zn-org-1', 'Nao foi possivel concluir a operacao. Tente novamente mais tarde.'],
];

for (const [code, message, expected] of deployRefusals) {
  test(`deploy refusal shows a public message (${code || message})`, async () => {
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/git/providers') {
        gitProvidersApiV1Response(res);
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/project/proj_123/deploy') {
        jsonResponse(res, 400, {
          status: 'failed',
          code,
          message,
        });
        return;
      }
      jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli(['deploy', '--project', 'proj_123', '--branch', 'v0.0.111'], { apiBase, configDir });

      assert.equal(result.code, 1);
      assert.ok(result.stderr.includes(expected), result.stderr);
    });
  });
}

test('neutral API v1 accepts a future provider descriptor without routing by its id', async () => {
  const requests = [];
  const capabilities = { repositoryDiscovery: true, pushDeploy: false, nativePreviews: false };
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    requests.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      gitProvidersApiV1Response(res, [{ id: 'gitlab', capabilities, available: false }]);
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/project/proj_123/deploy') {
      jsonResponse(res, 202, { status: 'success', message: 'Build accepted.', data: { build_id: 'build_456' } });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['deploy', '--project', 'proj_123', '--branch', 'main', '--json'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(requests, [
      'GET /v1/git/providers',
      'POST /v1/project/proj_123/deploy',
    ]);
    assert.deepEqual(JSON.parse(result.stdout).data, { build_id: 'build_456' });
  });
});

test('deploy uses the legacy GitHub route only after unsupported discovery and a GitHub project readback', async () => {
  const requests = [];
  let deployBody;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    requests.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      jsonResponse(res, 404, { status: 'failed', message: 'route not found' });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_123') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          github: { repository_owner: 'zenifra', repository_name: 'zenifra-cli', branch: 'main' },
          preview: { source: { provider: 'github', branch: 'feature/preview' } },
        },
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/project/proj_123/github/deploy') {
      deployBody = await readJson(req);
      jsonResponse(res, 202, { status: 'success', data: { build_id: 'build_legacy' } });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'deploy', '--project', 'proj_123', '--branch', 'release', '--commit-sha', 'abc123', '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(requests, [
      'GET /v1/git/providers',
      'GET /v1/project/proj_123',
      'POST /v1/project/proj_123/github/deploy',
    ]);
    assert.deepEqual(deployBody, { branch: 'release', commit_sha: 'abc123' });
    assert.deepEqual(JSON.parse(result.stdout), { status: 'success', data: { build_id: 'build_legacy' } });
  });
});

test('deploy rejects public generic Git source projections before old-API GitHub fallback', async () => {
  const cases = [
    {
      label: 'top-level projection',
      project: {
        github: { repository_owner: 'zenifra', repository_name: 'legacy-project' },
        git_source: { provider_id: 'forgejo', connection_id: 'connection_1', repository_id: 'repository_1' },
        git_build: { runtime: 'nodejs', version: '24' },
        preview: { source: { provider: 'github', branch: 'feature/preview' } },
      },
    },
    {
      label: 'config projection',
      project: {
        config: {
          github: { repository_owner: 'zenifra', repository_name: 'legacy-project' },
          git_source: { provider_id: 'forgejo', connection_id: 'connection_1', repository_id: 'repository_1' },
          git_build: { runtime: 'nodejs', version: '24' },
        },
      },
    },
  ];

  for (const { label, project } of cases) {
    const requests = [];
    let legacyCalls = 0;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      requests.push(`${req.method} ${req.url}`);
      if (req.method === 'GET' && req.url === '/v1/git/providers') {
        jsonResponse(res, 404, { status: 'failed', message: 'route not found' });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/project/proj_123') {
        jsonResponse(res, 200, { status: 'success', data: project });
        return;
      }
      if (req.url.includes('/github/')) legacyCalls += 1;
      jsonResponse(res, 200, { status: 'success', data: { build_id: 'wrong_fallback' } });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli(['deploy', '--project', 'proj_123', '--branch', 'main'], { apiBase, configDir });

      assert.equal(result.code, 1, label);
      assert.match(result.stderr, /GitHub legada compativel/, label);
      assert.deepEqual(requests, [
        'GET /v1/git/providers',
        'GET /v1/project/proj_123',
      ], label);
      assert.equal(legacyCalls, 0, label);
    });
  }
});

test('deploy rejects a generic Git project on an old API instead of trying GitHub', async () => {
  let legacyCalls = 0;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      jsonResponse(res, 404, { status: 'failed', message: 'route not found' });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_123') {
      jsonResponse(res, 200, {
        status: 'success',
        data: { source: { connection_id: 'connection_from_console', repository_id: 'repository_from_connection' } },
      });
      return;
    }
    if (req.url.includes('/github/')) legacyCalls += 1;
    jsonResponse(res, 200, { status: 'success', data: { build_id: 'wrong_fallback' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['deploy', '--project', 'proj_123', '--branch', 'main'], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /GitHub legada compativel/);
    assert.equal(legacyCalls, 0);
  });
});

test('deploy does not use GitHub fallback when API capability discovery is unauthorized', async () => {
  for (const status of [401, 403]) {
    let projectReads = 0;
    let legacyCalls = 0;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/git/providers') {
        jsonResponse(res, status, { status: 'failed', message: 'capability access denied' });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/project/proj_123') projectReads += 1;
      if (req.url.includes('/github/')) legacyCalls += 1;
      jsonResponse(res, 200, { status: 'success', data: { build_id: 'wrong_fallback' } });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli(['deploy', '--project', 'proj_123', '--branch', 'main'], { apiBase, configDir });

      assert.equal(result.code, 1, `HTTP ${status}`);
      assert.equal(projectReads, 0, `HTTP ${status}`);
      assert.equal(legacyCalls, 0, `HTTP ${status}`);
    });
  }
});

test('deploy does not use GitHub fallback when old API project readback is forbidden', async () => {
  let legacyCalls = 0;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      jsonResponse(res, 404, { status: 'failed', message: 'route not found' });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_123') {
      jsonResponse(res, 403, { status: 'failed', message: 'project read denied' });
      return;
    }
    if (req.url.includes('/github/')) legacyCalls += 1;
    jsonResponse(res, 200, { status: 'success', data: { build_id: 'wrong_fallback' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['deploy', '--project', 'proj_123', '--branch', 'main'], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /project read denied/);
    assert.equal(legacyCalls, 0);
  });
});

test('a neutral deploy route 404 after API v1 discovery is not retried through GitHub', async () => {
  let legacyCalls = 0;
  let projectReads = 0;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      gitProvidersApiV1Response(res);
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/project/proj_123/deploy') {
      jsonResponse(res, 404, { status: 'failed', message: 'project not found' });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_123') projectReads += 1;
    if (req.url.includes('/github/')) legacyCalls += 1;
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['deploy', '--project', 'proj_123', '--branch', 'main'], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /project not found/);
    assert.equal(projectReads, 0);
    assert.equal(legacyCalls, 0);
  });
});

test('create project fails early when http exposure is missing', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'free',
      '--payment-mode', 'hourly',
      '--config', '{"type_project":"http","github":{"runtime":"nodejs"}}',
    ], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /exposure invalido/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create project sends the catalog-backed payload for every Valkey profile', async () => {
  const cases = [
    {
      profile: 'key_value',
      plan: 'db-free',
      config: {
        type_project: 'valkey',
        profile: 'key_value',
        version: '9.1.1',
        storage: { persistent: true, capacity: 1 },
      },
    },
    {
      profile: 'cache',
      plan: 'cache-free',
      config: {
        type_project: 'valkey',
        profile: 'cache',
        version: '9.1.1',
      },
    },
    {
      profile: 'queue',
      plan: 'queue-free',
      config: {
        type_project: 'valkey',
        profile: 'queue',
        version: '9.1.1',
        storage: { persistent: true, capacity: 1 },
      },
    },
  ];

  for (const item of cases) {
    let body;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
        jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
        return;
      }
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/project');
      body = await readJson(req);
      jsonResponse(res, 201, {
        status: 'success',
        data: {
          project_id: `proj_${item.profile}`,
          managed_service: {
            profile: item.profile,
            host: `${item.profile}.managed.zenifra.com`,
            port: 6380,
            tls: true,
            connection_string: 'valkeys://default:secret-value@service.example.com:6380/0',
          },
        },
      });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'create', 'project',
        '--name', `valkey-${item.profile}`,
        '--plan', item.plan,
        '--payment-mode', 'hourly',
        '--config', JSON.stringify(item.config),
      ], { apiBase, configDir });

      assert.equal(result.code, 0, `${item.profile}\n${result.stderr}`);
      assert.deepEqual(body.config, item.config);
      assert.match(result.stdout, /secret-value/);
    });
  }
});

test('create project rejects invalid Valkey configurations before POST', async () => {
  const cases = [
    {
      name: 'profile and plan mismatch',
      plan: 'cache-free',
      config: { type_project: 'valkey', profile: 'key_value', version: '9.1.1', storage: { persistent: true, capacity: 1 } },
      expected: /plano.*perfil|invalido/i,
    },
    {
      name: 'version outside catalog',
      plan: 'db-free',
      config: { type_project: 'valkey', profile: 'key_value', version: '8.0.0', storage: { persistent: true, capacity: 1 } },
      expected: /vers[aã]o|catalogo/i,
    },
    {
      name: 'cache with storage',
      plan: 'cache-free',
      config: { type_project: 'valkey', profile: 'cache', version: '9.1.1', storage: { persistent: true, capacity: 1 } },
      expected: /cache.*storage|storage.*cache/i,
    },
    {
      name: 'durable profile without storage',
      plan: 'queue-free',
      config: { type_project: 'valkey', profile: 'queue', version: '9.1.1' },
      expected: /storage.*persistente|storage/i,
    },
    {
      name: 'non-persistent durable storage',
      plan: 'db-free',
      config: { type_project: 'valkey', profile: 'key_value', version: '9.1.1', storage: { persistent: false, capacity: 1 } },
      expected: /persistente/i,
    },
    {
      name: 'forbidden runtime fields',
      plan: 'cache-free',
      config: { type_project: 'valkey', profile: 'cache', version: '9.1.1', instances: 1, image: { url: 'registry.example.com/app:1', is_public: true } },
      expected: /nao aceita|não aceita|instances|image/i,
    },
  ];

  for (const item of cases) {
    let postCalls = 0;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
        jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
        return;
      }
      postCalls += 1;
      jsonResponse(res, 500, { status: 'failed', message: 'POST should not be called' });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'create', 'project',
        '--name', `invalid-${item.name.replaceAll(' ', '-')}`,
        '--plan', item.plan,
        '--payment-mode', 'hourly',
        '--config', JSON.stringify(item.config),
      ], { apiBase, configDir });

      assert.equal(result.code, 1, `${item.name}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, item.expected, item.name);
      assert.equal(postCalls, 0, item.name);
    });
  }
});

test('create project preserves an explicit idempotency key for Valkey', async () => {
  let receivedKey;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
      jsonResponse(res, 200, { status: 'success', data: VALKEY_CATALOG });
      return;
    }
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    receivedKey = req.headers['idempotency-key'];
    jsonResponse(res, 201, { status: 'success', data: { project_id: 'proj_idempotent' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'create', 'project',
      '--name', 'valkey-idempotent',
      '--plan', 'cache-free',
      '--payment-mode', 'hourly',
      '--idempotency-key', 'valkey-create-key-001',
      '--config', JSON.stringify({ type_project: 'valkey', profile: 'cache', version: '9.1.1' }),
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(receivedKey, 'valkey-create-key-001');
  });
});

test('create project normalizes aliases before calling API', async () => {
  let body;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method !== 'POST' || req.url !== '/v1/project') {
      jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
      return;
    }

    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_1', domain: 'proj_1.client.zenifra.com' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'create', 'project',
      '--name', 'api-web',
      '--plan', 'premium plus',
      '--payment-mode', 'por ano',
      '--config', '{"type_project":"HTTP","exposure":"publico","github":{"runtime":"Node.js"}}',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.plan, 'premium_plus');
    assert.equal(body.payment_mode, 'yearly');
    assert.equal(body.config.type_project, 'http');
    assert.equal(body.config.exposure, 'public');
    assert.equal(body.config.github.runtime, 'nodejs');
  });
});

test('create project sends paid HTTP autoscaling using config.instances as the minimum', async () => {
  let body;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_autoscaling_create_1' } });
  }, async ({ apiBase, configDir }) => {
    const config = {
      type_project: 'http',
      exposure: 'public',
      instances: 2,
      autoscaling: {
        enabled: true,
        max_instances: 8,
        target_cpu_utilization_percent: 70,
        target_memory_utilization_percent: 80,
      },
    };
    const result = await runCli([
      'create', 'project',
      '--name', 'api-autoscaling',
      '--plan', 'premium',
      '--payment-mode', 'hourly',
      '--config', JSON.stringify(config),
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(body.config.autoscaling, config.autoscaling);
    assert.equal(body.config.instances, 2);
    assert.equal(body.config.autoscaling.min_instances, undefined);
  });
});

test('create project rejects invalid autoscaling configurations before calling the API', async () => {
  const cases = [
    {
      name: 'free plan',
      plan: 'free',
      config: { type_project: 'http', exposure: 'public', instances: 1, autoscaling: { enabled: true, max_instances: 2 } },
      expected: /plano free/,
    },
    {
      name: 'non HTTP project',
      plan: 'db-basic',
      config: { type_project: 'postgresql', instances: 1, autoscaling: { enabled: true, max_instances: 2 } },
      expected: /apenas para projetos HTTP/,
    },
    {
      name: 'disabled creation config',
      plan: 'basic',
      config: { type_project: 'http', exposure: 'public', instances: 1, autoscaling: { enabled: false, max_instances: 2 } },
      expected: /enabled deve ser true/,
    },
    {
      name: 'explicit min',
      plan: 'basic',
      config: { type_project: 'http', exposure: 'public', instances: 1, autoscaling: { enabled: true, min_instances: 1, max_instances: 2 } },
      expected: /config\.instances como minimo inicial/,
    },
    {
      name: 'max below instances',
      plan: 'basic',
      config: { type_project: 'http', exposure: 'public', instances: 3, autoscaling: { enabled: true, max_instances: 2 } },
      expected: /maior ou igual a config\.instances/,
    },
    {
      name: 'invalid target',
      plan: 'basic',
      config: { type_project: 'http', exposure: 'public', instances: 1, autoscaling: { enabled: true, max_instances: 2, target_cpu_utilization_percent: 101 } },
      expected: /entre 1 e 100/,
    },
  ];

  for (const item of cases) {
    const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
    try {
      const result = await runCli([
        'create', 'project',
        '--name', 'api-autoscaling',
        '--plan', item.plan,
        '--payment-mode', 'hourly',
        '--config', JSON.stringify(item.config),
      ], { configDir });

      assert.equal(result.code, 1, `${item.name}: ${result.stderr}`);
      assert.match(result.stderr, item.expected, item.name);
    } finally {
      await rm(configDir, { recursive: true, force: true });
    }
  }
});

test('create project launches the wizard for an http OCI project', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_1', domain: 'proj_1.client.zenifra.com' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'api-web',
      '',
      '1',
      '1',
      '1',
      '2',
      '8080',
      '1',
      'n',
      '1',
      's',
      'registry.example.com/team/api:1.0.0',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.name, 'api-web');
    assert.equal(body.plan, 'free');
    assert.equal(body.payment_mode, 'hourly');
    assert.equal(body.config.type_project, 'http');
    assert.equal(body.config.exposure, 'public');
    assert.deepEqual(body.config.image, {
      url: 'registry.example.com/team/api:1.0.0',
      is_public: true,
    });
    assert.equal(body.config.port, 8080);
    assert.equal(body.config.instances, 1);
    assert.deepEqual(body.config.storage, { persistent: false });
    assert.deepEqual(body.config.envs, []);
    assert.deepEqual(body.config.network_access, {
      ingress_white_list: [{ cidr: '0.0.0.0/0', description: 'Allow all' }],
      ingress_black_list: [],
    });
    assert.equal(body.config.subdomain, undefined);
    assert.match(result.stdout, /Wizard interativo/);
    assert.match(result.stdout, /\[1\/\d+\] Nome do projeto\*/);
    assert.match(result.stdout, /\[3\/\d+\] Tipo do projeto\* \[1=http 2=postgresql 3=mariadb 4=key-value 5=cache 6=queue\]/);
    assert.doesNotMatch(result.stdout, /^Obrigatorio:/m);
    assert.doesNotMatch(result.stdout, /custom domains/i);
    assert.doesNotMatch(result.stdout, /Subdomain personalizado/i);
    assert.doesNotMatch(result.stdout, /whitelist personalizada/i);
    assert.doesNotMatch(result.stdout, /blacklist de entrada/i);
  });
});

test('create project wizard offers autoscaling only when the selected plan allows it', async () => {
  let body;
  const httpPlans = HTTP_PLAN_CATALOG.map((plan) => ({
    ...plan,
    permissions: {
      ...plan.permissions,
      allow_autoscaling: plan.plan === 'premium' ? 'true' : 'false',
    },
  }));

  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_wizard_autoscaling_1' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'api-autoscaling',
      '',
      '1',
      '4',
      '1',
      '2',
      '8080',
      '2',
      's',
      '3',
      '70',
      '80',
      'n',
      '1',
      'n',
      '1',
      'n',
      'n',
      '',
      's',
      'registry.example.com/team/api:1.0.0',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(body.config.autoscaling, {
      enabled: true,
      max_instances: 3,
      target_cpu_utilization_percent: 70,
      target_memory_utilization_percent: 80,
    });
    assert.equal(body.config.instances, 2);
    assert.match(result.stdout, /Ativar auto-scaling/);
    assert.match(result.stdout, /auto-scaling: 2-3 instancias/);
  }, { httpPlans });
});

test('create project wizard creates a private http project without public routing prompts', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_private_http_1' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'api-private',
      '',
      '1',
      '3',
      '1',
      '2',
      '8080',
      '2',
      'n',
      '5',
      'n',
      '2',
      's',
      'registry.example.com/team/api:1.0.0',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.config.exposure, 'private');
    assert.equal(body.config.subdomain, undefined);
    assert.deepEqual(body.config.network_access, {
      ingress_white_list: [{ cidr: '0.0.0.0/0', description: 'Allow all' }],
      ingress_black_list: [],
    });
    assert.match(result.stdout, /Exposicao HTTP\* \[1=public 2=private\]/);
    assert.doesNotMatch(result.stdout, /Subdomain personalizado/i);
    assert.doesNotMatch(result.stdout, /whitelist personalizada/i);
    assert.doesNotMatch(result.stdout, /blacklist de entrada/i);
  });
});

test('create project wizard re-prompts invalid runtime and creates an http github project', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_gh_1', domain: 'proj-gh.client.zenifra.com' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'gh-webapp',
      '',
      '1',
      '1',
      '2',
      '1',
      '3000',
      '1',
      'n',
      '1',
      'zenifra',
      'zenifra-cli',
      'main',
      'ruby',
      'bun',
      '1.4',
      '2',
      'bun run start',
      '',
      'npm run build',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.config.type_project, 'http');
    assert.deepEqual(body.config.github, {
      repository_owner: 'zenifra',
      repository_name: 'zenifra-cli',
      branch: 'main',
      runtime: 'bun',
      version: '1.4',
      auto_deploy: true,
      start_command: 'bun run start',
      pre_build_command: null,
      build_command: 'npm run build',
    });
    assert.deepEqual(body.config.storage, { persistent: false });
    assert.match(result.stdout, /valor invalido: use nodejs, python, bun/i);
    assert.match(result.stdout, /1=1\.4 2=1\.3/);
    assert.match(result.stdout, /bun run start/);
  });
});

test('create project wizard asks for the runtime catalog right after choosing github and offers only known runtimes', async () => {
  const requests = [];
  await withCliServer(async (req, res) => {
    requests.push(req.url);
    if (req.url === '/v1/project/plans') return jsonResponse(res, 200, { status: 'success', data: HTTP_PLAN_CATALOG });
    if (req.url === '/v1/projects/available') return jsonResponse(res, 200, { status: 'success', data: AVAILABLE_INSTANCES });
    if (req.url === '/v1/project/database/plans') return jsonResponse(res, 200, { status: 'success', data: DATABASE_PLAN_CATALOG });
    if (req.url === '/v1/git/runtime-catalog') {
      return jsonResponse(res, 200, { status: 'success', data: [{ id: 'other', label: 'Other', versions: [{ id: '1', label: '1' }] }, { id: 'bun', label: 'Bun', versions: [] }] });
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const stdin = ['gh-webapp', '', '1', '1', '2', '1'].join('\n');
    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Nenhum runtime disponivel para builds GitHub/);
    assert.doesNotMatch(result.stdout, /Porta da aplicacao/);
    assert.equal(requests.at(-1), '/v1/git/runtime-catalog');
  });
});

test('create project wizard shows field help when user types question mark', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_help_1' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      '?',
      'api-web',
      '',
      '1',
      '1',
      '1',
      '2',
      '8080',
      '1',
      'n',
      '1',
      's',
      'registry.example.com/team/api:1.0.0',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.name, 'api-web');
    assert.match(result.stdout, /Ajuda: Nome do projeto/);
    assert.match(result.stdout, /docs: https:\/\/docs\.zenifra\.com\/pt\/docs\/configuration/i);
    assert.match(result.stdout, /\[1\/\d+\] Nome do projeto\*/);
  });
});

test('create project wizard only shows http plans after selecting http type', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  const server = await withServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/project/plans') {
      jsonResponse(res, 200, { status: 'success', data: HTTP_PLAN_CATALOG });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/projects/available') {
      jsonResponse(res, 200, { status: 'success', data: AVAILABLE_INSTANCES });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/database/plans') {
      jsonResponse(res, 200, { status: 'success', data: DATABASE_PLAN_CATALOG });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  });
  try {
    const stdin = [
      'api-web',
      '',
      '1',
      '?',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase: server.apiBase, configDir, stdin });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Entrada interativa incompleta para o wizard/);
    assert.match(result.stdout, /\[4\/\d+\] Plano\*/);
    assert.match(result.stdout, /opcoes: 1=free \| 2=static \| 3=basic \| 4=premium \| 5=premium_plus \| 6=business \| 7=deep_learning_basic \| 8=deep_learning_premium/i);
    assert.doesNotMatch(result.stdout, /db-basic/i);
    assert.doesNotMatch(result.stdout, /db-premium/i);
    assert.doesNotMatch(result.stdout, /db-starter/i);
    assert.doesNotMatch(result.stdout, /db-enterprise/i);
    assert.doesNotMatch(result.stdout, /db-free/i);
  } finally {
    await server.close();
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create project wizard hides subdomain and network prompts for http basic plan', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_basic_http_1' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'api-basic',
      '',
      '1',
      '3',
      '1',
      '2',
      '8080',
      '2',
      'n',
      '5',
      'n',
      '1',
      's',
      'registry.example.com/team/api:1.0.0',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.plan, 'basic');
    assert.equal(body.config.subdomain, undefined);
    assert.deepEqual(body.config.network_access, {
      ingress_white_list: [{ cidr: '0.0.0.0/0', description: 'Allow all' }],
      ingress_black_list: [],
    });
    assert.doesNotMatch(result.stdout, /Subdomain personalizado/i);
    assert.doesNotMatch(result.stdout, /whitelist personalizada/i);
    assert.doesNotMatch(result.stdout, /blacklist de entrada/i);
    assert.doesNotMatch(result.stdout, /Ativar auto-scaling/i);
  });
});

test('create project wizard shows dynamic totals for a short http oci flow', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'proj_dynamic_1', domain: 'proj-dynamic.client.zenifra.com' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'asdasdasdsad',
      '',
      '1',
      '3',
      '1',
      '2',
      '80',
      '1',
      'n',
      'n',
      '1',
      's',
      'docker.io/nginx:perl',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /\[13\/14\] Image URL\*/);
    assert.match(result.stdout, /\[14\/14\] Confirmar criacao do projeto\* \[s\/n\]/);
    assert.doesNotMatch(result.stdout, /Capacidade de storage/);
    assert.deepEqual(body.config.storage, { persistent: false });
  });
});

test('create project wizard creates a postgresql project with transport shim fields', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'pg_1' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'db-app-01',
      '',
      '2',
      '1',
      '3',
      '4',
      '3',
      '20',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.plan, 'db-basic');
    assert.equal(body.payment_mode, 'yearly');
    assert.deepEqual(body.config, {
      type_project: 'postgresql',
      version: '18',
      instances: 3,
      storage: {
        persistent: true,
        capacity: 20,
      },
      envs: [],
      network_access: {
        ingress_white_list: [{ cidr: '0.0.0.0/0', description: 'Allow all' }],
        ingress_black_list: [],
      },
    });
  });
});

test('create project wizard locks db-free storage for postgresql', async () => {
  let body;
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 200, { status: 'success', data: { id: 'pg_free_1' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'db-free-app',
      '',
      '2',
      '5',
      '1',
      '4',
      '1',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(body.plan, 'db-free');
    assert.deepEqual(body.config.storage, {
      persistent: true,
      capacity: 1,
    });
    assert.doesNotMatch(result.stdout, /Capacidade de storage do banco/i);
  });
});

test('create project wizard can be cancelled at the confirmation step', async () => {
  let createCalls = 0;
  await withWizardCatalogServer(async (req, res) => {
    createCalls += 1;
    jsonResponse(res, 200, { status: 'success', data: { id: 'should-not-happen' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'api-web',
      '',
      '1',
      '1',
      '1',
      '2',
      '8080',
      '1',
      'n',
      '1',
      's',
      'registry.example.com/team/api:1.0.0',
      'n',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(createCalls, 0);
    assert.match(result.stdout, /Operacao cancelada pelo usuario/);
    assert.match(result.stdout, /\[\d+\/\d+\] Confirmar criacao do projeto\* \[s\/n\]/);
  });
});

test('create project wizard closes the tty and prints a success table with full domain url', async () => {
  await withWizardCatalogServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        id: 'proj_tty_1',
        domain: 'proj-tty.client.zenifra.com',
        api_key: 'api_key_tty_123',
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCliPty(['create', 'project'], {
      apiBase,
      configDir,
      interactions: [
        { waitFor: /Nome do projeto/, send: 'api-web\n' },
        { waitFor: /Descricao/, send: '\n' },
        { waitFor: /Tipo do projeto/, send: '1\n' },
        { waitFor: /Plano/, send: '3\n' },
        { waitFor: /Modo de pagamento/, send: '1\n' },
        { waitFor: /Origem do deploy HTTP/, send: '2\n' },
        { waitFor: /Porta da aplicacao/, send: '8080\n' },
        { waitFor: /Quantidade de instancias/, send: '1\n' },
        { waitFor: /Storage persistente/, send: 'n\n' },
        { waitFor: /Deseja adicionar variaveis de ambiente/, send: 's\n' },
        { waitFor: /Nome da env/, send: 'PORT\n' },
        { waitFor: /Valor da env/, send: '8080\n' },
        { waitFor: /Deseja adicionar mais um item/, send: 'n\n' },
        { waitFor: /Exposicao HTTP/, send: '1\n' },
        { waitFor: /Imagem publica/, send: 's\n' },
        { waitFor: /Image URL/, send: 'registry.example.com/team/api:1.0.0\n' },
        { waitFor: /Confirmar criacao do projeto/, send: 's\n' },
      ],
    });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /\r?\n\r?\nCampo\s+Valor/);
    assert.match(result.stdout, /Projeto\s+proj_tty_1/);
    assert.match(result.stdout, /Dominio\s+https:\/\/proj-tty\.client\.zenifra\.com/);
    assert.match(result.stdout, /API key\s+api_key_tty_123/);
  });
});

test('projects create fails with a migration message', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['projects', 'create'], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Comando removido\. Use "zenifra create project"\./);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('projects create --help fails with a migration message', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['projects', 'create', '--help'], { configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Comando removido\. Use "zenifra create project"\./);
    assert.match(result.stderr, /zenifra help create project|zenifra create project --help/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

function answerDatabaseProjectType(req, res) {
  const types = { proj_valkey: 'valkey', proj_pg: 'postgresql', proj_http: 'http' };
  const match = /^\/v1\/project\/(proj_[a-z]+)$/.exec(req.url);
  if (req.method !== 'GET' || !match || !types[match[1]]) return false;
  jsonResponse(res, 200, { status: 'success', data: { id: match[1], name: 'banco', status: 'running', type_project: types[match[1]] } });
  return true;
}

test('database commands expose specific help without authentication', async () => {
  const commands = [
    ['database'],
    ['database', 'status'],
    ['database', 'connection'],
    ['database', 'credentials'],
    ['database', 'credentials', 'rotate'],
    ['database', 'credentials', 'status'],
  ];
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));

  try {
    for (const command of commands) {
      const result = await runCli([...command, '--help'], { configDir, envApiKey: null });
      assert.equal(result.code, 0, `${command.join(' ')}\n${result.stderr}`);
      assert.match(result.stdout, new RegExp(`zenifra ${command.join(' ')}`));
      assert.match(result.stdout, /Examples:/);
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('database commands show help instead of making requests when arguments are missing', async () => {
  const commands = [
    ['database', 'status'],
    ['database', 'connection'],
    ['database', 'credentials', 'rotate'],
    ['database', 'credentials', 'status'],
  ];
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));

  try {
    for (const command of commands) {
      const result = await runCli(command, { configDir, envApiKey: apiKey });
      assert.equal(result.code, 1, `${command.join(' ')}\n${result.stderr}`);
      assert.match(result.stdout, /Zenifra CLI - database/);
      assert.match(result.stdout, /Usage:/);
      assert.equal(result.stderr, '');
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('database status and connection for Key Value preserve public response fields and masking', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (answerDatabaseProjectType(req, res)) return;
    if (req.method === 'GET' && req.url === '/v1/managed-services/proj_valkey/status') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          id: 'proj_valkey',
          status: 'running',
          engine: 'valkey',
          profile: 'cache',
          version: '9.1.1',
          persistence: false,
          instances: 1,
        },
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/managed-services/proj_valkey/connection') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          host: 'valkey.example.com',
          port: 6380,
          username: 'default',
          tls: true,
          connection_string: 'valkeys://default:********@valkey.example.com:6380/0',
        },
      });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const status = await runCli(['database', 'status', '--project', 'proj_valkey'], { apiBase, configDir });
    assert.equal(status.code, 0, status.stderr);
    assert.match(status.stdout, /running/);
    assert.match(status.stdout, /Cache/);
    assert.match(status.stdout, /9\.1\.1/);

    const connection = await runCli(['database', 'connection', '--project', 'proj_valkey', '--json'], { apiBase, configDir });
    assert.equal(connection.code, 0, connection.stderr);
    const payload = JSON.parse(connection.stdout);
    assert.equal(payload.connection_string, 'valkeys://default:********@valkey.example.com:6380/0');
    assert.doesNotMatch(connection.stdout, /secret-value|password-value/);
  });
});

test('database credential rotation for Key Value sends idempotency key and returns the accepted operation', async () => {
  let receivedKey;
  let receivedBody;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (answerDatabaseProjectType(req, res)) return;
    assert.equal(req.method, 'PATCH');
    assert.equal(req.url, '/v1/managed-services/proj_valkey/credentials');
    receivedKey = req.headers['idempotency-key'];
    receivedBody = await readJson(req);
    jsonResponse(res, 202, { status: 'accepted', data: { operation_id: 'rotation_123', state: 'accepted' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'database', 'credentials', 'rotate',
      '--project', 'proj_valkey',
      '--idempotency-key', 'valkey-rotation-key-001',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(receivedKey, 'valkey-rotation-key-001');
    assert.deepEqual(receivedBody, {});
    assert.match(result.stdout, /rotation_123/);
    assert.match(result.stdout, /accepted/);
  });
});

test('database credential status for Key Value returns the new connection only after completion', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (answerDatabaseProjectType(req, res)) return;
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/managed-services/proj_valkey/credential-rotations/rotation_123');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        operation_id: 'rotation_123',
        state: 'completed',
        credential_version: 2,
        username: 'default',
        host: 'valkey.example.com',
        port: 6380,
        tls: true,
        connection_string: 'valkeys://default:rotated-secret@valkey.example.com:6380/0',
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'database', 'credentials', 'status',
      '--project', 'proj_valkey',
      '--operation', 'rotation_123',
      '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).connection_string, 'valkeys://default:rotated-secret@valkey.example.com:6380/0');
    const profiles = await readFile(join(configDir, 'profiles.json'), 'utf8').catch(() => '');
    assert.doesNotMatch(profiles, /rotated-secret/);
  });
});

test('database credential rotation for Key Value waits through accepted and running states', async () => {
  let statusCalls = 0;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (answerDatabaseProjectType(req, res)) return;
    if (req.method === 'PATCH' && req.url === '/v1/managed-services/proj_valkey/credentials') {
      jsonResponse(res, 202, { status: 'accepted', data: { operation_id: 'rotation_wait', state: 'accepted' } });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/managed-services/proj_valkey/credential-rotations/rotation_wait') {
      statusCalls += 1;
      if (statusCalls === 1) {
        jsonResponse(res, 200, { status: 'success', data: { operation_id: 'rotation_wait', state: 'running' } });
        return;
      }
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          operation_id: 'rotation_wait',
          state: 'completed',
          connection_string: 'valkeys://default:waited-secret@valkey.example.com:6380/0',
        },
      });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'database', 'credentials', 'rotate',
      '--project', 'proj_valkey',
      '--idempotency-key', 'valkey-rotation-wait-001',
      '--wait',
      '--interval', '0.1',
      '--timeout', '2',
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(statusCalls, 2);
    assert.match(result.stdout, /waited-secret/);
  });
});

test('auth api-key stores the local profile store with owner-only permissions', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));

  try {
    const result = await runCli(['auth', 'api-key', '--key', apiKey], { configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    const mode = (await stat(join(configDir, 'profiles.json'))).mode & 0o777;
    assert.equal(mode, 0o600);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('create project wizard supports Key Value, Cache and Queue without invalid storage fields', async () => {
  const cases = [
    {
      name: 'key-value',
      expected: {
        type_project: 'valkey',
        profile: 'key_value',
        version: '9.1.1',
        storage: { persistent: true, capacity: 1 },
      },
      stdin: ['key-value', '', '4', '1', '1', '1', 's'],
    },
    {
      name: 'cache',
      expected: {
        type_project: 'valkey',
        profile: 'cache',
        version: '9.1.1',
      },
      stdin: ['cache', '', '5', '1', '1', 's'],
    },
    {
      name: 'queue',
      expected: {
        type_project: 'valkey',
        profile: 'queue',
        version: '9.1.1',
        storage: { persistent: true, capacity: 1 },
      },
      stdin: ['queue', '', '6', '1', '1', '1', 's'],
    },
  ];

  for (const item of cases) {
    let body;
    await withWizardCatalogServer(async (req, res) => {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/project');
      assert.match(req.headers['idempotency-key'], /^[0-9a-f-]{36}$/);
      body = await readJson(req);
      jsonResponse(res, 201, { status: 'success', data: { project_id: `proj_${item.name}` } });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli(['create', 'project'], {
        apiBase,
        configDir,
        stdin: `${item.stdin.join('\n')}\n`,
      });

      assert.equal(result.code, 0, `${item.name}\n${result.stdout}\n${result.stderr}`);
      assert.deepEqual(body.config, item.expected);
      assert.match(result.stdout, /Key Value|Cache|Queue/);
      assert.doesNotMatch(result.stdout, /valkey/i);
      assert.doesNotMatch(result.stdout, /acesso de rede|CIDR/i);
      if (item.name === 'cache') assert.doesNotMatch(result.stdout, /Capacidade de storage/i);
      assert.match(result.stdout, item.name === 'cache' ? /\[6\/6\] Confirmar criacao/ : /\[7\/7\] Confirmar criacao/);
    });
  }
});

test('project healthcheck help covers all subcommands and required flags', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const result = await runCli(['help', 'project', 'healthcheck'], { configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /zenifra project healthcheck get --project <id> \[--json\]/);
    assert.match(result.stdout, /zenifra project healthcheck set --project <id> --path \/health \[--json\]/);
    assert.match(result.stdout, /zenifra project healthcheck disable --project <id> \[--json\]/);
    assert.match(result.stdout, /zenifra project healthcheck failures --project <id> \[--page <n>\] \[--limit <n>\] \[--json\]/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('project healthcheck commands dispatch to public endpoints and keep text output safe', async () => {
  const healthcheck = {
    available: true,
    healthcheck: {
      enabled: true,
      path: '/health',
      status: 'healthy',
      last_check_at: '2026-08-31T12:00:00.000Z',
      last_failure_at: null,
    },
    interval_seconds: 60,
    retention_days: 30,
  };
  const failures = {
    failures: [{
      occurred_at: '2026-08-31T12:00:00.000Z',
      status_code: 503,
    }],
    pagination: { page: 2, limit: 10, total: 11, total_pages: 2 },
  };
  const calls = [];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    calls.push({ method: req.method, url: req.url });

    if (req.method === 'GET' && req.url === '/v1/project/proj_1/healthcheck') {
      jsonResponse(res, 200, { status: 'success', data: healthcheck });
      return;
    }
    if (req.method === 'PATCH' && req.url === '/v1/project/proj_1/healthcheck') {
      const body = await readJson(req);
      const requestedHealthcheck = body.healthcheck;
      assert.deepEqual(body, requestedHealthcheck.enabled
        ? { healthcheck: { enabled: true, path: '/ready' } }
        : { healthcheck: { enabled: false } });
      jsonResponse(res, 200, {
        status: 'success',
        data: requestedHealthcheck.enabled
          ? { healthcheck: { enabled: true, path: requestedHealthcheck.path }, interval_seconds: 60, retention_days: 30 }
          : { healthcheck: { enabled: false, path: '/health' }, interval_seconds: 60, retention_days: 30 },
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_1/healthcheck/failures?page=2&limit=10') {
      jsonResponse(res, 200, { status: 'success', data: failures });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    const getText = await runCli(['project', 'healthcheck', 'get', '--project', 'proj_1'], { apiBase, configDir });
    assert.equal(getText.code, 0, getText.stderr);
    assert.match(getText.stdout, /Status\s+ativo/);
    assert.match(getText.stdout, /Rota\s+\/health/);
    assert.match(getText.stdout, /Verificacao\s+healthy/);
    assert.match(getText.stdout, /Ultima verificacao\s+2026-08-31T12:00:00.000Z/);

    const getJson = await runCli(['project', 'healthcheck', 'get', '--project', 'proj_1', '--json'], { apiBase, configDir });
    assert.equal(getJson.code, 0, getJson.stderr);
    assert.deepEqual(JSON.parse(getJson.stdout), healthcheck);

    const setText = await runCli(['project', 'healthcheck', 'set', '--project', 'proj_1', '--path', '/ready'], { apiBase, configDir });
    assert.equal(setText.code, 0, setText.stderr);
    assert.match(setText.stdout, /Verificacao de saude ativada/);
    assert.match(setText.stdout, /Rota: \/ready/);

    const disableJson = await runCli(['project', 'healthcheck', 'disable', '--project', 'proj_1', '--json'], { apiBase, configDir });
    assert.equal(disableJson.code, 0, disableJson.stderr);
    assert.deepEqual(JSON.parse(disableJson.stdout), {
      healthcheck: { enabled: false, path: '/health' },
      interval_seconds: 60,
      retention_days: 30,
    });

    const failuresText = await runCli([
      'project', 'healthcheck', 'failures', '--project', 'proj_1', '--page', '2', '--limit', '10',
    ], { apiBase, configDir });
    assert.equal(failuresText.code, 0, failuresText.stderr);
    assert.match(failuresText.stdout, /503/);
    assert.match(failuresText.stdout, /Pagina 2 de 2 - 11 falha\(s\)/);
    assert.doesNotMatch(failuresText.stdout, /cluster|pod|deployment|internal/i);

    const failuresJson = await runCli([
      'project', 'healthcheck', 'failures', '--project', 'proj_1', '--page', '2', '--limit', '10', '--json',
    ], { apiBase, configDir });
    assert.equal(failuresJson.code, 0, failuresJson.stderr);
    assert.deepEqual(JSON.parse(failuresJson.stdout), failures);
  });

  assert.deepEqual(calls, [
    { method: 'GET', url: '/v1/project/proj_1/healthcheck' },
    { method: 'GET', url: '/v1/project/proj_1/healthcheck' },
    { method: 'PATCH', url: '/v1/project/proj_1/healthcheck' },
    { method: 'PATCH', url: '/v1/project/proj_1/healthcheck' },
    { method: 'GET', url: '/v1/project/proj_1/healthcheck/failures?page=2&limit=10' },
    { method: 'GET', url: '/v1/project/proj_1/healthcheck/failures?page=2&limit=10' },
  ]);
});

test('project healthcheck validates path and pagination before requesting the API', async () => {
  const invalidCases = [
    [['project', 'healthcheck', 'set', '--project', 'proj_1'], /Zenifra CLI - project healthcheck set/],
    [['project', 'healthcheck', 'set', '--project', 'proj_1', '--path', 'https://example.com/health'], /rota absoluta/],
    [['project', 'healthcheck', 'set', '--project', 'proj_1', '--path', '/health?token=secret'], /rota absoluta/],
    [['project', 'healthcheck', 'failures', '--project', 'proj_1', '--page', '0'], /--page.*inteiro positivo/],
    [['project', 'healthcheck', 'failures', '--project', 'proj_1', '--limit', '101'], /--limit entre 1 e 100/],
  ];

  for (const [args, expected] of invalidCases) {
    const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
    try {
      const result = await runCli(args, { configDir });
      assert.equal(result.code, 1, `${args.join(' ')}\n${result.stderr}`);
      assert.match(result.stderr || result.stdout, expected);
    } finally {
      await rm(configDir, { recursive: true, force: true });
    }
  }
});

test('whoami identifies the active profile and selected organization without exposing credentials', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/organizations');
    assert.equal(req.headers.authorization, 'Bearer user-access-token');
    jsonResponse(res, 200, {
      status: 'success',
      data: [{ id: 'org_123', name: 'Minha organizacao' }],
    });
  }, async ({ apiBase, configDir }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'staging',
      profiles: {
        staging: {
          name: 'staging',
          authMode: 'access_token',
          apiBaseUrl: apiBase,
          accessToken: 'user-access-token',
          selectedOrganizationId: 'org_123',
        },
      },
    });

    const text = await runCli(['whoami'], { apiBase, configDir, envApiKey: null });
    const json = await runCli(['whoami', '--json'], { apiBase, configDir, envApiKey: null });

    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stdout, /Perfil: staging/);
    assert.match(text.stdout, /Organizacao: Minha organizacao \(org_123\)/);
    assert.doesNotMatch(text.stdout, /user-access-token|api_key|credential/i);
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), {
      profile: 'staging',
      api_base_url: apiBase,
      authentication_mode: 'access_token',
      selected_organization_id: 'org_123',
      organization_name: 'Minha organizacao',
    });
    assert.doesNotMatch(json.stdout, /user-access-token/);
  });
});

test('whoami clearly reports an unset organization without making an organization request', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'staging',
      profiles: {
        staging: {
          name: 'staging',
          authMode: 'api_key',
          apiBaseUrl: 'https://api.example.test/v1',
          apiKey,
        },
      },
    });

    const result = await runCli(['whoami'], { configDir, envApiKey: null });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Perfil: staging/);
    assert.match(result.stdout, /Organizacao: nao selecionada/);
    assert.doesNotMatch(result.stdout, new RegExp(apiKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('project stop and resume read the project state after one direct mutation', async () => {
  const calls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    calls.push({ method: req.method, url: req.url });
    if (req.method === 'PATCH' && req.url === '/v1/project/proj_123/stop') {
      jsonResponse(res, 200, { status: 'success', data: { status: 'stopped' } });
      return;
    }
    if (req.method === 'PATCH' && req.url === '/v1/project/proj_123/resume') {
      jsonResponse(res, 200, { status: 'success', data: { status: 'running' } });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_123') {
      const status = calls.at(-2)?.url.endsWith('/stop') ? 'stopped' : 'running';
      jsonResponse(res, 200, { status: 'success', data: { id: 'proj_123', name: 'api-web', status } });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const stopped = await runCli(['project', 'stop', '--project', 'proj_123'], { apiBase, configDir });
    const resumed = await runCli(['project', 'resume', '--project', 'proj_123', '--json'], { apiBase, configDir });

    assert.equal(stopped.code, 0, stopped.stderr);
    assert.match(stopped.stdout, /Status: stopped/);
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.deepEqual(JSON.parse(resumed.stdout), { id: 'proj_123', name: 'api-web', status: 'running' });
  });

  assert.deepEqual(calls, [
    { method: 'PATCH', url: '/v1/project/proj_123/stop' },
    { method: 'GET', url: '/v1/project/proj_123' },
    { method: 'PATCH', url: '/v1/project/proj_123/resume' },
    { method: 'GET', url: '/v1/project/proj_123' },
  ]);
});

test('plans recognizes the public Scheduled Jobs catalog and keeps the grouped JSON envelope', async () => {
  const jobPlans = [
    {
      plan: 'job-basic',
      price_per_minute: 2.5,
      currency: 'brl',
      payment_mode: 'per_minute',
      features: ['500m CPU', '512Mi memory'],
    },
    {
      plan: 'job-precise',
      price_per_minute: 123.4567,
      currency: 'brl',
      payment_mode: 'per_minute',
      features: ['1 CPU', '1Gi memory'],
    },
    {
      plan: 'job-unknown',
      price_per_minute: null,
      currency: 'brl',
      payment_mode: 'per_minute',
      features: [],
    },
  ];

  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/job/plans');
    assert.equal(req.headers.authorization, undefined);
    jsonResponse(res, 200, { status: 'success', data: jobPlans });
  }, async ({ apiBase, configDir }) => {
    const text = await runCli(['plans', '--type', 'job'], { apiBase, configDir, envApiKey: null });
    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stdout, /Jobs agendados/);
    assert.match(text.stdout, /job-basic/);
    assert.match(text.stdout, /R\$[\s\u00a0]*0,025/);
    const preciseRow = text.stdout.split('\n').find((line) => line.includes('job-precise'));
    assert.ok(preciseRow);
    assert.match(preciseRow, /R\$[\s\u00a0]*1,234567/);
    const unknownRow = text.stdout.split('\n').find((line) => line.includes('job-unknown'));
    assert.ok(unknownRow);
    assert.match(unknownRow, /\s-\s*$/);
    assert.match(text.stdout, /por minuto/i);
    assert.match(text.stdout, /Features/);
    assert.doesNotMatch(text.stdout, /Recursos/);
    assert.doesNotMatch(text.stdout, /namespace|runtime_name|k8s/i);

    const json = await runCli(['plans', '--type', 'job', '--json'], { apiBase, configDir, envApiKey: null });
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), {
      http: [],
      database: [],
      storage: [],
      job: jobPlans,
    });
  });
});

test('project runs cancel sends the public cancellation request and hides runtime details', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project/job_project_1/job-runs/run_1/cancel');
    const body = await readJson(req);
    assert.deepEqual(body, {});
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        run: {
          id: 'run_1',
          status: 'cancelled',
          billed_minutes: 2,
          value: 400,
          total_amount: 400,
          runtime_name: 'internal-job-123',
          namespace: 'private-namespace',
        },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'runs', 'cancel',
      '--project', 'job_project_1',
      '--run', 'run_1',
    ], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, 'Execucao: cancelled\n');
    assert.doesNotMatch(result.stdout, /internal-job-123|private-namespace|namespace|runtime_name/i);

    const json = await runCli([
      'project', 'runs', 'cancel', '--project', 'job_project_1', '--run', 'run_1', '--json',
    ], { apiBase, configDir });
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), {
      run: { id: 'run_1', status: 'cancelled', billed_minutes: 2 },
    });
    assert.doesNotMatch(json.stdout, /internal-job-123|private-namespace|namespace|runtime_name|value|total_amount/i);
  });
});

test('project runs cancel reports an unavailable cancellation without retrying or printing success', async () => {
  const unavailableMessage = 'This execution cannot be cancelled safely. Wait for it to finish or reach its time limit.';
  let cancellationRequests = 0;

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project/job_project_1/job-runs/run_old/cancel');
    cancellationRequests += 1;
    jsonResponse(res, 409, {
      status: 'failed',
      code: 'JOB_RUN_CANCELLATION_UNAVAILABLE',
      message: unavailableMessage,
    });
  }, async ({ apiBase, configDir }) => {
    const text = await runCli([
      'project', 'runs', 'cancel', '--project', 'job_project_1', '--run', 'run_old',
    ], { apiBase, configDir });
    assert.equal(text.code, 1);
    assert.equal(text.stdout, '');
    assert.equal(text.stderr, `${unavailableMessage}\n`);
    assert.equal(cancellationRequests, 1);
    assert.doesNotMatch(text.stderr, /Execucao:|"status"/i);

    const json = await runCli([
      'project', 'runs', 'cancel', '--project', 'job_project_1', '--run', 'run_old', '--json',
    ], { apiBase, configDir });
    assert.equal(json.code, 1);
    assert.equal(json.stdout, '');
    assert.equal(json.stderr, `${unavailableMessage}\n`);
    assert.equal(cancellationRequests, 2);
    assert.doesNotMatch(json.stderr, /Execucao:|"status"/i);
  });
});

test('create project wizard creates a Job without payment, source, command or argument prompts', async () => {
  let body;
  const jobPlans = [{
    plan: 'job-basic',
    price_per_minute: 2,
    payment_mode: 'per_minute',
    currency: 'brl',
    features: ['500m CPU', '512Mi memory'],
  }];

  await withWizardCatalogServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/project/job/plans') {
      jsonResponse(res, 200, { status: 'success', data: jobPlans });
      return;
    }

    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 201, { status: 'success', data: { id: 'job_project_1' } });
  }, async ({ apiBase, configDir }) => {
    const stdin = [
      'nightly-job',
      '',
      'job',
      '1',
      'registry.example.com/team/job:1.0.0',
      'n',
      '1',
      'n',
      '0 3 * * *',
      's',
    ].join('\n');

    const result = await runCli(['create', 'project'], { apiBase, configDir, stdin });

    assert.equal(result.code, 0, `${result.stderr}\n${result.stdout}`);
    assert.equal(body.payment_mode, 'per_minute');
    assert.deepEqual(body.config.image, { url: 'registry.example.com/team/job:1.0.0', is_public: true });
    assert.deepEqual(body.config.job, { cron: '0 3 * * *' });
    assert.equal(body.config.job.command, undefined);
    assert.equal(body.config.job.args, undefined);
    assert.doesNotMatch(result.stdout, /Modo de pagamento|Origem do Job|Comando opcional|Argumentos opcionais/);
  });
});

test('create project accepts a scheduled Job and sends only its public configuration', async () => {
  let body;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/project');
    body = await readJson(req);
    jsonResponse(res, 201, {
      status: 'success',
      data: {
        id: 'job_project_1',
        name: 'nightly-report',
        runtime_name: 'internal-job-123',
        namespace: 'private-namespace',
      },
    });
  }, async ({ apiBase, configDir }) => {
    const config = {
      type_project: 'job',
      image: { url: `ghcr.io/example/report@sha256:${'a'.repeat(64)}`, is_public: true },
      envs: [{ name: 'MODE', value: 'daily' }],
      storage: { persistent: false, capacity: 1 },
      job: { cron: '0 * * * *' },
    };
    const result = await runCli([
      'create', 'project',
      '--name', 'nightly-report',
      '--plan', 'job-basic',
      '--payment-mode', 'per_minute',
      '--config', JSON.stringify(config),
    ], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(body, {
      name: 'nightly-report',
      plan: 'job-basic',
      payment_mode: 'per_minute',
      config,
    });
    assert.match(result.stdout, /job_project_1/);
    assert.doesNotMatch(result.stdout, /internal-job-123|private-namespace|namespace|runtime_name/i);
  });
});

test('create project rejects invalid scheduled Job fields before calling the API', async () => {
  const cases = [
    {
      plan: 'job-basic',
      paymentMode: 'hourly',
      config: { type_project: 'job', job: { cron: '0 * * * *' } },
      expected: /per_minute|modo de pagamento/i,
    },
    {
      plan: 'job-basic',
      paymentMode: 'per_minute',
      config: { type_project: 'job', instances: 1, job: { cron: '0 * * * *' } },
      expected: /nao aceita|não aceita|instances/i,
    },
    {
      plan: 'job-basic',
      paymentMode: 'per_minute',
      config: { type_project: 'job', job: { cron: '0 * *' } },
      expected: /cron.*cinco|cinco.*campo/i,
    },
    {
      plan: 'job-basic',
      paymentMode: 'per_minute',
      config: {
        type_project: 'job',
        image: { url: 'ghcr.io/example/report:1.0.0', is_public: true },
        envs: [],
        storage: { persistent: false, capacity: 1 },
        job: { cron: '0 * * * *', command: ['node'] },
      },
      expected: /nao aceita.*config\.job\.command|imagem.*comando/i,
    },
  ];

  for (const item of cases) {
    let postCalls = 0;
    await withCliServer(async (req, res) => {
      if (req.method === 'POST' && req.url === '/v1/project') postCalls += 1;
      jsonResponse(res, 500, { status: 'failed', message: 'unexpected API call' });
    }, async ({ apiBase, configDir }) => {
      const result = await runCli([
        'create', 'project',
        '--name', 'invalid-job',
        '--plan', item.plan,
        '--payment-mode', item.paymentMode,
        '--config', JSON.stringify(item.config),
      ], { apiBase, configDir });

      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, item.expected);
      assert.equal(postCalls, 0);
    });
  }
});

test('projects lists Jobs and project info omits HTTP exposure fields for Jobs', async () => {
  const jobProject = {
    id: 'job_project_1',
    name: 'nightly-report',
    status: 'running',
    type_project: 'job',
    plan: 'job-basic',
    payment_mode: 'per_minute',
    domain: 'must-not-show.example.com',
    url: 'https://must-not-show.example.com',
    exposure: 'public',
    port: 8080,
    instances: 3,
    runtime_name: 'internal-job-123',
    namespace: 'private-namespace',
    job: { cron: '0 * * * *' },
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/project?type=job&page=1&limit=15') {
      jsonResponse(res, 200, { status: 'success', data: { projects: [jobProject], pagination: { page: 1, pages: 1, total: 1 } } });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/job_project_1') {
      jsonResponse(res, 200, { status: 'success', data: jobProject });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const projects = await runCli(['projects', '--type', 'job'], { apiBase, configDir });
    assert.equal(projects.code, 0, projects.stderr);
    assert.match(projects.stdout, /nightly-report/);
    assert.match(projects.stdout, /job/);

    const info = await runCli(['project', 'info', '--project', 'job_project_1'], { apiBase, configDir });
    assert.equal(info.code, 0, info.stderr);
    assert.match(info.stdout, /Agendamento|Cron/);
    assert.doesNotMatch(info.stdout, /URL:|Exposicao:|Porta:|Instancias:|must-not-show|internal-job-123|private-namespace/i);

    const infoJson = await runCli(['project', 'info', '--project', 'job_project_1', '--json'], { apiBase, configDir });
    assert.equal(infoJson.code, 0, infoJson.stderr);
    const publicInfo = JSON.parse(infoJson.stdout);
    for (const key of ['domain', 'url', 'exposure', 'port', 'instances', 'runtime_name', 'namespace']) {
      assert.equal(publicInfo[key], undefined, key);
    }
    assert.deepEqual(publicInfo.job, { cron: '0 * * * *' });
  });
});

test('project delete requires --yes before making the single delete request', async () => {
  let deleteCalls = 0;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'DELETE');
    assert.equal(req.url, '/v1/project/proj_123');
    deleteCalls += 1;
    jsonResponse(res, 200, { status: 'success', message: 'project removed' });
  }, async ({ apiBase, configDir }) => {
    const missingConfirmation = await runCli(['project', 'delete', '--project', 'proj_123'], { apiBase, configDir });
    assert.equal(missingConfirmation.code, 1);
    assert.match(missingConfirmation.stderr, /--yes/);
    assert.equal(deleteCalls, 0);

    const confirmed = await runCli(['project', 'delete', '--project', 'proj_123', '--yes', '--json'], { apiBase, configDir });
    assert.equal(confirmed.code, 0, confirmed.stderr);
    assert.deepEqual(JSON.parse(confirmed.stdout), { status: 'success', message: 'project removed' });
    assert.equal(deleteCalls, 1);
  });
});

test('plans render HTTP capabilities for people while JSON preserves the API payload', async () => {
  const plans = [{
    plan: 'basic',
    prices: { hourly: 0, monthly: 0, yearly: 0 },
    features: ['2 instancias'],
    capabilities: { logs: true, metrics: true, healthcheck: false, autoscaling: false, custom_subdomain: true, network_access: false },
  }];
  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/plans');
    jsonResponse(res, 200, { status: 'success', data: plans });
  }, async ({ apiBase, configDir }) => {
    const text = await runCli(['plans', '--type', 'http'], { apiBase, configDir, envApiKey: null });
    const json = await runCli(['plans', '--type', 'http', '--json'], { apiBase, configDir, envApiKey: null });

    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stdout, /Capacidades/);
    assert.match(text.stdout, /logs, metricas, subdominio personalizado/);
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout).http, plans);
  });
});

test('build logs explain when only a summary was available while JSON remains unchanged', async () => {
  const payload = {
    logs: [{ sequence: 1, timestamp: '2026-09-12T12:00:00.000Z', step: 'build', message: 'Publication finished.', source: 'summary' }],
    next_cursor: 1,
    status: 'success',
    finished: true,
  };
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/git/providers') {
      jsonResponse(res, 404, { status: 'failed', message: 'route not found' });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_123') {
      jsonResponse(res, 200, {
        status: 'success',
        data: { github: { repository_owner: 'zenifra', repository_name: 'zenifra-cli', branch: 'main' } },
      });
      return;
    }
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_123/github/builds/build_123/logs?cursor=0&limit=200');
    jsonResponse(res, 200, { status: 'success', data: payload });
  }, async ({ apiBase, configDir, requests }) => {
    const text = await runCli(['builds', 'logs', '--project', 'proj_123', '--build', 'build_123'], { apiBase, configDir });
    const json = await runCli(['builds', 'logs', '--project', 'proj_123', '--build', 'build_123', '--json'], { apiBase, configDir });

    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stdout, /resumo/);
    assert.match(text.stdout, /eventos detalhados.*nao estavam disponiveis/i);
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), payload);
    assert.deepEqual(requests.map(({ method, url }) => `${method} ${url}`), [
      'GET /v1/git/providers',
      'GET /v1/project/proj_123',
      'GET /v1/project/proj_123/github/builds/build_123/logs?cursor=0&limit=200',
      'GET /v1/git/providers',
      'GET /v1/project/proj_123',
      'GET /v1/project/proj_123/github/builds/build_123/logs?cursor=0&limit=200',
    ]);
  });
});

test('idempotency key length and character errors are classified locally without sending mutations', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const length = await runCli([
      'create', 'project', '--name', 'api-web', '--plan', 'free', '--payment-mode', 'hourly',
      '--config', '{"type_project":"http","exposure":"public"}', '--idempotency-key', 'short',
    ], { configDir });
    const character = await runCli([
      'valkey', 'credentials', 'rotate', '--project', 'proj_123', '--idempotency-key', 'valid-key-value!001',
    ], { configDir });

    assert.equal(length.code, 1);
    assert.match(length.stderr, /entre 16 e 200 caracteres/);
    assert.equal(character.code, 1);
    assert.match(character.stderr, /caractere invalido na posicao 16/i);
    assert.doesNotMatch(character.stderr, /valid-key-value!001/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('whoami reports API-key environment override as the effective authentication context', async () => {
  await withCliServer(async (_req, _res) => {
    throw new Error('whoami must not request organizations when an API key overrides the profile');
  }, async ({ apiBase, configDir, requests }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'staging',
      profiles: {
        staging: {
          name: 'staging',
          authMode: 'access_token',
          apiBaseUrl: apiBase,
          accessToken: 'saved-user-token',
          selectedOrganizationId: 'org_saved_profile',
        },
      },
    });

    const result = await runCli(['whoami', '--json'], { apiBase, configDir, envApiKey: apiKey });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      profile: 'staging',
      api_base_url: apiBase,
      authentication_mode: 'api_key',
      selected_organization_id: null,
      organization_name: null,
    });
    assert.doesNotMatch(result.stdout, /saved-user-token|org_saved_profile/);
    assert.equal(requests.length, 0);
  });
});

test('project lifecycle JSON readback masks project secrets like project info', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'PATCH' && req.url === '/v1/project/proj_secret/stop') {
      jsonResponse(res, 200, { status: 'success' });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_secret') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          id: 'proj_secret',
          status: 'stopped',
          api_key: 'project-api-key-secret',
          connection_string: 'connection-secret',
          envs: [{ name: 'ACCESS_TOKEN', value: 'environment-secret' }],
        },
      });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['project', 'stop', '--project', 'proj_secret', '--json'], { apiBase, configDir });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      id: 'proj_secret',
      status: 'stopped',
      api_key: '********',
      connection_string: '********',
      envs: [{ name: 'ACCESS_TOKEN', value: '********' }],
    });
    assert.doesNotMatch(result.stdout, /project-api-key-secret|connection-secret|environment-secret/);
  });
});

test('Valkey rotation rejects an explicitly empty idempotency key without generating a replacement', async () => {
  let requests = 0;
  await withCliServer(async (_req, res) => {
    requests += 1;
    jsonResponse(res, 202, { status: 'accepted', data: { operation_id: 'rotation_should_not_exist' } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'valkey', 'credentials', 'rotate', '--project', 'proj_123', '--idempotency-key=',
    ], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /entre 16 e 200 caracteres/);
    assert.equal(requests, 0);
  });
});

test('create project wizard configures manual, tag, and release modes without combining deploy triggers', async () => {
  const scenarios = [
    {
      mode: 'manual',
      answer: '1',
      expected: { auto_deploy: false },
    },
    {
      mode: 'tag',
      answer: '3',
      tagPattern: 'v*',
      expected: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'tag', tag_pattern: 'v*', include_prereleases: false },
      },
    },
    {
      mode: 'release',
      answer: '4',
      tagPattern: 'v*',
      includePrereleases: true,
      expected: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'release', tag_pattern: 'v*', include_prereleases: true },
      },
    },
  ];

  for (const scenario of scenarios) {
    let body;
    await withWizardCatalogServer(async (req, res) => {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/project');
      body = await readJson(req);
      jsonResponse(res, 201, { status: 'success', data: { id: `proj_${scenario.mode}` } });
    }, async ({ apiBase, configDir }) => {
      const answers = [
        'wizard-app',
        '',
        '1',
        '1',
        '2',
        '1',
        '3000',
        '1',
        'n',
        '1',
        'example-team',
        'sample-app',
        'main',
        'nodejs',
        '24',
        scenario.answer,
      ];
      if (scenario.tagPattern) answers.push(scenario.tagPattern);
      if (scenario.includePrereleases !== undefined) answers.push(String(scenario.includePrereleases ? 's' : 'n'));
      answers.push('npm start', '', 'npm run build', 's');

      const result = await runCli(['create', 'project'], { apiBase, configDir, stdin: answers.join('\n') });

      assert.equal(result.code, 0, `${scenario.mode}\n${result.stderr}`);
      assert.equal(body.config.github.auto_deploy, scenario.expected.auto_deploy);
      assert.deepEqual(body.config.github.version_deploy, scenario.expected.version_deploy);
      assert.notEqual(
        body.config.github.auto_deploy && body.config.github.version_deploy?.enabled === true,
        true,
      );
    });
  }
});

test('project github help documents read-only configuration and explicit deploy modes', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const readHelp = await runCli(['help', 'project', 'github'], { configDir });
    const setHelp = await runCli(['help', 'project', 'github', 'deploy-settings', 'set'], { configDir });

    assert.equal(readHelp.code, 0, readHelp.stderr);
    assert.match(readHelp.stdout, /zenifra project github --project <id>/);
    assert.equal(setHelp.code, 0, setHelp.stderr);
    assert.match(setHelp.stdout, /--mode <manual\|branch\|tag\|release>/);
    assert.match(setHelp.stdout, /--tag-pattern <pattern>/);
    assert.match(setHelp.stdout, /--include-prereleases <true\|false>/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('project github prints public configuration and uses the selected organization', async () => {
  const privateMarker = 'installation-data-not-for-cli-output';
  const publicConfiguration = {
    repository_owner: 'example-team',
    repository_name: 'sample-app',
    branch: 'main',
    runtime: 'nodejs',
    version: '24',
    auto_deploy: false,
    version_deploy: {
      enabled: true,
      event: 'release',
      tag_pattern: 'v*',
      include_prereleases: false,
    },
    installation_id: privateMarker,
  };

  await withCliServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/proj_github/github');
    assert.equal(req.headers.authorization, 'Bearer user-token-for-cli-test');
    assert.equal(req.headers['x-organization-id'], 'org_cli_test');
    jsonResponse(res, 200, { status: 'success', data: publicConfiguration });
  }, async ({ apiBase, configDir }) => {
    await writeProfiles(configDir, {
      version: 1,
      activeProfile: 'staging',
      profiles: {
        staging: {
          name: 'staging',
          authMode: 'access_token',
          apiBaseUrl: apiBase,
          accessToken: 'user-token-for-cli-test',
          selectedOrganizationId: 'org_cli_test',
        },
      },
    });

    const result = await runCli(['project', 'github', '--project', 'proj_github', '--json'], {
      apiBase,
      configDir,
      envApiKey: null,
    });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      repository_owner: 'example-team',
      repository_name: 'sample-app',
      branch: 'main',
      runtime: 'nodejs',
      version: '24',
      auto_deploy: false,
      version_deploy: {
        enabled: true,
        event: 'release',
        tag_pattern: 'v*',
        include_prereleases: false,
      },
    });
    assert.doesNotMatch(result.stdout, new RegExp(privateMarker));
    assert.doesNotMatch(result.stdout, /user-token-for-cli-test/);
  });
});

test('project github deploy-settings set switches modes exclusively and confirms each readback', async () => {
  const cases = [
    {
      mode: 'manual',
      patch: { auto_deploy: false, version_deploy: { enabled: false } },
    },
    {
      mode: 'branch',
      patch: { auto_deploy: true, version_deploy: { enabled: false } },
    },
    {
      mode: 'tag',
      pattern: 'v*',
      patch: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'tag', tag_pattern: 'v*', include_prereleases: false },
      },
    },
    {
      mode: 'release',
      pattern: 'release/?*',
      includePrereleases: true,
      patch: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'release', tag_pattern: 'release/?*', include_prereleases: true },
      },
    },
    {
      mode: 'release',
      pattern: 'v*',
      patch: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'release', tag_pattern: 'v*', include_prereleases: false },
      },
    },
    {
      mode: 'tag',
      pattern: 'v=1.*',
      inlineTagPattern: true,
      patch: {
        auto_deploy: false,
        version_deploy: { enabled: true, event: 'tag', tag_pattern: 'v=1.*', include_prereleases: false },
      },
    },
  ];
  let storedConfiguration = {
    repository_owner: 'example-team',
    repository_name: 'sample-app',
    branch: 'main',
    runtime: 'nodejs',
    version: '24',
    auto_deploy: true,
    version_deploy: { enabled: false, event: 'tag', tag_pattern: '*', include_prereleases: false },
  };
  let activeCase;
  let requestMethods = [];

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.headers['x-organization-id'], undefined);
    if (req.method === 'PATCH' && req.url === '/v1/project/proj_github/github/deploy-settings') {
      const body = await readJson(req);
      requestMethods.push(req.method);
      assert.deepEqual(body, activeCase.patch);
      storedConfiguration = {
        ...storedConfiguration,
        ...body,
        version_deploy: {
          enabled: false,
          event: 'tag',
          tag_pattern: '*',
          include_prereleases: false,
          ...storedConfiguration.version_deploy,
          ...body.version_deploy,
        },
      };
      jsonResponse(res, 200, { status: 'success', message: 'settings updated' });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_github/github') {
      requestMethods.push(req.method);
      jsonResponse(res, 200, { status: 'success', data: storedConfiguration });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    for (const scenario of cases) {
      activeCase = scenario;
      requestMethods = [];
      const args = [
        'project', 'github', 'deploy-settings', 'set',
        '--project', 'proj_github', '--mode', scenario.mode,
      ];
      if (scenario.pattern) {
        if (scenario.inlineTagPattern) args.push(`--tag-pattern=${scenario.pattern}`);
        else args.push('--tag-pattern', scenario.pattern);
      }
      if (scenario.includePrereleases !== undefined) {
        args.push('--include-prereleases', String(scenario.includePrereleases));
      }
      args.push('--json');

      const result = await runCli(args, { apiBase, configDir });

      assert.equal(result.code, 0, `${scenario.mode}\n${result.stderr}`);
      assert.deepEqual(requestMethods, ['PATCH', 'GET']);
      const output = JSON.parse(result.stdout);
      assert.equal(output.auto_deploy, scenario.mode === 'branch');
      assert.equal(output.version_deploy.enabled, scenario.mode === 'tag' || scenario.mode === 'release');
      if (scenario.mode === 'tag' || scenario.mode === 'release') {
        assert.equal(output.version_deploy.event, scenario.mode);
        assert.equal(output.version_deploy.tag_pattern, scenario.pattern);
        assert.equal(output.version_deploy.include_prereleases, scenario.includePrereleases === true);
      }
      assert.equal(output.auto_deploy && output.version_deploy.enabled === true, false);
    }
  });
});

test('project github deploy-settings set rejects invalid combinations before sending a request', async () => {
  const invalidCases = [
    { args: ['--mode', 'tag'], error: /tag[-_]pattern.*obrigatorio/i },
    { args: ['--mode', 'release'], error: /tag[-_]pattern.*obrigatorio/i },
    { args: ['--mode', 'tag', '--tag-pattern', 'v[0-9]*'], error: /tag pattern.*invalido/i },
    { args: ['--mode', 'tag', '--tag-pattern'], error: /tag-pattern.*requires a value/i },
    { args: ['--mode', 'manual', '--tag-pattern', 'v*'], error: /tag-pattern.*so pode.*tag.*release/i },
    { args: ['--mode', 'tag', '--tag-pattern', 'v*', '--include-prereleases', 'true'], error: /prereleases.*so pode.*release/i },
    { args: ['--mode', 'release', '--tag-pattern', 'v*', '--include-prereleases', 'sometimes'], error: /true ou false/i },
    { args: ['--mode', 'release', '--tag-pattern', 'v*', '--include-prereleases'], error: /include-prereleases.*requires.*true or false/i },
  ];
  let requests = 0;

  await withCliServer(async (_req, res) => {
    requests += 1;
    jsonResponse(res, 200, { status: 'success' });
  }, async ({ apiBase, configDir }) => {
    for (const scenario of invalidCases) {
      const result = await runCli([
        'project', 'github', 'deploy-settings', 'set', '--project', 'proj_github', ...scenario.args,
      ], { apiBase, configDir });

      assert.equal(result.code, 1, `${scenario.args.join(' ')}\n${result.stdout}`);
      assert.match(result.stderr, scenario.error);
    }

    assert.equal(requests, 0);
  });
});

test('project github deploy-settings set rejects a successful PATCH when readback differs', async () => {
  let requests = 0;
  await withCliServer(async (req, res) => {
    requests += 1;
    if (req.method === 'PATCH') {
      await readJson(req);
      jsonResponse(res, 200, { status: 'success' });
      return;
    }
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        repository_owner: 'example-team',
        repository_name: 'sample-app',
        branch: 'main',
        runtime: 'nodejs',
        version: '24',
        auto_deploy: true,
        version_deploy: { enabled: false, event: 'tag', tag_pattern: '*', include_prereleases: false },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli([
      'project', 'github', 'deploy-settings', 'set', '--project', 'proj_github',
      '--mode', 'release', '--tag-pattern', 'v*', '--json',
    ], { apiBase, configDir });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /nao foi confirmada|readback|confer/i);
    assert.equal(requests, 2);
  });
});

test('create project validates GitHub version deployment config locally and accepts a release config', async () => {
  const invalidModes = [
    {
      config: { auto_deploy: true, version_deploy: { enabled: true, event: 'tag', tag_pattern: 'v*' } },
      error: /auto_deploy.*version_deploy|version_deploy.*auto_deploy/i,
    },
    {
      config: { version_deploy: { enabled: true, event: 'tag' } },
      error: /tag[_-]pattern.*obrigatorio/i,
    },
    {
      config: { version_deploy: { enabled: true, event: 'release', tag_pattern: 'v[0-9]*' } },
      error: /tag pattern.*invalido/i,
    },
    {
      config: { version_deploy: { enabled: true, event: 'tag', tag_pattern: 'v*', include_prereleases: true } },
      error: /prereleases.*so pode.*release/i,
    },
  ];
  let requests = 0;
  await withCliServer(async (req, res) => {
    requests += 1;
    if (req.method === 'POST' && req.url === '/v1/project') {
      await readJson(req);
      jsonResponse(res, 201, { status: 'success', data: { id: 'proj_valid_release' } });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    for (const scenario of invalidModes) {
      const config = {
        type_project: 'http',
        exposure: 'public',
        github: {
          repository_owner: 'example-team',
          repository_name: 'sample-app',
          branch: 'main',
          runtime: 'nodejs',
          ...scenario.config,
        },
      };
      const result = await runCli([
        'create', 'project', '--name', 'sample-app', '--plan', 'free', '--payment-mode', 'hourly',
        '--config', JSON.stringify(config),
      ], { apiBase, configDir });

      assert.equal(result.code, 1);
      assert.match(result.stderr, scenario.error);
    }
    assert.equal(requests, 0);

    let createdPayload;
    const validConfig = {
      type_project: 'http',
      exposure: 'public',
      github: {
        repository_owner: 'example-team',
        repository_name: 'sample-app',
        branch: 'main',
        runtime: 'nodejs',
        auto_deploy: false,
        version_deploy: {
          enabled: true,
          event: 'release',
          tag_pattern: 'v*',
          include_prereleases: true,
        },
      },
    };
    await withCliServer(async (req, res) => {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/project');
      createdPayload = await readJson(req);
      jsonResponse(res, 201, { status: 'success', data: { id: 'proj_valid_release' } });
    }, async (server) => {
      const result = await runCli([
        'create', 'project', '--name', 'sample-app', '--plan', 'free', '--payment-mode', 'hourly',
        '--config', JSON.stringify(validConfig), '--json',
      ], { apiBase: server.apiBase, configDir: server.configDir });

      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(createdPayload.config.github, validConfig.github);
    });
  });
});

test('project runs returns sanitized runs with pagination and run logs use the public run endpoint', async () => {
  const run = {
    id: 'run_1',
    status: 'succeeded',
    scheduled_at: '2026-09-01T12:00:00.000Z',
    started_at: '2026-09-01T12:00:01.000Z',
    finished_at: '2026-09-01T12:01:11.000Z',
    duration_seconds: 70,
    billed_minutes: 2,
    plan: 'job-basic',
    currency: 'brl',
    amount: 2.5,
    value: 400,
    total_amount: 400,
    k8s_job_name: 'internal-job-123',
    namespace: 'private-namespace',
  };
  const pagination = { page: 2, limit: 1, total: 3, total_pages: 3 };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/project/job_project_1/job-runs?page=2&limit=1') {
      jsonResponse(res, 200, { status: 'success', data: { runs: [run], pagination } });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/job_project_1/job-runs/run_1/logs') {
      jsonResponse(res, 200, {
        status: 'success',
        data: {
          logs: 'started\ncompleted',
          next_cursor: 2,
          truncated: false,
          runtime_name: 'internal-job-123',
          namespace: 'private-namespace',
        },
      });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: 'unexpected request' });
  }, async ({ apiBase, configDir }) => {
    const runs = await runCli([
      'project', 'runs', '--project', 'job_project_1', '--page', '2', '--limit', '1', '--json',
    ], { apiBase, configDir });
    assert.equal(runs.code, 0, runs.stderr);
    const publicRuns = JSON.parse(runs.stdout);
    assert.deepEqual(publicRuns, {
      runs: [{
        id: 'run_1',
        status: 'succeeded',
        scheduled_at: run.scheduled_at,
        started_at: run.started_at,
        finished_at: run.finished_at,
        duration_seconds: 70,
        billed_minutes: 2,
        plan: 'job-basic',
        currency: 'brl',
        amount: 2.5,
      }],
      pagination,
    });
    assert.equal(publicRuns.runs[0].value, undefined);
    assert.equal(publicRuns.runs[0].total_amount, undefined);
    assert.doesNotMatch(runs.stdout, /k8s|namespace|internal-job/i);

    const humanRuns = await runCli([
      'project', 'runs', '--project', 'job_project_1', '--page', '2', '--limit', '1',
    ], { apiBase, configDir });
    assert.equal(humanRuns.code, 0, humanRuns.stderr);
    assert.match(humanRuns.stdout, /70 s/);
    assert.match(humanRuns.stdout, /R\$[\s\u00a0]*0,025/);

    const logs = await runCli([
      'project', 'runs', 'logs', '--project', 'job_project_1', '--run', 'run_1', '--json',
    ], { apiBase, configDir });
    assert.equal(logs.code, 0, logs.stderr);
    assert.deepEqual(JSON.parse(logs.stdout), { logs: 'started\ncompleted', next_cursor: 2, truncated: false });
    assert.doesNotMatch(logs.stdout, /k8s|namespace|internal-job/i);
  });
});

test('project runs preserves unknown Job amounts as null JSON and a human placeholder', async () => {
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/job_project_1/job-runs');
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        runs: [{
          id: 'run_unknown',
          status: 'running',
          billed_minutes: null,
          amount: null,
          currency: 'brl',
        }],
        pagination: { page: 1, limit: 20, total: 1, total_pages: 1 },
      },
    });
  }, async ({ apiBase, configDir }) => {
    const json = await runCli(['project', 'runs', '--project', 'job_project_1', '--json'], { apiBase, configDir });
    assert.equal(json.code, 0, json.stderr);
    assert.equal(JSON.parse(json.stdout).runs[0].amount, null);

    const human = await runCli(['project', 'runs', '--project', 'job_project_1'], { apiBase, configDir });
    assert.equal(human.code, 0, human.stderr);
    const row = human.stdout.split('\n').find((line) => line.includes('run_unknown'));
    assert.ok(row);
    assert.match(row, /-\s*$/);
  });
});

test('project run logs strip terminal controls only for human output and preserve JSON values', async () => {
  const rawLogs = {
    logs: [
      'plain\tline\nnext\u001b[31mred\u001b[0m\u001b]0;evil title\u0007visible\u009b2Jclear',
      {
        sequence: 2,
        timestamp: '2026-09-16T12:00:00.000Z',
        level: 'info',
        message: 'object\u0007message\u001b]52;c;clipboard\u001b\\\u001b[2Kdone\b',
        extra: 'preserved in JSON',
      },
    ],
    next_cursor: 2,
    truncated: false,
    finished: true,
    status: 'succeeded',
    extra: { source: 'raw-response' },
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/job_project_1/job-runs/run_controls/logs');
    jsonResponse(res, 200, { status: 'success', data: rawLogs });
  }, async ({ apiBase, configDir }) => {
    const json = await runCli([
      'project', 'runs', 'logs', '--project', 'job_project_1', '--run', 'run_controls', '--json',
    ], { apiBase, configDir });
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), {
      logs: [rawLogs.logs[0], {
        sequence: 2,
        timestamp: rawLogs.logs[1].timestamp,
        level: 'info',
        message: rawLogs.logs[1].message,
      }],
      next_cursor: 2,
      truncated: false,
      finished: true,
      status: 'succeeded',
    });

    const human = await runCli([
      'project', 'runs', 'logs', '--project', 'job_project_1', '--run', 'run_controls',
    ], { apiBase, configDir });
    assert.equal(human.code, 0, human.stderr);
    assert.equal(human.stdout, 'plain\tline\nnextredvisibleclear\n[2026-09-16T12:00:00.000Z] build: objectmessagedone\n');
    assert.equal(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/u.test(human.stdout.replaceAll('\n', '').replaceAll('\t', '')), false);
    assert.match(human.stdout, /plain\tline\nnextredvisibleclear/);
    assert.doesNotMatch(human.stdout, /\u001b|\u0007|\u009b/);
  });
});

test('project run scalar logs use the same human terminal sanitization as log entries', async () => {
  const rawLogs = {
    logs: 'scalar\tline\rhidden\b\u0000\u000b\u001b[2Jclear\u001b]title\u0007\n',
    custom: 'preserved in JSON',
  };

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project/job_project_1/job-runs/run_scalar_controls/logs');
    jsonResponse(res, 200, { status: 'success', data: rawLogs });
  }, async ({ apiBase, configDir }) => {
    const json = await runCli([
      'project', 'runs', 'logs', '--project', 'job_project_1', '--run', 'run_scalar_controls', '--json',
    ], { apiBase, configDir });
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), { logs: rawLogs.logs });

    const human = await runCli([
      'project', 'runs', 'logs', '--project', 'job_project_1', '--run', 'run_scalar_controls',
    ], { apiBase, configDir });
    assert.equal(human.code, 0, human.stderr);
    assert.equal(human.stdout, 'scalar\tlinehiddenclear\n');
    assert.equal(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/u.test(human.stdout.replaceAll('\n', '').replaceAll('\t', '')), false);
  });
});

const STORAGE_SERVICE = {
  id: '6650f1c2a1b2c3d4e5f60718',
  name: 'Armazem',
  status: 'running',
  region: 'br-sp1',
  endpoint: 'https://armazem.zenifra.com',
  created_at: '2026-10-01T12:00:00.000Z',
};
const STORAGE_BASE = `/v1/object-storage/${STORAGE_SERVICE.id}`;

function storageStateResponse(res, state = {}) {
  jsonResponse(res, 200, { status: 'success', data: { available: true, service: STORAGE_SERVICE, ...state } });
}

function signedUrl(req, path) {
  return `http://${req.headers.host}${path}?X-Amz-Signature=abc123`;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('storage help covers every subcommand and the armazem alias', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  const commands = [
    ['storage'],
    ['storage', 'status'],
    ['storage', 'create'],
    ['storage', 'buckets'],
    ['storage', 'buckets', 'create'],
    ['storage', 'buckets', 'delete'],
    ['storage', 'files'],
    ['storage', 'files', 'upload'],
    ['storage', 'files', 'download'],
    ['storage', 'files', 'delete'],
    ['storage', 'files', 'share'],
    ['storage', 'files', 'info'],
    ['storage', 'files', 'public'],
    ['storage', 'files', 'private'],
    ['storage', 'keys'],
    ['storage', 'keys', 'create'],
    ['storage', 'keys', 'revoke'],
    ['storage', 'usage'],
  ];
  try {
    for (const command of commands) {
      const result = await runCli([...command, '--help'], { configDir });
      assert.equal(result.code, 0, `${command.join(' ')}\n${result.stderr}`);
      assert.match(result.stdout, new RegExp(`zenifra ${command.join(' ')}`));
      assert.match(result.stdout, /Examples:/);
    }

    for (const args of [['armazem'], ['help', 'armazem'], ['armazem', '--help']]) {
      const result = await runCli(args, { configDir });
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /Zenifra CLI - storage/);
      assert.match(result.stdout, /zenifra storage files upload/);
      assert.match(result.stdout, /disponivel para todas as organizacoes/);
      assert.doesNotMatch(result.stdout, /beta/i);
    }

    const index = await runCli(['--help'], { configDir });
    assert.match(index.stdout, /zenifra storage status/);
    assert.match(index.stdout, /zenifra armazem/);

    for (const args of [
      ['storage', 'buckets', 'create'],
      ['storage', 'buckets', 'delete'],
      ['storage', 'files'],
      ['storage', 'files', 'upload', '--bucket', 'fotos'],
      ['storage', 'files', 'download', '--bucket', 'fotos'],
      ['storage', 'files', 'delete', '--bucket', 'fotos'],
      ['storage', 'files', 'share'],
      ['storage', 'files', 'info'],
      ['storage', 'files', 'public', '--bucket', 'fotos'],
      ['storage', 'files', 'private'],
      ['storage', 'keys', 'create'],
      ['storage', 'keys', 'revoke'],
    ]) {
      const result = await runCli(args, { configDir });
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stdout, /Usage:/);
      assert.equal(result.stderr, '');
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('storage status explains an unavailable, missing and existing service', async () => {
  let state = { available: false, service: null };
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/object-storage');
    jsonResponse(res, 200, { status: 'success', data: state });
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['storage', 'status'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /ainda nao esta disponivel/);
    assert.match(result.stdout, /fale com o suporte/);
    assert.doesNotMatch(result.stdout, /beta|convidadas/i);

    state = { available: true, service: null };
    result = await runCli(['storage', 'status'], { apiBase, configDir });
    assert.match(result.stdout, /zenifra storage create/);

    state = { available: true, service: STORAGE_SERVICE };
    result = await runCli(['storage', 'status'], { apiBase, configDir });
    assert.match(result.stdout, /6650f1c2a1b2c3d4e5f60718/);
    assert.match(result.stdout, /https:\/\/armazem\.zenifra\.com/);
    assert.match(result.stdout, /br-sp1/);

    result = await runCli(['storage', 'status', '--json'], { apiBase, configDir });
    assert.deepEqual(JSON.parse(result.stdout), state);
  });
});

test('storage create sends the name and explains when the organization is not invited', async () => {
  const bodies = [];
  let invited = true;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/object-storage');
    bodies.push(await readJson(req));
    if (!invited) {
      jsonResponse(res, 403, { status: 'failed', code: 'OBJECT_STORAGE_NOT_AVAILABLE', message: 'Object storage is not available for this organization yet' });
      return;
    }
    jsonResponse(res, 201, { status: 'success', data: STORAGE_SERVICE });
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['storage', 'create'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Armazem pronto: 6650f1c2a1b2c3d4e5f60718/);

    result = await runCli(['storage', 'create', '--name', 'Arquivos da equipe', '--json'], { apiBase, configDir });
    assert.equal(JSON.parse(result.stdout).id, STORAGE_SERVICE.id);
    assert.deepEqual(bodies, [{ name: 'Armazem' }, { name: 'Arquivos da equipe' }]);

    invited = false;
    result = await runCli(['storage', 'create'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /ainda nao esta disponivel/);
    assert.match(result.stderr, /fale com o suporte/);
    assert.doesNotMatch(result.stderr, /not available/);
  });
});

test('storage commands ask to create the service before using it', async () => {
  await withCliServer(async (req, res) => {
    jsonResponse(res, 200, { status: 'success', data: { available: true, service: null } });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['storage', 'buckets'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /zenifra storage create/);
  });
});

test('storage buckets list, create and delete with clear errors', async () => {
  const calls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.method === 'GET' && req.url === '/v1/object-storage') return storageStateResponse(res);
    calls.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url === `${STORAGE_BASE}/buckets`) {
      jsonResponse(res, 200, { status: 'success', data: [{ name: 'fotos', size_bytes: 1572864, objects: 12, created_at: '2026-10-01T12:00:00.000Z', last_updated_at: '2026-10-20T08:00:00.000Z' }] });
      return;
    }
    if (req.method === 'POST' && req.url === `${STORAGE_BASE}/buckets`) {
      const body = await readJson(req);
      if (body.name === 'repetido') {
        jsonResponse(res, 409, { status: 'failed', code: 'BUCKET_ALREADY_EXISTS', message: 'This bucket name is already in use' });
        return;
      }
      jsonResponse(res, 201, { status: 'success', data: { name: body.name } });
      return;
    }
    if (req.method === 'DELETE' && req.url === `${STORAGE_BASE}/buckets/vazio`) {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'DELETE' && req.url === `${STORAGE_BASE}/buckets/cheio`) {
      jsonResponse(res, 428, { status: 'failed', code: 'BUCKET_DELETION_VERIFICATION_REQUIRED', message: 'Confirm the deletion with a verification code', data: { challenge_type: 'totp_app' } });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['storage', 'buckets'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /fotos\s+1\.5 MB\s+12/);

    result = await runCli(['storage', 'buckets', 'create', '--bucket', 'novo'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Bucket criado: novo/);

    result = await runCli(['storage', 'buckets', 'create', '--bucket', 'repetido'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Ja existe um bucket com este nome/);

    result = await runCli(['storage', 'buckets', 'delete', '--bucket', 'vazio'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /exige --yes/);

    result = await runCli(['storage', 'buckets', 'delete', '--bucket', 'vazio', '--yes'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Bucket removido: vazio/);

    result = await runCli(['storage', 'buckets', 'delete', '--bucket', 'cheio', '--yes'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /precisa ser confirmada no console/);

    assert.deepEqual(calls, [
      `GET ${STORAGE_BASE}/buckets`,
      `POST ${STORAGE_BASE}/buckets`,
      `POST ${STORAGE_BASE}/buckets`,
      `DELETE ${STORAGE_BASE}/buckets/vazio`,
      `DELETE ${STORAGE_BASE}/buckets/cheio`,
    ]);
  });
});

test('storage files lists one folder level and shows the next page token', async () => {
  const urls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    urls.push(req.url);
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        bucket: 'fotos',
        prefix: '2026/',
        folders: [{ prefix: '2026/10/', name: '10' }],
        objects: [
          { key: '2026/logo.png', name: 'logo.png', size_bytes: 12288, uploaded_at: '2026-10-20T08:00:00.000Z', etag: 'abc', public: true },
          { key: '2026/nota.pdf', name: 'nota.pdf', size_bytes: 10, uploaded_at: '2026-10-20T08:00:00.000Z', etag: 'def', public: false },
        ],
        next_continuation_token: 'token-2',
      },
    });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['storage', 'files', '--bucket', 'fotos', '--prefix', '2026/', '--limit', '2'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /pasta\s+10\//);
    assert.match(result.stdout, /arquivo\s+logo\.png\s+12 KB\s+publico/);
    assert.match(result.stdout, /arquivo\s+nota\.pdf\s+10 B\s+privado/);
    assert.match(result.stdout, /--continuation-token token-2/);

    const next = await runCli(['storage', 'files', '--bucket', 'fotos', '--prefix', '2026/', '--continuation-token', 'token-2', '--json'], { apiBase, configDir });
    assert.equal(JSON.parse(next.stdout).next_continuation_token, 'token-2');

    const invalid = await runCli(['storage', 'files', '--bucket', 'fotos', '--limit', '5000'], { apiBase, configDir });
    assert.equal(invalid.code, 1);
    assert.match(invalid.stderr, /--limit/);

    assert.deepEqual(urls, [
      `${STORAGE_BASE}/buckets/fotos/objects?prefix=2026%2F&limit=2`,
      `${STORAGE_BASE}/buckets/fotos/objects?prefix=2026%2F&continuation_token=token-2`,
    ]);
  });
});

test('storage files upload signs the exact size and streams the file with the signed headers', async () => {
  const content = Buffer.alloc(256 * 1024 + 7, 'z');
  let signBody;
  let upload;
  await withCliServer(async (req, res) => {
    if (req.url.startsWith('/signed/')) {
      upload = { method: req.method, url: req.url, headers: req.headers, body: await readBody(req) };
      res.writeHead(200);
      res.end();
      return;
    }
    assertApiKeyAuth(req);
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, `${STORAGE_BASE}/buckets/fotos/write-url`);
    signBody = await readJson(req);
    jsonResponse(res, 201, {
      status: 'success',
      data: { method: 'PUT', url: signedUrl(req, '/signed/fotos/2026/logo.png'), headers: { 'content-type': signBody.content_type }, expires_at: '2026-10-24T12:15:00.000Z' },
    });
  }, async ({ apiBase, configDir }) => {
    const filePath = join(configDir, 'logo.png');
    await writeFile(filePath, content);

    const result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', filePath, '--key', '2026/'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Arquivo enviado: fotos\/2026\/logo\.png/);
    assert.deepEqual(signBody, { operation: 'upload', key: '2026/logo.png', size: content.length, content_type: 'image/png' });
    assert.equal(upload.method, 'PUT');
    assert.equal(upload.url, '/signed/fotos/2026/logo.png?X-Amz-Signature=abc123');
    assert.equal(upload.headers['content-type'], 'image/png');
    assert.equal(upload.headers['content-length'], String(content.length));
    assert.equal(upload.headers['transfer-encoding'], undefined);
    assert.equal(upload.headers.authorization, undefined);
    assert.equal(upload.headers['x-organization-id'], undefined);
    assert.ok(upload.body.equals(content));

    const json = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', filePath, '--key', 'x/dados.bin', '--content-type', 'application/x-custom', '--json'], { apiBase, configDir });
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), { bucket: 'fotos', key: 'x/dados.bin', size_bytes: content.length, content_type: 'application/x-custom' });
    assert.equal(signBody.content_type, 'application/x-custom');
  });
});

test('storage files upload refuses files over 20 GiB and reports storage refusals', async () => {
  let signRequests = 0;
  await withCliServer(async (req, res) => {
    if (req.url.startsWith('/signed/')) {
      await readBody(req);
      res.writeHead(403, { 'content-type': 'application/xml' });
      res.end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
      return;
    }
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    signRequests += 1;
    const body = await readJson(req);
    if (body.key === 'readonly.txt') {
      jsonResponse(res, 409, { status: 'failed', code: 'OBJECT_STORAGE_READ_ONLY', message: 'This organization reached its maximum storage.' });
      return;
    }
    jsonResponse(res, 201, { status: 'success', data: { method: 'PUT', url: signedUrl(req, '/signed/a.txt'), headers: { 'content-type': 'text/plain' } } });
  }, async ({ apiBase, configDir }) => {
    const huge = join(configDir, 'huge.bin');
    await writeFile(huge, '');
    await truncate(huge, 20 * 1024 ** 3 + 1);
    let result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', huge], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /20 GiB/);
    assert.equal(signRequests, 0);

    result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', join(configDir, 'nao-existe.txt')], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Arquivo nao encontrado/);

    const small = join(configDir, 'a.txt');
    await writeFile(small, 'ola');
    result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', small], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /recusou o envio \(HTTP 403\)/);
    assert.doesNotMatch(result.stderr, /SignatureDoesNotMatch/);

    result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', small, '--key', 'readonly.txt'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /somente leitura/);
  });
});

const visibilityInfo = (key, visibility) => ({
  key, name: key, size_bytes: 4, content_type: 'image/png', uploaded_at: null, etag: 'a', metadata: {},
  visibility, public_url: visibility === 'public' ? `https://fotos.armazem.zenifra.com/${key}` : null,
});

test('storage files public asks for --yes, and private makes the file private again', async () => {
  const calls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    const body = await readJson(req);
    calls.push({ method: req.method, url: req.url, body });
    jsonResponse(res, 200, { status: 'success', data: visibilityInfo(body.key, body.visibility) });
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['storage', 'files', 'public', '--bucket', 'fotos', '--key', 'logo.png'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /exige --yes/);
    assert.equal(calls.length, 0);

    result = await runCli(['storage', 'files', 'public', '--bucket', 'fotos', '--key', 'logo.png', '--yes'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Arquivo publico: https:\/\/fotos\.armazem\.zenifra\.com\/logo\.png/);

    result = await runCli(['storage', 'files', 'private', '--bucket', 'fotos', '--key', 'logo.png', '--json'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).visibility, 'private');

    result = await runCli(['storage', 'files', 'private', '--bucket', 'fotos', '--key', 'logo.png'], { apiBase, configDir });
    assert.match(result.stdout, /Arquivo privado: fotos\/logo\.png/);

    assert.deepEqual(calls.map(({ method, url, body }) => [method, url, body.visibility]), [
      ['PUT', `${STORAGE_BASE}/buckets/fotos/object-visibility`, 'public'],
      ['PUT', `${STORAGE_BASE}/buckets/fotos/object-visibility`, 'private'],
      ['PUT', `${STORAGE_BASE}/buckets/fotos/object-visibility`, 'private'],
    ]);
  });
});

test('storage files upload --public makes the uploaded file public and says when it stayed private', async () => {
  let visibilityStatus = 200;
  const visibilityBodies = [];
  await withCliServer(async (req, res) => {
    if (req.url.startsWith('/signed/')) {
      await readBody(req);
      res.writeHead(200);
      res.end();
      return;
    }
    assertApiKeyAuth(req);
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    const body = await readJson(req);
    if (req.url.endsWith('/write-url')) {
      jsonResponse(res, 201, { status: 'success', data: { method: 'PUT', url: signedUrl(req, '/signed/fotos/logo.png'), headers: {}, expires_at: '2026-10-24T12:15:00.000Z' } });
      return;
    }
    visibilityBodies.push(body);
    if (visibilityStatus !== 200) return jsonResponse(res, visibilityStatus, { status: 'failed', code: 'OBJECT_STORAGE_UNAVAILABLE' });
    jsonResponse(res, 200, { status: 'success', data: visibilityInfo(body.key, body.visibility) });
  }, async ({ apiBase, configDir }) => {
    const filePath = join(configDir, 'logo.png');
    await writeFile(filePath, 'logo');

    let result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', filePath, '--public'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Arquivo enviado: fotos\/logo\.png/);
    assert.match(result.stdout, /Endereco publico: https:\/\/fotos\.armazem\.zenifra\.com\/logo\.png/);

    result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', filePath, '--public', '--json'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { bucket: 'fotos', key: 'logo.png', size_bytes: 4, content_type: 'image/png', visibility: 'public', public_url: 'https://fotos.armazem.zenifra.com/logo.png' });

    result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', filePath], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(visibilityBodies.length, 2);

    visibilityStatus = 503;
    result = await runCli(['storage', 'files', 'upload', '--bucket', 'fotos', '--file', filePath, '--public'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /fotos\/logo\.png foi enviado, mas continua privado/);
    assert.match(result.stderr, /zenifra storage files public --bucket fotos --key logo\.png --yes/);
    assert.deepEqual(visibilityBodies[0], { key: 'logo.png', visibility: 'public' });
  });
});

test('storage files download streams to disk and does not overwrite without --yes', async () => {
  const content = Buffer.alloc(128 * 1024, 'd');
  let readBodyRequest;
  await withCliServer(async (req, res) => {
    if (req.url.startsWith('/signed/')) {
      assert.equal(req.method, 'GET');
      assert.equal(req.headers.authorization, undefined);
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(content);
      return;
    }
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    assert.equal(req.url, `${STORAGE_BASE}/buckets/fotos/read-url`);
    readBodyRequest = await readJson(req);
    if (readBodyRequest.key === 'sumiu.txt') {
      jsonResponse(res, 404, { status: 'failed', code: 'OBJECT_NOT_FOUND', message: 'File not found' });
      return;
    }
    jsonResponse(res, 201, { status: 'success', data: { method: 'GET', url: signedUrl(req, '/signed/fotos/2026/dump.bin'), headers: {} } });
  }, async ({ apiBase, configDir }) => {
    const output = join(configDir, 'dump.bin');
    let result = await runCli(['storage', 'files', 'download', '--bucket', 'fotos', '--key', '2026/dump.bin', '--output', output], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readBodyRequest, { operation: 'download', key: '2026/dump.bin' });
    assert.ok((await readFile(output)).equals(content));
    assert.match(result.stdout, /Arquivo baixado/);

    result = await runCli(['storage', 'files', 'download', '--bucket', 'fotos', '--key', '2026/dump.bin', '--output', output], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /ja existe/);

    result = await runCli(['storage', 'files', 'download', '--bucket', 'fotos', '--key', '2026/dump.bin', '--output', output, '--yes', '--json'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).size_bytes, content.length);

    result = await runCli(['storage', 'files', 'download', '--bucket', 'fotos', '--key', 'sumiu.txt', '--output', join(configDir, 'sumiu.txt')], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Arquivo nao encontrado no bucket/);
  });
});

test('storage files delete, share and info use the signed links and object details', async () => {
  const bodies = [];
  let deleted;
  await withCliServer(async (req, res) => {
    if (req.url.startsWith('/signed/')) {
      deleted = { method: req.method, url: req.url };
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    const body = await readJson(req);
    bodies.push({ url: req.url, body });
    if (req.url.endsWith('/write-url')) {
      jsonResponse(res, 201, { status: 'success', data: { method: 'DELETE', url: signedUrl(req, '/signed/fotos/logo.png'), headers: {} } });
      return;
    }
    if (req.url.endsWith('/read-url')) {
      jsonResponse(res, 201, { status: 'success', data: { method: 'GET', url: 'https://fotos.armazem.zenifra.com/logo.png?X-Amz-Expires=604800', headers: {}, expires_at: '2026-10-31T12:00:00.000Z' } });
      return;
    }
    jsonResponse(res, 200, { status: 'success', data: { key: 'logo.png', name: 'logo.png', size_bytes: 12288, content_type: 'image/png', uploaded_at: '2026-10-20T08:00:00.000Z', etag: 'abc', metadata: { origem: 'site' }, visibility: 'public', public_url: 'https://fotos.armazem.zenifra.com/logo.png' } });
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['storage', 'files', 'delete', '--bucket', 'fotos', '--key', 'logo.png'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /exige --yes/);
    assert.equal(bodies.length, 0);

    result = await runCli(['storage', 'files', 'delete', '--bucket', 'fotos', '--key', 'logo.png', '--yes'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Arquivo apagado: fotos\/logo\.png/);
    assert.deepEqual(deleted, { method: 'DELETE', url: '/signed/fotos/logo.png?X-Amz-Signature=abc123' });

    result = await runCli(['storage', 'files', 'share', '--bucket', 'fotos', '--key', 'logo.png'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /valido ate 2026-10-31T12:00:00.000Z/);
    assert.match(result.stdout, /https:\/\/fotos\.armazem\.zenifra\.com\/logo\.png/);

    result = await runCli(['storage', 'files', 'info', '--bucket', 'fotos', '--key', 'logo.png'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /image\/png/);
    assert.match(result.stdout, /12 KB/);
    assert.match(result.stdout, /Metadado origem\s+site/);
    assert.match(result.stdout, /Visibilidade\s+publico/);
    assert.match(result.stdout, /Endereco publico\s+https:\/\/fotos\.armazem\.zenifra\.com\/logo\.png/);

    assert.deepEqual(bodies, [
      { url: `${STORAGE_BASE}/buckets/fotos/write-url`, body: { operation: 'delete', key: 'logo.png' } },
      { url: `${STORAGE_BASE}/buckets/fotos/read-url`, body: { operation: 'share', key: 'logo.png' } },
      { url: `${STORAGE_BASE}/buckets/fotos/object-info`, body: { key: 'logo.png' } },
    ]);
  });
});

test('storage keys list, create with scope and show the secret once, and revoke', async () => {
  const bodies = [];
  const calls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    calls.push(`${req.method} ${req.url}`);
    if (req.method === 'GET') {
      jsonResponse(res, 200, { status: 'success', data: [{ access_key_id: 'ZNKEXAMPLE0123', name: 'deploy', created_at: '2026-10-20T08:00:00.000Z', allowed_ips: ['203.0.113.7/32'], buckets: ['fotos'], access: 'read_write' }] });
      return;
    }
    if (req.method === 'POST') {
      const body = await readJson(req);
      bodies.push(body);
      if (body.name === 'demais') {
        jsonResponse(res, 403, { status: 'failed', code: 'ACCESS_KEY_SCOPE_NOT_ALLOWED', message: 'A key can only get the access you have yourself' });
        return;
      }
      jsonResponse(res, 201, { status: 'success', data: { access_key_id: 'ZNKNEW0001', name: body.name, created_at: '2026-10-24T08:00:00.000Z', allowed_ips: body.allowed_ips || [], buckets: body.scope?.buckets || ['*'], access: body.scope?.access || 'full', secret_access_key: 'segredo-unico-123' } });
      return;
    }
    if (req.url.endsWith('/sumiu')) {
      jsonResponse(res, 404, { status: 'failed', code: 'ACCESS_KEY_NOT_FOUND', message: 'Access key not found' });
      return;
    }
    res.writeHead(204);
    res.end();
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['storage', 'keys'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /ZNKEXAMPLE0123\s+deploy\s+fotos\s+read_write\s+203\.0\.113\.7\/32/);
    assert.doesNotMatch(result.stdout, /secret/i);

    result = await runCli(['storage', 'keys', 'create', '--name', 'site', '--buckets', 'site,assets', '--access', 'read', '--allowed-ips', '203.0.113.7,198.51.100.0/24'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Guarde o segredo agora: ele nao sera exibido novamente/);
    assert.match(result.stdout, /segredo-unico-123/);
    assert.match(result.stdout, /https:\/\/armazem\.zenifra\.com/);
    assert.match(result.stdout, /br-sp1/);

    result = await runCli(['storage', 'keys', 'create', '--name', 'tudo', '--json'], { apiBase, configDir });
    assert.equal(JSON.parse(result.stdout).secret_access_key, 'segredo-unico-123');

    result = await runCli(['storage', 'keys', 'create', '--name', 'ruim', '--access', 'admin'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /read, read_write, full/);

    result = await runCli(['storage', 'keys', 'create', '--name', 'demais', '--access', 'full'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /acesso que voce mesmo tem/);

    assert.deepEqual(bodies, [
      { name: 'site', scope: { buckets: ['site', 'assets'], access: 'read' }, allowed_ips: ['203.0.113.7', '198.51.100.0/24'] },
      { name: 'tudo' },
      { name: 'demais', scope: { buckets: ['*'], access: 'full' } },
    ]);

    result = await runCli(['storage', 'keys', 'revoke', '--access-key', 'ZNKEXAMPLE0123'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /exige --yes/);

    result = await runCli(['storage', 'keys', 'revoke', '--access-key', 'ZNKEXAMPLE0123', '--yes'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Chave revogada: ZNKEXAMPLE0123/);

    result = await runCli(['storage', 'keys', 'revoke', '--access-key', 'sumiu', '--yes'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Chave de acesso nao encontrada/);

    assert.ok(calls.includes(`DELETE ${STORAGE_BASE}/access-keys/ZNKEXAMPLE0123`));
    const files = await readFile(join(configDir, 'profiles.json'), 'utf8').catch(() => '');
    assert.doesNotMatch(files, /segredo-unico-123/);
  });
});

test('storage usage formats cents as reais and validates the month', async () => {
  const urls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (req.url === '/v1/object-storage') return storageStateResponse(res);
    urls.push(req.url);
    if (req.url.includes('2020-01')) {
      jsonResponse(res, 400, { status: 'failed', code: 'USAGE_PERIOD_NOT_AVAILABLE', message: 'Usage is available for the current month and the 12 months before it' });
      return;
    }
    jsonResponse(res, 200, {
      status: 'success',
      data: {
        period_start: '2026-09-01T00:00:00.000Z',
        period_end: '2026-10-01T00:00:00.000Z',
        closed: true,
        storage_gb_months: 12.5,
        class_a_requests: 60000,
        class_b_requests: 1000,
        egress_gb: 2,
        estimated_amount: 1250,
        charged_amount: 990,
        free_storage_gb_months: 5,
        free_storage_amount: 50,
        free_requests: { class_a_used: 50000, class_a_limit: 50000, class_b_used: 1000, class_b_limit: 500000 },
        amounts: { storage: 1000, requests: 200, egress: 50 },
        currency: 'brl',
        buckets: [{ name: 'fotos', status: 'active', deleted_at: null, current_size_bytes: 1048576, peak_size_bytes: 2097152, storage_gb_months: 12.5, storage_amount: 1000 }],
      },
    });
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['storage', 'usage', '--month', '2026-09'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /\(fechado\)/);
    assert.match(result.stdout, /Estimado no periodo\s+R\$\s12,50/);
    assert.match(result.stdout, /Ja debitado\s+R\$\s9,90/);
    assert.match(result.stdout, /Valor armazenamento\s+R\$\s10,00/);
    assert.match(result.stdout, /50000 de 50000/);
    assert.match(result.stdout, /fotos\s+ativo\s+1 MB\s+2 MB/);

    result = await runCli(['storage', 'usage', '--month', '2026-9'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /AAAA-MM/);

    result = await runCli(['storage', 'usage', '--month', '2020-01'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /12 meses anteriores/);

    assert.deepEqual(urls, [`${STORAGE_BASE}/usage?month=2026-09`, `${STORAGE_BASE}/usage?month=2020-01`]);
  });
});

test('database commands read PostgreSQL status and masked connection from the database routes', async () => {
  const urls = [];
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (answerDatabaseProjectType(req, res)) return;
    urls.push(`${req.method} ${req.url}`);
    if (req.url === '/v1/project/proj_pg/database/status') {
      jsonResponse(res, 200, { status: 'success', data: { project_id: 'proj_pg', name: 'banco', plan: 'db-basic', status: 'running', exposure: 'public', postgres: { status: 'running', instances: 2, readyInstances: 2, storage_gb: 10, vcpu: 1, memory_mb: 1024 } } });
      return;
    }
    jsonResponse(res, 200, { status: 'success', data: { host: 'db.example.test', port: 5432, database: 'app', username: 'app', connectionString: 'postgresql://app:********@db.example.test:5432/app', exposure: 'public' } });
  }, async ({ apiBase, configDir }) => {
    const status = await runCli(['database', 'status', '--project', 'proj_pg'], { apiBase, configDir });
    assert.equal(status.code, 0, status.stderr);
    assert.match(status.stdout, /Tipo\s+PostgreSQL/);
    assert.match(status.stdout, /Instancias\s+2 de 2 prontas/);
    assert.match(status.stdout, /Armazenamento\s+10 GB/);

    const connection = await runCli(['database', 'connection', '--project', 'proj_pg'], { apiBase, configDir });
    assert.equal(connection.code, 0, connection.stderr);
    assert.match(connection.stdout, /postgresql:\/\/app:\*{8}@db\.example\.test:5432\/app/);

    const json = await runCli(['database', 'connection', '--project', 'proj_pg', '--json'], { apiBase, configDir });
    assert.equal(JSON.parse(json.stdout).username, 'app');

    assert.deepEqual(urls, [
      'GET /v1/project/proj_pg/database/status',
      'GET /v1/project/proj_pg/database/connection',
      'GET /v1/project/proj_pg/database/connection',
    ]);
  });
});

test('database credentials rotate renews a PostgreSQL password synchronously without persisting it', async () => {
  let patches = 0;
  let conflict = false;
  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (answerDatabaseProjectType(req, res)) return;
    if (req.method === 'PATCH' && req.url === '/v1/project/proj_pg/database/password') {
      patches += 1;
      assert.deepEqual(await readJson(req), {});
      if (conflict) {
        jsonResponse(res, 409, { status: 'failed', code: 'DATABASE_CREDENTIAL_ROTATION_IN_PROGRESS', message: 'Database credentials are already being updated.' });
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ status: 'success', data: { password: 'n3w/p@ss', linked_applications: [{ project_id: 'app_1', variable_names: ['DATABASE_URL', 'DB_PASSWORD'], via: ['connection'] }] } }));
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_pg/database/connection') {
      jsonResponse(res, 200, { status: 'success', data: { host: 'db.example.test', port: 5432, username: 'app', connectionString: 'postgresql://app:********@db.example.test:5432/app' } });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/project/proj_pg/database/password/op_1') {
      jsonResponse(res, 404, { status: 'failed', code: 'DATABASE_CREDENTIAL_ROTATION_NOT_FOUND', message: 'Password change not found or expired. Generate a new password.' });
      return;
    }
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    let result = await runCli(['database', 'credentials', 'rotate', '--project', 'proj_pg'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Guarde a nova senha agora: ela nao sera exibida novamente/);
    assert.match(result.stdout, /Senha: n3w\/p@ss/);
    assert.match(result.stdout, /Atualize a nova senha nas aplicacoes conectadas/);
    assert.match(result.stdout, /app_1\s+DATABASE_URL, DB_PASSWORD/);

    const connectionFile = join(configDir, 'db.env');
    result = await runCli(['database', 'credentials', 'rotate', '--project', 'proj_pg', '--connection-file', connectionFile, '--json'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { project_id: 'proj_pg', connection_saved: true, connection_file: connectionFile, linked_applications: [{ project_id: 'app_1', variable_names: ['DATABASE_URL', 'DB_PASSWORD'], via: ['connection'] }] });
    assert.doesNotMatch(result.stdout, /n3w/);
    assert.equal(await readFile(connectionFile, 'utf8'), 'postgresql://app:n3w%2Fp%40ss@db.example.test:5432/app');
    assert.equal((await stat(connectionFile)).mode & 0o777, 0o600);

    const profiles = await readFile(join(configDir, 'profiles.json'), 'utf8').catch(() => '');
    assert.doesNotMatch(profiles, /n3w/);

    result = await runCli(['database', 'credentials', 'status', '--project', 'proj_pg', '--operation', 'op_1'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Troca de senha nao encontrada ou expirada/);

    conflict = true;
    result = await runCli(['database', 'credentials', 'rotate', '--project', 'proj_pg'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /ja esta sendo renovada/);
    assert.equal(patches, 3);
  });
});

test('database commands refuse projects that are not databases', async () => {
  const urls = [];
  await withCliServer(async (req, res) => {
    urls.push(req.url);
    if (answerDatabaseProjectType(req, res)) return;
    jsonResponse(res, 404, { status: 'failed', message: `unexpected ${req.method} ${req.url}` });
  }, async ({ apiBase, configDir }) => {
    for (const args of [['database', 'status'], ['database', 'connection'], ['database', 'credentials', 'rotate']]) {
      const result = await runCli([...args, '--project', 'proj_http'], { apiBase, configDir });
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stderr, /nao e um banco gerenciado/);
    }
    assert.deepEqual(urls, ['/v1/project/proj_http', '/v1/project/proj_http', '/v1/project/proj_http']);
  });
});

test('the old valkey group still works as a hidden alias with a deprecation notice', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-test-'));
  try {
    const index = await runCli(['--help'], { configDir });
    assert.match(index.stdout, /zenifra database status --project <id>/);
    assert.doesNotMatch(index.stdout, /zenifra valkey/);
    const readme = await readFile(resolve('README.md'), 'utf8');
    assert.doesNotMatch(readme, /zenifra valkey/);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }

  await withCliServer(async (req, res) => {
    assertApiKeyAuth(req);
    if (answerDatabaseProjectType(req, res)) return;
    assert.equal(req.url, '/v1/managed-services/proj_valkey/status');
    jsonResponse(res, 200, { status: 'success', data: { status: 'running', profile: 'queue', version: '9.1.1', persistence: true, instances: 3 } });
  }, async ({ apiBase, configDir: serverConfigDir }) => {
    const result = await runCli(['valkey', 'status', '--project', 'proj_valkey'], { apiBase, configDir: serverConfigDir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /Use "zenifra database"/);
    assert.match(result.stdout, /Queue/);
  });
});

test('projects accepts key-value, cache and queue as filters', async () => {
  const urls = [];
  await withCliServer(async (req, res) => {
    urls.push(req.url);
    jsonResponse(res, 200, { status: 'success', data: { projects: [], pagination: { page: 1, pages: 1, total: 0 } } });
  }, async ({ apiBase, configDir }) => {
    for (const type of ['key-value', 'cache', 'queue', 'valkey']) {
      const result = await runCli(['projects', '--type', type], { apiBase, configDir });
      assert.equal(result.code, 0, result.stderr);
    }
    assert.deepEqual(urls, [
      '/v1/project?type=valkey&profile=key_value&page=1&limit=15',
      '/v1/project?type=valkey&profile=cache&page=1&limit=15',
      '/v1/project?type=valkey&profile=queue&page=1&limit=15',
      '/v1/project?type=valkey&page=1&limit=15',
    ]);
  });
});

test('storage help and README never name other companies products', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-'));
  try {
    for (const args of [['storage', '--help'], ['storage', 'keys', '--help'], ['storage', 'keys', 'create', '--help']]) {
      const result = await runCli(args, { configDir });
      assert.equal(result.code, 0, result.stderr);
      assert.doesNotMatch(result.stdout, /\bS3\b|\bAWS\b|amazon/i, args.join(' '));
    }
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    const storageSection = readme.slice(readme.indexOf('Armazem'), readme.indexOf('Armazem') + 4000);
    assert.doesNotMatch(storageSection, /\bS3\b|\bAWS\b|amazon/i);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('Key Value, Cache and Queue examples create with the catalog version and no IP rules', async () => {
  const cases = [
    ['key-value-project.json', 'db-free'],
    ['cache-project.json', 'cache-free'],
    ['queue-project.json', 'queue-free'],
  ];
  for (const [file, plan] of cases) {
    let body;
    let idempotencyKey;
    await withCliServer(async (req, res) => {
      assertApiKeyAuth(req);
      if (req.method === 'GET' && req.url === '/v1/managed-services/catalog') {
        jsonResponse(res, 200, { status: 'success', data: { ...VALKEY_CATALOG, version: '9.9.9' } });
        return;
      }
      idempotencyKey = req.headers['idempotency-key'];
      body = await readJson(req);
      jsonResponse(res, 201, { status: 'success', data: { project_id: 'proj_example' } });
    }, async ({ apiBase, configDir }) => {
      const examplePath = fileURLToPath(new URL(`../examples/${file}`, import.meta.url));
      const result = await runCli([
        'create', 'project', '--name', 'example', '--plan', plan, '--payment-mode', 'hourly', '--config', `@${examplePath}`,
      ], { apiBase, configDir });

      assert.equal(result.code, 0, `${file}\n${result.stderr}`);
      assert.equal(body.config.version, '9.9.9', file);
      assert.equal(body.config.network_access, undefined, file);
      assert.match(idempotencyKey, /^[0-9a-f-]{36}$/, file);
    });
  }
});

test('vm help covers every subcommand, explains creation and the one-time password, and has no internal names', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'zenifra-cli-'));
  try {
    const general = await runCli(['--help'], { configDir });
    assert.match(general.stdout, /zenifra vm list/);
    assert.match(general.stdout, /zenifra vm create --name <name> --plan <vm-plan>/);
    assert.match(general.stdout, /zenifra vm images/);
    assert.doesNotMatch(general.stdout, /zenifra vps/);

    const outputs = [];
    for (const sub of ['', 'create', 'list', 'status', 'start', 'stop', 'restart', 'delete', 'plans', 'images']) {
      const args = sub ? ['vm', sub, '--help'] : ['vm', '--help'];
      const result = await runCli(args, { configDir });
      assert.equal(result.code, 0, `${args.join(' ')}\n${result.stderr}`);
      assert.match(result.stdout, new RegExp(`zenifra vm${sub ? ` ${sub}` : ''}`));
      assert.match(result.stdout, /Examples:/);
      outputs.push(result.stdout);
    }
    for (const sub of ['create', 'status', 'start', 'stop', 'restart', 'delete']) {
      const result = await runCli(['vm', sub], { configDir });
      assert.equal(result.code, 1, `vm ${sub}`);
      assert.match(result.stdout, /Usage:/);
      assert.equal(result.stderr, '');
    }
    assert.match(outputs[0], /Criar VM para utilizacao com Docker/);
    assert.match(outputs[1], /--ssh-key-file <file>/);
    assert.match(outputs[1], /--storage <ephemeral\|local\|replicated>/);
    assert.match(outputs[1], /aparece uma unica vez/);
    assert.match(outputs[1], /--idempotency-key/);
    assert.match(outputs[3], /Endereco interno\s+meu-agente-docker\.org_1\.zenifra\.local/);
    assert.match(outputs[9], /Lista as imagens de sistema/);
    assert.match((await runCli(['projects', '--help'], { configDir })).stdout, /--type <[^>]*\|vm>/);
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    const vmReadme = readme.slice(readme.indexOf('## Maquinas virtuais'), readme.indexOf('## Metricas de bancos'));
    assert.match(vmReadme, /zenifra vm list/);
    assert.match(vmReadme, /zenifra vm create --name/);
    assert.match(vmReadme, /zenifra vm images/);
    for (const text of [...outputs, vmReadme]) {
      assert.doesNotMatch(text, /kubevirt|longhorn|\bpod\b|cluster|namespace|multus|calico|cloud-init|harbor|pfsense|fde7:/i);
      assert.doesNotMatch(text, /ipv6|ip publico|720 horas/i);
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

const VM_PLANS_FIXTURE = [
  { plan: '1vcpu-2gib', prices: { hourly: 8, monthly: 4490, yearly: 49390 }, permissions: { cpu: 1, memory_gib: 2, type_product: 'vm' }, disk: { min_gib: 20, default_gib: 20, max_gib: 1024 } },
  { plan: '2vcpu-4gib', prices: { hourly: 15, monthly: 8390, yearly: 92290 }, permissions: { cpu: 2, memory_gib: 4, type_product: 'vm' }, disk: { min_gib: 20, default_gib: 20, max_gib: 1024 } },
];
const VM_IMAGES_FIXTURE = [
  { id: 'ubuntu-24.04', name: 'Ubuntu', version: '24.04 LTS', default_user: 'ubuntu', default: true },
  { id: 'ubuntu-24.04-desktop', name: 'Ubuntu Desktop', version: '24.04 LTS (XFCE)', default_user: 'ubuntu', default: false, desktop: true, min_memory_gib: 4 },
];
const VM_PUBLIC_KEY_A = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFixtureKeyA dev@notebook';
const VM_PUBLIC_KEY_B = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFixtureKeyB dev@desktop';
const VM_CONSOLE_PASSWORD = 'Fixture-Console-Pass-01';

function vmCatalogHandler(onCreate) {
  return async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/project/vm/plans') return jsonResponse(res, 200, { status: 'success', data: VM_PLANS_FIXTURE });
    if (req.method === 'GET' && req.url === '/v1/project/vm/images') return jsonResponse(res, 200, { status: 'success', data: VM_IMAGES_FIXTURE });
    if (req.method === 'POST' && req.url === '/v1/project') return onCreate(req, res, await readJson(req));
    jsonResponse(res, 404, { status: 'failed', message: 'not found' });
  };
}

async function writeUserProfile(configDir, apiBase) {
  await writeProfiles(configDir, {
    version: 1,
    activeProfile: 'default',
    profiles: { default: { name: 'default', apiBaseUrl: apiBase, authMode: 'access_token', accessToken: 'user_token', selectedOrganizationId: 'org_1' } },
  });
}

test('vm create sends the VM contract with Idempotency-Key and organization, and prints the console password once', async () => {
  const creates = [];
  await withCliServer(vmCatalogHandler((req, res, body) => {
    creates.push({ headers: req.headers, body });
    jsonResponse(res, 201, { status: 'success', message: 'project created', data: { project_id: 'proj_vm', status: 'creating', type: 'vm', vm: { console_password: VM_CONSOLE_PASSWORD, ssh_host_public_key: 'ssh-ed25519 AAAAHostKeyFixture' } } });
  }), async ({ apiBase, configDir }) => {
    await writeUserProfile(configDir, apiBase);
    const keyFile = join(configDir, 'id_ed25519.pub');
    await writeFile(keyFile, `# chaves do time\n${VM_PUBLIC_KEY_A}\n\n${VM_PUBLIC_KEY_B}\n`, 'utf8');
    const result = await runCli([
      'vm', 'create', '--name', 'minha-vm', '--plan', '2vcpu-4gib', '--image', 'ubuntu-24.04',
      '--ssh-key-file', keyFile, '--ssh-key', VM_PUBLIC_KEY_A, '--storage', 'ephemeral', '--disk', '20',
      '--payment-mode', 'monthly', '--description', 'VM de testes',
    ], { apiBase, configDir, envApiKey: null });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(creates.length, 1);
    const [{ headers, body }] = creates;
    assert.match(headers['idempotency-key'], /^[0-9a-f-]{36}$/);
    assert.equal(headers['x-organization-id'], 'org_1');
    assert.equal(headers.authorization, 'Bearer user_token');
    assert.deepEqual(body, {
      name: 'minha-vm',
      description: 'VM de testes',
      plan: '2vcpu-4gib',
      payment_mode: 'monthly',
      config: { type_project: 'vm', vm: { image: 'ubuntu-24.04', ssh_public_keys: [VM_PUBLIC_KEY_A, VM_PUBLIC_KEY_B], storage: 'ephemeral', disk_gib: 20 } },
    });
    assert.match(result.stdout, /VM criada: proj_vm \(minha-vm\), status creating\./);
    assert.match(result.stdout, new RegExp(`Senha do console: ${VM_CONSOLE_PASSWORD}`));
    assert.match(result.stdout, /aparece somente agora\. Guarde-a agora em um cofre de senhas: o CLI nao a grava/);
    assert.match(result.stdout, /Chave publica SSH da VM \(confira no primeiro acesso\): ssh-ed25519 AAAAHostKeyFixture/);
    assert.match(result.stdout, /zenifra vm status --project proj_vm/);
    assert.ok(!result.stdout.includes('FixtureKeyA'), 'the customer keys are not echoed');
    // Nothing the CLI keeps on disk carries the password.
    assert.ok(!(await readFile(join(configDir, 'profiles.json'), 'utf8')).includes(VM_CONSOLE_PASSWORD));
  });
});

test('vm create defaults to hourly and the default image, and --json returns the API answer', async () => {
  const creates = [];
  await withCliServer(vmCatalogHandler((req, res, body) => {
    creates.push({ headers: req.headers, body });
    jsonResponse(res, 201, { status: 'success', data: { project_id: 'proj_vm', status: 'creating', vm: { console_password: VM_CONSOLE_PASSWORD } } });
  }), async ({ apiBase, configDir }) => {
    const result = await runCli(['vm', 'create', '--name', 'api', '--plan', '1vcpu-2gib', '--ssh-key', VM_PUBLIC_KEY_A, '--idempotency-key', 'vm-create-fixture-0001', '--json'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(creates[0].headers['idempotency-key'], 'vm-create-fixture-0001');
    assert.equal(creates[0].headers['x-organization-id'], undefined);
    assert.equal(creates[0].body.payment_mode, 'hourly');
    assert.deepEqual(creates[0].body.config, { type_project: 'vm', vm: { image: 'ubuntu-24.04', ssh_public_keys: [VM_PUBLIC_KEY_A] } });
    assert.equal(JSON.parse(result.stdout).data.vm.console_password, VM_CONSOLE_PASSWORD);
  });
});

test('vm create sends the chosen image and warns when a replay has no password', async () => {
  const creates = [];
  await withCliServer(vmCatalogHandler((req, res, body) => {
    creates.push(body);
    jsonResponse(res, 201, { status: 'success', data: { project_id: 'proj_vm', status: 'creating', type: 'vm' } });
  }), async ({ apiBase, configDir }) => {
    const result = await runCli(['vm', 'create', '--name', 'desktop', '--plan', '2vcpu-4gib', '--image', 'ubuntu-24.04-desktop', '--ssh-key', VM_PUBLIC_KEY_A, '--storage', 'ephemeral', '--disk', '20'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(creates[0].config.vm, { image: 'ubuntu-24.04-desktop', ssh_public_keys: [VM_PUBLIC_KEY_A], storage: 'ephemeral', disk_gib: 20 });
    assert.match(result.stdout, /A senha do console nao aparece de novo neste pedido repetido/);
  });
});

test('vm create validates locally and never sends a private key', async () => {
  let creates = 0;
  await withCliServer(vmCatalogHandler((_req, res) => {
    creates += 1;
    jsonResponse(res, 201, { status: 'success', data: {} });
  }), async ({ apiBase, configDir, requests }) => {
    const privateKey = join(configDir, 'id_ed25519');
    await writeFile(privateKey, '-----BEGIN OPENSSH PRIVATE KEY-----\nfixture\n-----END OPENSSH PRIVATE KEY-----\n', 'utf8');
    const cases = [
      [['--name', 'web', '--plan', '2vcpu-4gib', '--ssh-key-file', privateKey], /parece uma chave privada/],
      [['--name', 'web', '--plan', '2vcpu-4gib', '--ssh-key-file', join(configDir, 'nao-existe.pub')], /arquivo nao encontrado/],
      [['--name', 'Web_1', '--plan', '2vcpu-4gib', '--ssh-key', VM_PUBLIC_KEY_A], /ate 32 letras minusculas/],
      [['--name', 'web', '--ssh-key', VM_PUBLIC_KEY_A], /Informe o plano da VM com --plan/],
      [['--name', 'web', '--plan', '2vcpu-4gib', '--storage', 'ssd', '--ssh-key', VM_PUBLIC_KEY_A], /ephemeral .* local .* replicated/],
      [['--name', 'web', '--plan', '2vcpu-4gib', '--payment-mode', 'weekly', '--ssh-key', VM_PUBLIC_KEY_A], /hourly, monthly ou yearly/],
      [['--name', 'web', '--plan', '2vcpu-4gib', '--disk', '10.5', '--ssh-key', VM_PUBLIC_KEY_A], /disco inteiro entre 20 e 1024 GiB/],
      [['--name', 'web', '--plan', 'premium', '--ssh-key', VM_PUBLIC_KEY_A], /Plano de VM invalido: "premium"\. Planos de VM: 1vcpu-2gib, 2vcpu-4gib/],
      [['--name', 'web', '--plan', '2vcpu-4gib', '--image', 'windows', '--ssh-key', VM_PUBLIC_KEY_A], /Imagem de VM invalida: "windows"\. Imagens: ubuntu-24\.04, ubuntu-24\.04-desktop\. /],
      [['--name', 'web', '--plan', '1vcpu-2gib', '--image', 'ubuntu-24.04-desktop', '--ssh-key', VM_PUBLIC_KEY_A], /pelo menos 4 GiB de memoria; 1vcpu-2gib tem 2 GiB/],
      [['--name', 'web', '--plan', '2vcpu-4gib', '--disk', '2000', '--ssh-key', VM_PUBLIC_KEY_A], /entre 20 e 1024 GiB para o plano 2vcpu-4gib/],
      [['--name', 'web', '--plan', '2vcpu-4gib'], /ao menos uma chave SSH publica.*--ssh-key-file ~\/\.ssh\/id_ed25519\.pub/],
    ];
    for (const [args, pattern] of cases) {
      const before = requests.length;
      const result = await runCli(['vm', 'create', ...args], { apiBase, configDir });
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stderr, pattern, args.join(' '));
      if (pattern.source.includes('privada')) assert.equal(requests.length, before, 'a private key stops before any request');
    }
    assert.equal(creates, 0);
  });
});

test('vm create explains refusals in Portuguese and how to repeat after a dropped connection', async () => {
  let mode = 'agent-only';
  await withCliServer(vmCatalogHandler((req, res) => {
    if (mode === 'agent-only') return jsonResponse(res, 403, { status: 'failed', code: 'VM_CREATION_AGENT_ONLY', message: 'Virtual machines are created together with an agent' });
    if (mode === 'capacity') return jsonResponse(res, 409, { status: 'failed', code: 'VM_CAPACITY_UNAVAILABLE', message: 'There is no capacity available for this plan right now' });
    req.socket.destroy();
  }), async ({ apiBase, configDir }) => {
    const args = ['vm', 'create', '--name', 'web', '--plan', '2vcpu-4gib', '--ssh-key', VM_PUBLIC_KEY_A, '--idempotency-key', 'vm-create-fixture-0002'];
    let result = await runCli(args, { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /criacao direta de VM ainda nao esta liberada para esta organizacao.*Criar VM para utilizacao com Docker/);
    mode = 'capacity';
    result = await runCli(args, { apiBase, configDir });
    assert.match(result.stderr, /Nao ha capacidade disponivel para este plano agora/);
    mode = 'drop';
    result = await runCli(args, { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /repita o mesmo comando com --idempotency-key vm-create-fixture-0002 para nao criar outra/);
  });
});

test('create project with a VM plan points to vm create instead of "Plano invalido"', async () => {
  await withCliServer(async (_req, res) => jsonResponse(res, 404, { status: 'failed', message: 'not found' }), async ({ apiBase, configDir, requests }) => {
    const result = await runCli(['create', 'project', '--name', 'vm', '--plan', '2vcpu-4gib', '--payment-mode', 'hourly', '--config', '{"type_project":"vm"}'], { apiBase, configDir });
    assert.equal(result.code, 1);
    assert.doesNotMatch(result.stderr, /Plano invalido/);
    assert.match(result.stderr, /"2vcpu-4gib" e um plano de maquina virtual\. Crie a VM com "zenifra vm create --name <nome> --plan 2vcpu-4gib/);
    assert.equal(requests.length, 0);
  });
});

test('vm images lists the catalog without a token', async () => {
  await withCliServer(async (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    if (req.method === 'GET' && req.url === '/v1/project/vm/images') return jsonResponse(res, 200, { status: 'success', data: VM_IMAGES_FIXTURE });
    jsonResponse(res, 404, { status: 'failed', message: 'not found' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['vm', 'images'], { apiBase, configDir, envApiKey: null });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /ubuntu-24\.04\s+Ubuntu 24\.04 LTS\s+ubuntu\s+-\s+-\s+sim/);
    assert.match(result.stdout, /ubuntu-24\.04-desktop\s+Ubuntu Desktop 24\.04 LTS \(XFCE\)\s+ubuntu\s+4 GiB\s+desktop/);
    assert.deepEqual(JSON.parse((await runCli(['vm', 'images', '--json'], { apiBase, configDir, envApiKey: null })).stdout), VM_IMAGES_FIXTURE);
  });
});

test('vm plans print exact prices, the yearly price and the disk apart, without a token', async () => {
  const plans = [{
    plan: '1vcpu-1gib',
    display_name: 'VM Essencial',
    prices: { hourly: 6, monthly: 3490, yearly: 38390 },
    features: [],
    permissions: { cpu: 1, memory_gib: 1, bandwidth_mbps: 50, upload_mbps: 25, transfer_gib: 50, type_product: 'vm' },
    disk: { min_gib: 20, default_gib: 20, max_gib: 1024 },
  }, {
    plan: '1vcpu-2gib',
    display_name: 'VM Desenvolvedor',
    prices: { hourly: 8, monthly: 4490, yearly: 49390 },
    features: [],
    // A Core before the split upload sends only the download.
    permissions: { cpu: 1, memory_gib: 2, bandwidth_mbps: 100, transfer_gib: 200, type_product: 'vm' },
    disk: { min_gib: 20, default_gib: 20, max_gib: 1024 },
  }];
  await withCliServer(async (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers['x-api-key'], undefined);
    if (req.method === 'GET' && req.url === '/v1/project/vm/plans') return jsonResponse(res, 200, { status: 'success', message: 'ok', data: plans });
    jsonResponse(res, 404, { status: 'failed', message: 'not found' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['vm', 'plans'], { apiBase, configDir, envApiKey: null });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Download\/Upload/);
    assert.match(result.stdout, /1vcpu-1gib\s+VM Essencial\s+1\s+1 GiB\s+50\/25 Mbps\s+50 GiB\s+R\$\s?0,06\s+R\$\s?34,90\s+R\$\s?383,90/);
    assert.match(result.stdout, /1vcpu-2gib\s+VM Desenvolvedor\s+1\s+2 GiB\s+100 Mbps\s+200 GiB/);
    assert.match(result.stdout, /Nenhum plano inclui disco/);
    assert.deepEqual(JSON.parse((await runCli(['vm', 'plans', '--json'], { apiBase, configDir, envApiKey: null })).stdout), plans);
  });
});

test('vm list asks only for vm projects', async () => {
  const calls = [];
  await withCliServer(async (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url.startsWith('/v1/project?')) {
      return jsonResponse(res, 200, {
        status: 'success',
        data: {
          projects: [{ id: 'proj_vm', name: 'web', status: 'running', plan: '1vcpu-1gib', type_project: 'vm' }],
          pagination: { page: 1, pages: 1, total: 1 },
        },
      });
    }
    jsonResponse(res, 404, { status: 'failed', message: 'not found' });
  }, async ({ apiBase, configDir }) => {
    const result = await runCli(['vm', 'list', '--org', 'org_1'], { apiBase, configDir });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(calls[0], 'GET /v1/project?type=vm&page=1&limit=15');
    assert.match(result.stdout, /web\s+running\s+1vcpu-1gib/);
  });
});

const vmProject = (extra = {}) => ({
  id: 'p1', name: 'web', status: 'running', plan: '1vcpu-1gib', type_project: 'vm', console_password: 'nao-deve-sair',
  vm: {
    image: 'ubuntu-24.04', default_user: 'dev', internal_hostname: 'web.org_1.zenifra.local', disk_gib: 20, bandwidth_mbps: 50, upload_mbps: 25,
    transfer: { period: '2026-11', used_bytes: 1610612736, quota_bytes: 53687091200, throttled: false },
  },
  ...extra,
});

test('vm status shows the internal address, the disk and the transfer use', async () => {
  let project = vmProject();
  await withCliServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/project/p1') return jsonResponse(res, 200, { status: 'success', data: project });
    jsonResponse(res, 404, { status: 'failed', message: 'not found' });
  }, async ({ apiBase, configDir }) => {
    const run = (...extra) => runCli(['vm', 'status', '--org', 'org_1', '--project', 'p1', ...extra], { apiBase, configDir });
    const ok = await run();
    assert.equal(ok.code, 0, ok.stderr);
    assert.match(ok.stdout, /Usuario\s+dev/);
    assert.match(ok.stdout, /Endereco interno\s+web\.org_1\.zenifra\.local/);
    assert.match(ok.stdout, /Disco\s+20 GiB/);
    assert.match(ok.stdout, /Velocidade\s+50 Mbps de download e 25 Mbps de upload/);
    assert.match(ok.stdout, /Trafego \(2026-11\)\s+1\.5 GB de 50 GB/);
    assert.doesNotMatch(ok.stdout, /IPv6|SSH/);

    project = vmProject({ vm: { ...vmProject().vm, bandwidth_mbps: 20, upload_mbps: 20, transfer: { ...vmProject().vm.transfer, throttled: true } } });
    assert.match((await run()).stdout, /20 Mbps de download e 20 Mbps de upload \(franquia do mes esgotada\)/);

    const { upload_mbps: _upload, ...olderVm } = vmProject().vm;
    project = vmProject({ vm: olderVm });
    assert.match((await run()).stdout, /Velocidade\s+50 Mbps\s*\n/);

    project = vmProject({ status: 'creating', vm: { image: 'ubuntu-24.04', default_user: 'dev', internal_hostname: null, disk_gib: 20, bandwidth_mbps: 50, transfer: null } });
    const creating = await run();
    assert.equal(creating.code, 0, creating.stderr);
    assert.match(creating.stdout, /Endereco interno\s+-/);
    assert.doesNotMatch(creating.stdout, /undefined|NaN/);

    project = vmProject();
    const json = JSON.parse((await run('--json')).stdout);
    assert.deepEqual(Object.keys(json).sort(), ['id', 'name', 'plan', 'status', 'type_project', 'vm']);
    assert.doesNotMatch(JSON.stringify(json), /console_password/);
  });
});

test('vm start, stop, restart and delete call the lifecycle routes', async () => {
  const calls = [];
  await withCliServer(async (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.method === 'GET') return jsonResponse(res, 200, { status: 'success', data: vmProject() });
    const status = req.url.endsWith('/stop') ? 'stopped' : 'running';
    if (req.method === 'DELETE') return jsonResponse(res, 202, { status: 'success', data: { project_id: 'p1', status: 'deleting' } });
    jsonResponse(res, 202, { status: 'success', data: { project_id: 'p1', status } });
  }, async ({ apiBase, configDir }) => {
    const run = (...args) => runCli(['vm', ...args, '--org', 'org_1', '--project', 'p1'], { apiBase, configDir });
    for (const [action, call, status] of [['start', 'PATCH /v1/project/p1/resume', 'running'], ['stop', 'PATCH /v1/project/p1/stop', 'stopped'], ['restart', 'POST /v1/project/p1/vm/restart', 'running']]) {
      calls.length = 0;
      const result = await run(action);
      assert.equal(result.code, 0, result.stderr);
      assert.ok(calls.includes(call), `${action}: ${calls}`);
      assert.match(result.stdout, new RegExp(`VM p1: ${status}`));
    }
    calls.length = 0;
    const refused = await run('delete');
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /exige --yes/);
    assert.deepEqual(calls, []);
    const done = await run('delete', '--yes');
    assert.equal(done.code, 0, done.stderr);
    assert.ok(calls.includes('DELETE /v1/project/p1'));
    assert.match(done.stdout, /Exclusao da VM solicitada/);
  });
});

test('vm commands refuse projects that are not virtual machines', async () => {
  const calls = [];
  await withCliServer(async (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    jsonResponse(res, 200, { status: 'success', data: { id: 'h1', name: 'site', status: 'running', type_project: 'http' } });
  }, async ({ apiBase, configDir }) => {
    for (const args of [['start'], ['stop'], ['restart'], ['delete', '--yes'], ['status']]) {
      calls.length = 0;
      const result = await runCli(['vm', ...args, '--org', 'org_1', '--project', 'h1'], { apiBase, configDir });
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stderr, /nao e uma maquina virtual/);
      assert.deepEqual(calls, ['GET /v1/project/h1']);
    }
  });
});
