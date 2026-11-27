import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const sleep = ms => new Promise(done => setTimeout(done, ms));
export const BRAUN_ID = '2e620cce-393f-4d4f-bd53-927a56985c98';
export const MODEL = 'qwen2.5:7b';
export const MODEL_DIGEST = '845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e';
const origin = 'http://127.0.0.1:11434';
const embeddingProbe = "from pathlib import Path; import json; p=Path('/models/bge-base-zh'); c=json.loads((p/'config.json').read_text()); assert c.get('hidden_size')==768; assert (p/'vocab.txt').is_file(); assert any((p/n).is_file() and (p/n).stat().st_size>1000000 for n in ['pytorch_model.bin','model.safetensors']); print('BRAUN_BGE_READY')";

export function validateBraunReadiness(config) {
  if (!config || config.project_id !== BRAUN_ID || config.model !== MODEL || config.model_digest !== MODEL_DIGEST ||
      !isAbsolute(config.ollama_path || '') || !/^[0-9a-f]{64}$/.test(config.ollama_sha256) ||
      !isAbsolute(config.docker_path || '') || !/^[A-Za-z0-9_-]+$/.test(config.docker_context || '') ||
      !/^[0-9a-f]{64}$/.test(config.python_container_id || '') ||
      !Number.isInteger(config.model_timeout_seconds) || config.model_timeout_seconds < 5 || config.model_timeout_seconds > 120) throw new Error('config');
  return config;
}

async function startOllama(config, onStarted) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(config.ollama_path)) hash.update(part);
  if (hash.digest('hex') !== config.ollama_sha256) throw new Error('artifact');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^YAQI_/i.test(key)));
  const child = spawn(config.ollama_path, ['serve'], {
    shell: false, windowsHide: true, detached: true, stdio: 'ignore',
    env: { ...env, OLLAMA_HOST: '127.0.0.1:11434' },
  });
  await new Promise((done, reject) => { child.once('spawn', done); child.once('error', reject); });
  onStarted(child.pid);
  child.unref();
}

// Empty-prompt loading uses only an already-installed model. No pull/build/install
// command is accepted or executed by this module.
export async function checkBraunReadiness(input, dependencies = {}) {
  const config = validateBraunReadiness(input);
  const request = dependencies.fetch || fetch;
  const wait = dependencies.sleep || sleep;
  const start = dependencies.startOllama || startOllama;
  const run = dependencies.execute || execute;
  let response;
  try { response = await request(origin + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(3000) }); }
  catch (error) {
    // A timeout, permission failure or another occupant is not evidence that the
    // daemon is absent. Start only on an explicit connection refusal.
    if (error.cause?.code !== 'ECONNREFUSED') throw new Error('model_unavailable');
    await start(config, dependencies.onStarted || (() => {}));
    for (let attempt = 0; attempt < 20; attempt++) {
      try { response = await request(origin + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(1000) }); break; }
      catch { await wait(500); }
    }
  }
  if (!response?.ok) { await response?.body?.cancel(); throw new Error('model_unavailable'); }
  let tags;
  try { tags = await response.json(); } catch { throw new Error('model_unavailable'); }
  if (!Array.isArray(tags.models)) throw new Error('model_unavailable');
  const model = tags.models.find(item => item.name === config.model || item.model === config.model);
  if (!model) throw new Error('model_missing');
  if (String(model.digest).replace(/^sha256:/, '') !== config.model_digest) throw new Error('model_mismatch');
  try {
    const result = await run(config.docker_path, ['--context', config.docker_context, 'exec', config.python_container_id,
      '/opt/braun/venv/bin/python', '-c', embeddingProbe], { shell: false, windowsHide: true, timeout: 10000, maxBuffer: 8192 });
    if (result.stdout.trim() !== 'BRAUN_BGE_READY') throw new Error();
  } catch { throw new Error('embedding_missing'); }
  let loaded;
  try {
    const warm = await request(origin + '/api/generate', { method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(config.model_timeout_seconds * 1000),
      body: JSON.stringify({ model: config.model, prompt: '', stream: false, keep_alive: '5m' }) });
    if (!warm.ok) { await warm.body?.cancel(); throw new Error(); }
    loaded = await warm.json();
  } catch (error) { throw new Error(['TimeoutError', 'AbortError'].includes(error.name) ? 'model_timeout' : 'model_unavailable'); }
  if (loaded.done !== true || loaded.error) throw new Error('model_unavailable');
  return { ok: true };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== '--config') throw new Error('config');
    const config = JSON.parse(await readFile(process.argv[3], 'utf8'));
    const result = await checkBraunReadiness(config, { onStarted: pid => process.stdout.write(JSON.stringify({ started_pid: pid }) + '\n') });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    const allowed = ['config','artifact','model_missing','model_mismatch','model_unavailable','model_timeout','embedding_missing'];
    process.stdout.write(JSON.stringify({ ok: false, error: allowed.includes(error.message) ? error.message : 'model_unavailable' }) + '\n');
    process.exitCode = 1;
  }
}
