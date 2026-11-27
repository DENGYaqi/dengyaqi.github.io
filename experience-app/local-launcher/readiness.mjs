import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
export const readinessErrors = ['model_missing', 'model_mismatch', 'model_unavailable', 'model_timeout', 'embedding_missing'];

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifyReadiness(program) {
  try {
    for (const file of [{ path: program.executable, sha256: program.sha256 }, ...program.files]) {
      if (await digest(file.path) !== file.sha256) throw new Error('artifact');
    }
  } catch { throw new Error('artifact'); }
}

// Only an administrator's local, fingerprinted program can perform readiness work.
// The website cannot supply a command, executable or arguments.
export async function runReadiness(program, timeout, recordStarted = () => {}, dependencies = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^YAQI_/i.test(key)));
  let output = '', failed = false;
  try {
    output = (await (dependencies.execute || execute)(program.executable, program.args, {
      cwd: program.cwd, env, shell: false, windowsHide: true, timeout, maxBuffer: 128 * 1024,
    })).stdout;
  } catch (error) { failed = true; output = error.stdout || ''; }
  let result;
  const reported = new Set();
  for (const line of String(output).split(/\r?\n/)) {
    let item;
    try { item = JSON.parse(line); } catch { continue; }
    if (item && typeof item === 'object') {
      if (Number.isSafeInteger(item.started_pid) && item.started_pid > 0 && !reported.has(item.started_pid)) {
        reported.add(item.started_pid);
        recordStarted(`native:${item.started_pid}`);
      }
      if (typeof item.ok === 'boolean') result = item;
    }
  }
  if (failed || result?.ok !== true) throw new Error([...readinessErrors, 'artifact', 'config'].includes(result?.error) ? result.error : 'health');
}
