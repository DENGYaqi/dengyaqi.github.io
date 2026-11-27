import { readFile, writeFile, mkdir, rename, unlink, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fingerprint, validateConfig } from './config.mjs';
import { LocalDocker } from './docker.mjs';
import { localCatalog } from '../src/local-launch.js';
import { BRAUN_ID, MODEL, MODEL_DIGEST } from './braun-readiness.mjs';

export const containerNames = [
  'braun-local-postgres-1', 'braun-local-redis-1', 'braun-local-mongo-1', 'braun-storage',
  'braun-local-gateway', 'braun-python-api', 'braun-admin-api', 'braun-chat-api',
  'braun-local-admin-ui-1', 'braun-local-chat-ui-1',
];
const note = {
  zh: '分别启动本地管理端或聊天端，复用已有服务。聊天端会先检查 Qwen 与 BGE 模型。请使用现有本地测试账号。',
  en: 'Launch local administration or chat and reuse running services. Chat checks Qwen and BGE first. Use the existing local test account.',
  ja: 'ローカル管理画面またはチャットを起動し、実行中のサービスを再利用します。チャットはQwenとBGEを確認します。既存のローカルテスト用アカウントを使用してください。',
  fr: 'Lancez l’administration ou le chat local en réutilisant les services actifs. Le chat vérifie Qwen et BGE. Utilisez le compte de test local existant.',
};
const hash = data => createHash('sha256').update(data).digest('hex');
const read = path => readFile(path, 'utf8');
const json = text => JSON.parse(text.replace(/^\uFEFF/, ''));

export function parseVars(text) {
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (value.startsWith('"')) value = JSON.parse(value);
    else if (value.startsWith("'")) { if (!value.endsWith("'")) throw new Error('Invalid local variable quoting'); value = value.slice(1, -1); }
    env[match[1]] = value;
  }
  return env;
}

export function patchLocalCatalog(text, entry) {
  const env = parseVars(text), catalog = localCatalog(env);
  if (!env.LOCAL_LAUNCH_CATALOG || !Object.hasOwn(catalog, BRAUN_ID)) throw new Error('Existing local catalog is missing or invalid');
  const before = structuredClone(catalog);
  catalog[BRAUN_ID] = entry;
  const enabled = json(env.LOCAL_LAUNCH_PROJECT_IDS || '[]');
  if (!Array.isArray(enabled) || enabled.some(id => !Object.hasOwn(catalog, id))) throw new Error('Invalid local launch IDs');
  if (!enabled.includes(BRAUN_ID)) enabled.push(BRAUN_ID);
  const output = { LOCAL_LAUNCH_PROJECT_IDS: JSON.stringify(enabled) };
  const parts = []; let part = {};
  for (const [id, item] of Object.entries(catalog)) {
    if (Buffer.byteLength(JSON.stringify({ [id]: item })) > 4500) throw new Error('Catalog entry is too large');
    if (Buffer.byteLength(JSON.stringify({ ...part, [id]: item })) > 4500) { parts.push(part); part = {}; }
    part[id] = item;
  }
  if (Object.keys(part).length) parts.push(part);
  if (parts.length > 16) throw new Error('Catalog has too many parts');
  output.LOCAL_LAUNCH_CATALOG = JSON.stringify(parts.length === 1 ? parts[0] : { parts: parts.length });
  if (parts.length > 1) parts.forEach((value, index) => { output[`LOCAL_LAUNCH_CATALOG_${index + 1}`] = JSON.stringify(value); });
  const after = localCatalog(output);
  if (Object.keys(after).length !== Object.keys(catalog).length) throw new Error('Invalid updated catalog');
  for (const id of Object.keys(before)) if (id !== BRAUN_ID && !isDeepStrictEqual(before[id], after[id])) throw new Error('Unrelated catalog entry changed');
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const kept = text.split(/\r?\n/).filter(line => !/^LOCAL_LAUNCH_(?:PROJECT_IDS|CATALOG(?:_\d+)?)\s*=/.test(line));
  while (kept.at(-1) === '') kept.pop();
  // dotenv keeps escaped double quotes literally. Single-quote JSON and encode
  // apostrophes inside it so Wrangler and the configuration checker agree.
  return kept.concat(Object.entries(output).map(([key, value]) => `${key}='${value.replaceAll("'", '\\u0027')}'`), '').join(newline);
}

export function selectContainers(infos) {
  const byName = new Map(infos.map(info => [info.Name?.replace(/^\//, ''), info]));
  if (infos.length !== containerNames.length || byName.size !== containerNames.length) throw new Error('Expected exactly ten Braun containers');
  const result = containerNames.map(name => {
    const info = byName.get(name), labels = info?.Config?.Labels || {};
    const expected = ['braun-local-gateway', 'braun-python-api', 'braun-admin-api', 'braun-chat-api'].includes(name) ? 'braun-services' : 'braun-local';
    if (!info || !/^[0-9a-f]{64}$/.test(info.Id) || info.State?.Paused || info.State?.Restarting ||
        (name !== 'braun-storage' && labels['com.docker.compose.project'] !== expected)) throw new Error('Container identity must be reviewed: ' + name);
    return { id: info.Id, fingerprint: fingerprint(info) };
  });
  if (new Set(result.map(item => item.id)).size !== result.length) throw new Error('Duplicate container identity');
  const python = byName.get('braun-python-api');
  if (!(python.Mounts || []).some(mount => mount.Type === 'volume' && mount.Name === 'braun_e2e_models' && mount.Destination === '/models' && mount.RW === false)) throw new Error('The existing read-only BGE model volume was not found');
  return result;
}

export async function prepareBraun(options, dependencies = {}) {
  const launcherPath = resolve(options.launcherPath), devVarsPath = resolve(options.devVarsPath);
  const originals = new Map([[launcherPath, await read(launcherPath)], [devVarsPath, await read(devVarsPath)]]);
  const config = json(originals.get(launcherPath));
  validateConfig(config);
  if (!config.projects[BRAUN_ID]) throw new Error('The Braun project must already exist');
  const storageRoot = resolve(options.storageRoot), ollamaPath = resolve(options.ollamaPath);
  const readinessScript = fileURLToPath(new URL('./braun-readiness.mjs', import.meta.url));
  const runtimePath = join(dirname(launcherPath), 'braun-readiness.private.json');
  try { originals.set(runtimePath, await read(runtimePath)); } catch (error) { if (error.code !== 'ENOENT') throw error; originals.set(runtimePath, null); }
  const properties = await read(join(storageRoot, '.local/runtime/java-local.properties'));
  if (!/^local-test\.auth\.enabled\s*=\s*true\s*$/m.test(properties)) throw new Error('The existing local chat test login is not enabled');
  await access(join(storageRoot, '.local/runtime/chat-login.json'), constants.R_OK);
  const docker = dependencies.docker || new LocalDocker(config);
  const contexts = json(await docker.command(['context', 'inspect', config.context.name]));
  if (contexts.length !== 1 || contexts[0].Endpoints?.docker?.Host !== config.context.endpoint) throw new Error('Docker context changed');
  const infos = json(await docker.commandLocal(['inspect', '--type', 'container', ...containerNames]));
  const containers = selectContainers(infos);
  const runtime = { project_id: BRAUN_ID, model: MODEL, model_digest: MODEL_DIGEST,
    ollama_path: ollamaPath, ollama_sha256: hash(await readFile(ollamaPath)),
    docker_path: config.docker_path, docker_context: config.context.name,
    python_container_id: containers[containerNames.indexOf('braun-python-api')].id, model_timeout_seconds: 120 };
  const runtimeText = JSON.stringify(runtime, null, 2) + '\n';
  const files = [
    { path: readinessScript, sha256: hash(await readFile(readinessScript)) },
    { path: runtimePath, sha256: hash(runtimeText) },
    { path: ollamaPath, sha256: runtime.ollama_sha256 },
    { path: config.docker_path, sha256: hash(await readFile(config.docker_path)) },
  ];
  const before = structuredClone(config.projects);
  const health = ['http://127.0.0.1:18002/health/',
      'http://127.0.0.1:18081/aigc-oneapi-start/health/n', 'http://127.0.0.1:18081/aigc-oneapi-start/health/r',
      'http://127.0.0.1:18081/aigc-oneapi-start/health/m', 'http://127.0.0.1:18081/aigc-oneapi-start/health/mar'];
  const entry = { ...config.projects[BRAUN_ID], mode: 'docker', reason: note, display: { kind: 'web', note, targets: ['admin','chat'] },
    containers, timeout_seconds: 600, targets: {
      admin: { open_url:'http://127.0.0.1:3010/', health_urls:['http://127.0.0.1:3010/', ...health] },
      chat: { open_url:'http://127.0.0.1:3011/#/auth', health_urls:['http://127.0.0.1:3011/', ...health],
        readiness_program: { executable: process.execPath, sha256: hash(await readFile(process.execPath)), cwd: dirname(readinessScript), args: [readinessScript, '--config', runtimePath], files } },
    } };
  delete entry.open_url; delete entry.health_urls; delete entry.readiness_program;
  config.projects[BRAUN_ID] = entry;
  validateConfig(config);
  for (const id of Object.keys(before)) if (id !== BRAUN_ID && !isDeepStrictEqual(before[id], config.projects[id])) throw new Error('Unrelated project changed');
  const writes = new Map([[runtimePath, runtimeText], [launcherPath, JSON.stringify(config, null, 2) + '\n'],
    [devVarsPath, patchLocalCatalog(originals.get(devVarsPath), entry.display)]]);
  return { originals, writes, summary: { project: entry.title, containers: containers.length, model: MODEL, chat: entry.targets.chat.open_url, admin: entry.targets.admin.open_url, remoteChanges: false } };
}

export async function applyBraun(plan) {
  // Check every source before the first write; keep private backups outside Git.
  for (const [path, expected] of plan.originals) {
    let actual = null;
    try { actual = await read(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (actual !== expected) throw new Error('A configuration changed during preparation; nothing was applied');
  }
  const launcherPath = [...plan.originals.keys()][0];
  const backup = join(dirname(launcherPath), 'backups', 'braun-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(backup, { recursive: true });
  await writeFile(join(backup, 'manifest.private.json'), JSON.stringify([...plan.writes.keys()].map((path, index) => ({ path, backup: plan.originals.get(path) === null ? null : `${index}.private.backup` })), null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  let index = 0;
  const targets = [], completed = [];
  try {
    for (const [path, content] of plan.writes) {
      const original = plan.originals.get(path);
      if (original !== null) await writeFile(join(backup, `${index}.private.backup`), original, { mode: 0o600, flag: 'wx' });
      const temporary = path + '.braun-' + crypto.randomUUID() + '.tmp';
      targets.push({ path, temporary, content });
      await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
      index++;
    }
    for (const target of targets) {
      let current = null;
      try { current = await read(target.path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (current !== plan.originals.get(target.path)) throw new Error('Configuration changed before replacement');
      await rename(target.temporary, target.path); completed.push(target);
    }
  } catch (error) {
    for (const target of completed.reverse()) {
      // Do not overwrite an edit made by another process after our replacement.
      if (await read(target.path) !== target.content) continue;
      const original = plan.originals.get(target.path);
      if (original === null) await unlink(target.path);
      else await writeFile(target.path, original, { mode: 0o600 });
    }
    throw error;
  } finally { for (const target of targets) { try { await unlink(target.temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } } }
  return { ...plan.summary, appliedLocally: true, backup };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), apply = args[0] === '--apply-local';
    if (!apply && args[0] !== '--check') throw new Error('Use --check or --apply-local');
    const values = {};
    for (let i = 1; i < args.length; i += 2) { if (!['--launcher','--dev-vars','--storage','--ollama'].includes(args[i]) || !args[i + 1]) throw new Error('Invalid argument'); values[args[i]] = args[i + 1]; }
    const plan = await prepareBraun({ launcherPath: values['--launcher'] || 'D:/project-demos/local-launch/launcher.private.json',
      devVarsPath: values['--dev-vars'] || fileURLToPath(new URL('../.dev.vars', import.meta.url)),
      storageRoot: values['--storage'] || 'D:/项目/贝朗/storage',
      ollamaPath: values['--ollama'] || join(process.env.LOCALAPPDATA, 'Programs/Ollama/ollama.exe') });
    console.log(JSON.stringify(apply ? await applyBraun(plan) : { ...plan.summary, appliedLocally: false }, null, 2));
  } catch (error) { console.error('Braun local configuration failed: ' + error.message); process.exitCode = 1; }
}
