import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/zenifra.mjs', import.meta.url));
const ROTATE = 'PATCH /v1/project/proj_pg/database/password';
const STATUS = 'GET /v1/project/proj_pg/database/password/op_1';
const RUNNING = { status: 200, body: { status: 'success', data: { operation_id: 'op_1', state: 'running' } } };
const ACCEPTED = { status: 202, body: { status: 'accepted', data: { operation_id: 'op_1', state: 'running' } } };
const COMPLETED = { status: 200, body: { status: 'success', data: { operation_id: 'op_1', state: 'completed', password: 'nova/senha', linked_applications: [] } } };

let directory;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenifra-cli-password-'));
  // A API e simulada dentro do processo da CLI: cada rota devolve as respostas em ordem e repete a ultima.
  await writeFile(join(directory, 'api.mjs'), `
const routes = JSON.parse(process.env.FAKE_API);
globalThis.fetch = async (input, init = {}) => {
  const route = (init.method || 'GET') + ' ' + new URL(input).pathname;
  process.stderr.write('REQ ' + route + '\\n');
  const replies = routes[route];
  if (!replies) return Response.json({ message: 'rota inesperada ' + route }, { status: 404 });
  const reply = replies.length > 1 ? replies.shift() : replies[0];
  if (reply === 'offline') throw new TypeError('fetch failed');
  return Response.json(reply.body, { status: reply.status });
};
`);
});
after(() => rm(directory, { recursive: true, force: true }));

function run(args, routes) {
  const project = { status: 200, body: { status: 'success', data: { _id: 'proj_pg', type: 'database', type_project: 'postgresql', organization_id: 'org_1' } } };
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ['--import', pathToFileURL(join(directory, 'api.mjs')).href, CLI, 'database', 'credentials', ...args, '--project', 'proj_pg'], {
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        ZENIFRA_CONFIG_DIR: join(directory, 'config'),
        ZENIFRA_API_KEY: 'znf_teste',
        FAKE_API: JSON.stringify({ 'GET /v1/project/proj_pg': [project], ...routes }),
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ code, stdout, stderr, calls: (route) => stderr.split('\n').filter((line) => line === `REQ ${route}`).length }));
  });
}

const rotate = (...args) => ['rotate', '--interval', '0.1', ...args];

test('a troca que termina na hora mostra a senha sem consultar a operacao', async () => {
  const result = await run(rotate(), { [ROTATE]: [{ ...COMPLETED }] });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Senha: .*nova\/senha/);
  assert.equal(result.calls(STATUS), 0);
});

test('a troca demorada espera, passa por falhas temporarias e mostra a senha', async () => {
  const result = await run(rotate(), {
    [ROTATE]: [ACCEPTED],
    [STATUS]: [RUNNING, 'offline', { status: 503, body: { message: 'indisponivel' } }, { status: 429, body: { message: 'limite' } }, COMPLETED],
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Senha: .*nova\/senha/);
  assert.match(result.stderr, /zenifra database credentials status --project proj_pg --operation op_1/);
  assert.equal(result.calls(ROTATE), 1);
  assert.equal(result.calls(STATUS), 5);
});

test('com --json a saida continua sendo so o JSON', async () => {
  const result = await run(rotate('--json'), { [ROTATE]: [ACCEPTED], [STATUS]: [COMPLETED] });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).password, 'nova/senha');
});

test('a troca que falha diz que a senha anterior continua valendo', async () => {
  const result = await run(rotate(), {
    [ROTATE]: [ACCEPTED],
    [STATUS]: [{ status: 200, body: { status: 'success', data: { operation_id: 'op_1', state: 'failed', code: 'DATABASE_CREDENTIAL_ROTATION_FAILED' } } }],
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /A senha nao foi trocada e a anterior continua valendo/);
  assert.equal(result.calls(STATUS), 1);
});

test('ao fim do prazo ensina a receber a senha depois', async () => {
  const result = await run(rotate('--timeout', '1'), { [ROTATE]: [ACCEPTED], [STATUS]: [RUNNING] });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /ainda nao terminou\. Receba a senha com: zenifra database credentials status/);
});

test('opcao de espera invalida e recusada antes de trocar a senha', async () => {
  const result = await run(['rotate', '--interval', 'abc'], { [ROTATE]: [ACCEPTED] });
  assert.equal(result.code, 1);
  assert.equal(result.calls(ROTATE), 0);
});

test('a conexao da troca demorada vai para o arquivo privado', async () => {
  const file = join(directory, 'db.env');
  const result = await run(rotate('--connection-file', file), {
    [ROTATE]: [ACCEPTED],
    [STATUS]: [COMPLETED],
    'GET /v1/project/proj_pg/database/connection': [{ status: 200, body: { data: { connectionString: 'postgresql://app:********@db.example.test:5432/app' } } }],
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(await readFile(file, 'utf8'), /app:nova%2Fsenha@db\.example\.test/);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.doesNotMatch(result.stdout, /nova(\/|%2F)senha/);
});

test('se o arquivo nao puder ser gravado, a senha aparece na tela', async () => {
  const result = await run(rotate('--connection-file', join(directory, 'nao-existe', 'db.env')), {
    [ROTATE]: [ACCEPTED],
    [STATUS]: [COMPLETED],
    'GET /v1/project/proj_pg/database/connection': [{ status: 200, body: { data: { connectionString: 'postgresql://app:********@db.example.test:5432/app' } } }],
  });
  assert.equal(result.code, 1);
  assert.match(result.stdout, /Senha: .*nova\/senha/);
});

test('credentials status recebe a senha, avisa quando ja foi entregue e quando expirou', async () => {
  const status = (reply) => run(['status', '--operation', 'op_1'], { [STATUS]: [reply] });

  const completed = await status(COMPLETED);
  assert.equal(completed.code, 0, completed.stderr);
  assert.match(completed.stdout, /Senha: .*nova\/senha/);

  const running = await status(RUNNING);
  assert.equal(running.code, 0);
  assert.match(running.stdout, /ainda esta em andamento/);

  const delivered = await status({ status: 200, body: { data: { operation_id: 'op_1', state: 'completed', password_delivered: true } } });
  assert.equal(delivered.code, 1);
  assert.match(delivered.stderr, /ja foi entregue em outra consulta/);

  const expired = await status({ status: 404, body: { code: 'DATABASE_CREDENTIAL_ROTATION_NOT_FOUND', message: 'not found' } });
  assert.equal(expired.code, 1);
  assert.match(expired.stderr, /nao encontrada ou expirada/);
});
