#!/usr/bin/env node
// Runner lintas platform: menjaga urutan silang, reset, metadata, dan konfirmasi durasi.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const readline = require('readline');
const util = require('util');

const ROOT = path.resolve(__dirname, '../..');
const K6_DIR = path.resolve(__dirname, '..');
const NEST_DIR = path.join(ROOT, 'main_project/esensi-backend');
const LARAVEL_DIR = path.join(ROOT, 'absensi-app-v1-production/esensi-backend');
const RESULTS_DIR = path.resolve(process.env.K6_RESULTS_DIR || path.join(K6_DIR, 'results'));
const ENDPOINTS = ['login', 'kegiatan', 'registrasi', 'scan', 'statistik'];
const SCRIPT_FILES = {
  login: '01-login.js',
  kegiatan: '02-kegiatan.js',
  registrasi: '03-registrasi.js',
  scan: '04-scan.js',
  statistik: '05-statistik.js',
};
let activeLogPath = null;

function appendLog(text) {
  if (activeLogPath) fs.appendFileSync(activeLogPath, text);
}

function emitCaptured(stream, text) {
  if (!text) return;
  appendLog(text);
  stream.write(text);
}

function enableConsoleSessionLogging() {
  for (const level of ['log', 'info', 'warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      appendLog(`${util.format(...args)}\n`);
      original(...args);
    };
  }
}

function parseArgs(args) {
  const options = {
    target: process.env.TARGET || 'all',
    vus: (process.env.LEVELS || '25 50 100').split(/[ ,]+/).filter(Boolean).map(Number),
    repeat: Number(process.env.REPEAT) || 5,
    cooldown: Number(process.env.COOLDOWN) || 30,
    condition: process.env.CONDITION || '',
    endpoints: ENDPOINTS,
    yes: false,
    matrixId: process.env.MATRIX_ID || '',
    resume: process.env.RESUME === 'true',
    disableThrottle: process.env.THROTTLE_DISABLED === 'true',
    conditionExtra: process.env.CONDITION_EXTRA === 'laravel-indexed',
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = args[i + 1];
    if (arg === '--yes') options.yes = true;
    else if (arg === '--resume') options.resume = true;
    else if (arg === '--disable-throttle') options.disableThrottle = true;
    else if (arg === '--condition' && next) { options.condition = next; i += 1; }
    else if (arg === '--matrix-id' && next) { options.matrixId = next; i += 1; }
    else if (arg === '--condition-extra' && next === 'laravel-indexed') { options.conditionExtra = true; i += 1; }
    else if (['--target', '--vus', '--repeat', '--cooldown', '--endpoint'].includes(arg)) {
      if (!next) throw new Error(`Nilai ${arg} tidak diberikan.`);
      if (arg === '--target') options.target = next;
      if (arg === '--vus') options.vus = next.split(',').map(Number);
      if (arg === '--repeat') options.repeat = Number(next);
      if (arg === '--cooldown') options.cooldown = Number(next);
      if (arg === '--endpoint') options.endpoints = next.split(',');
      i += 1;
    } else if (arg === '--help') options.help = true;
    else throw new Error(`Argumen tidak dikenal: ${arg}`);
  }
  if (!['all', 'laravel', 'nestjs'].includes(options.target)) throw new Error('--target harus all, laravel, atau nestjs.');
  if (options.condition && !['laravel-baseline', 'nestjs-indexed', 'laravel-indexed'].includes(options.condition)) throw new Error('--condition tidak dikenal.');
  if (!options.vus.length || options.vus.some((value) => !Number.isInteger(value) || value < 1 || value > 100)) throw new Error('--vus menerima bilangan bulat 1-100; matriks penelitian tetap memakai 25,50,100.');
  if (!Number.isInteger(options.repeat) || options.repeat < 1) throw new Error('--repeat harus bilangan bulat positif.');
  if (!Number.isFinite(options.cooldown) || options.cooldown < 0) throw new Error('--cooldown harus >= 0.');
  if (!options.endpoints.length || options.endpoints.some((endpoint) => !ENDPOINTS.includes(endpoint))) throw new Error(`--endpoint menerima: ${ENDPOINTS.join(',')}.`);
  if (options.matrixId && (!/^[A-Za-z0-9._-]{1,80}$/.test(options.matrixId) || options.matrixId === '.' || options.matrixId === '..')) throw new Error('--matrix-id hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung (maks. 80 karakter).');
  return options;
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: options.cwd, env: options.env || process.env, encoding: 'utf8', stdio: options.stdio || 'pipe', shell: options.shell || false });
  if (options.echo !== false) {
    emitCaptured(process.stdout, result.stdout);
    emitCaptured(process.stderr, result.stderr);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} gagal (exit ${result.status}).`);
  return result.stdout || '';
}

function k6Binary() {
  const local = path.join(K6_DIR, 'bin/k6-v2.4.0-windows-amd64/k6.exe');
  if (process.env.K6_BIN) return process.env.K6_BIN;
  if (process.platform === 'win32' && fs.existsSync(local)) return local;
  return process.platform === 'win32' ? 'k6.exe' : 'k6';
}

function stopPort(port) {
  if (process.platform === 'win32') {
    const script = `$c=Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue; if($c){$c.OwningProcess | Sort-Object -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }}`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore' });
  } else {
    const script = `if command -v fuser >/dev/null 2>&1; then fuser -k ${port}/tcp >/dev/null 2>&1 || true; elif command -v lsof >/dev/null 2>&1; then lsof -ti:${port} | xargs -r kill -9; fi`;
    spawnSync('sh', ['-lc', script], { stdio: 'ignore' });
  }
}

function startBackend(target, disableThrottle) {
  if (target === 'laravel' && process.env.LARAVEL_EXTERNAL === 'true') return null;
  const nest = target === 'nestjs';
  const cwd = nest ? NEST_DIR : LARAVEL_DIR;
  const port = nest ? 3000 : 8000;
  stopPort(nest ? 8000 : 3000);
  stopPort(port);
  const env = { ...process.env, PORT: String(port), WA_GATEWAY_ENABLED: 'false' };
  env.THROTTLE_ENABLED = disableThrottle ? 'false' : 'true';
  if (nest && fs.existsSync(path.join(cwd, 'dist/main.js'))) {
    return attachBackendLogs(spawn('node', ['dist/main.js'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }), target);
  }
  if (process.platform === 'win32') {
    const args = nest ? ['run', 'start'] : ['-S', `127.0.0.1:${port}`, '-t', 'public', 'public/index.php'];
    return attachBackendLogs(spawn(nest ? 'npm.cmd' : 'php.exe', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: nest }), target);
  }
  const args = nest ? ['run', 'start'] : ['-S', `127.0.0.1:${port}`, '-t', 'public', 'public/index.php'];
  return attachBackendLogs(spawn(nest ? 'npm' : 'php', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }), target);
}

function attachBackendLogs(child, target) {
  child.stdout?.on('data', (chunk) => appendLog(`[backend:${target}:stdout] ${chunk.toString()}`));
  child.stderr?.on('data', (chunk) => appendLog(`[backend:${target}:stderr] ${chunk.toString()}`));
  return child;
}

async function waitReady(target, child, timeoutMs = 60000) {
  const port = target === 'nestjs' ? 3000 : 8000;
  const url = process.env[`BASE_URL_${target.toUpperCase()}`] || `http://127.0.0.1:${port}/api`;
  const deadline = Date.now() + timeoutMs;
  let startError = null;
  child?.once('error', (error) => { startError = error.message; });
  while (Date.now() < deadline) {
    if (startError) return { ok: false, url, reason: `gagal memulai backend: ${startError}` };
    if (child && child.exitCode !== null) return { ok: false, url, reason: `backend berhenti dengan exit ${child.exitCode}` };
    try {
      const response = await fetch(`${url}/kegiatan/public`);
      if (response.status === 200) return { ok: true, url };
    } catch {}
    await sleep(750);
  }
  return { ok: false, url, reason: `readiness timeout setelah ${timeoutMs / 1000} detik` };
}

function waitForChildClose(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off('close', onClose);
      resolve(false);
    }, timeoutMs);
    const onClose = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('close', onClose);
  });
}

async function terminateBackend(child, target) {
  if (target === 'laravel' && process.env.LARAVEL_EXTERNAL === 'true') return;
  if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  stopPort(target === 'nestjs' ? 3000 : 8000);
  if (child && child.exitCode === null && child.signalCode === null) {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
    await waitForChildClose(child, 2000);
  }
}

function runTs(script, args = [], extraEnv = {}) {
  const env = { ...process.env, ...extraEnv, NODE_PATH: path.join(NEST_DIR, 'node_modules'), TS_NODE_PROJECT: path.join(NEST_DIR, 'tsconfig.json'), TS_NODE_TRANSPILE_ONLY: 'true' };
  const preload = path.join(NEST_DIR, 'node_modules/ts-node/register/transpile-only');
  run('node', ['-r', preload, path.join(K6_DIR, 'seed', script), ...args], { cwd: NEST_DIR, env });
}

function resultPath(target, condition, endpoint, vus, repeat, matrixId) {
  const conditionPrefix = condition === `${target}-${target === 'laravel' ? 'baseline' : 'indexed'}` ? '' : `${condition}-`;
  const matrixPrefix = `${matrixId}-`;
  return path.join(RESULTS_DIR, `${matrixPrefix}${conditionPrefix}${target}-${endpoint}-vu${vus}-run${repeat}.json`);
}

function writeInvalidRun(output, meta, reason) {
  fs.writeFileSync(output, JSON.stringify({ ...meta, valid: false, invalid_reason: reason, total_requests: 0, failed_rate_pct: 100 }, null, 2));
}

async function confirm(message) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(`${message}\nLanjutkan? Ketik 'ya' untuk mulai: `, resolve));
  rl.close();
  return String(answer).trim().toLowerCase() === 'ya';
}

function targetsFor(options) {
  if (options.target === 'laravel') return [{ target: 'laravel', condition: options.condition || 'laravel-baseline' }];
  if (options.target === 'nestjs') return [{ target: 'nestjs', condition: options.condition || 'nestjs-indexed' }];
  const targets = [
    { target: 'laravel', condition: options.condition || 'laravel-baseline' },
    { target: 'nestjs', condition: options.condition || 'nestjs-indexed' },
  ];
  if (options.conditionExtra) targets.push({ target: 'laravel', condition: 'laravel-indexed' });
  return targets;
}

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) return [];
    return [[match[1], match[2].replace(/^['"]|['"]$/g, '')]];
  }));
}

function normalizeDbHost(host) { return host === 'localhost' ? '127.0.0.1' : host; }

function assertSharedDatabase() {
  const nestEnv = readEnvFile(path.join(NEST_DIR, '.env'));
  const laravelEnv = readEnvFile(path.join(LARAVEL_DIR, '.env'));
  const databaseUrl = process.env.DATABASE_URL || nestEnv.DATABASE_URL;
  if (!databaseUrl || !laravelEnv.DB_DATABASE) throw new Error('Tidak dapat memastikan database yang sama; periksa DATABASE_URL NestJS dan DB_DATABASE Laravel.');
  const nestDb = new URL(databaseUrl);
  const nestIdentity = [normalizeDbHost(nestDb.hostname), nestDb.port || '3306', decodeURIComponent(nestDb.pathname.replace(/^\//, ''))].join('|');
  const laravelIdentity = [normalizeDbHost(laravelEnv.DB_HOST || '127.0.0.1'), laravelEnv.DB_PORT || '3306', laravelEnv.DB_DATABASE].join('|');
  if (nestIdentity !== laravelIdentity) throw new Error('Database Laravel dan NestJS berbeda. Samakan host/port/database sebelum menjalankan matriks.');
}

function readValidResult(output, matrixId) {
  if (!fs.existsSync(output)) return false;
  try {
    const result = JSON.parse(fs.readFileSync(output, 'utf8'));
    return result.valid === true && result.matrix_id === matrixId && result.k6_exit_code === 0;
  } catch {
    return false;
  }
}

function baseRunMeta(meta, options, attempt) {
  const { target, condition, endpoint, vus, repeat } = meta;
  return {
    backend: target,
    system: target,
    condition,
    endpoint,
    vus,
    run: repeat,
    run_id: meta.run_id,
    matrix_id: meta.matrix_id,
    attempt,
    started_at: new Date().toISOString(),
    cache_state: endpoint === 'statistik' ? (target === 'nestjs' ? 'warm-after-30s-phase' : 'no-application-cache') : 'not-applicable',
    throttler_state: options.disableThrottle ? 'disabled-by-runner-option' : (target === 'nestjs' ? 'enabled' : 'enabled-60-per-minute'),
    valid: false,
  };
}

async function executeAttempt(meta, options, k6, version, output, attempt) {
  const { target, condition, endpoint, vus, repeat } = meta;
  const port = target === 'nestjs' ? 3000 : 8000;
  const baseUrl = process.env[`BASE_URL_${target.toUpperCase()}`] || `http://127.0.0.1:${port}/api`;
  const runMeta = baseRunMeta(meta, options, attempt);
  let child = null;
  try {
    // Reset dilakukan per backend agar peserta scan dan hasil registrasi tidak terbawa ke pasangan berikutnya.
    runTs('reset-k6.ts');
    runTs('validate-k6-dataset.ts');
    runTs('apply-indexes-k6.ts', [condition]);
    runTs('capture-environment-k6.ts', [condition], { K6_VERSION: version, K6_RESULTS_DIR: RESULTS_DIR });
    child = startBackend(target, options.disableThrottle);
    const readiness = await waitReady(target, child);
    if (!readiness.ok) {
      await terminateBackend(child, target);
      writeInvalidRun(output, runMeta, readiness.reason);
      console.error(`[INVALID] ${target}/${endpoint}: ${readiness.reason}`);
      return { valid: false, reason: readiness.reason };
    }

    const env = {
      ...process.env,
      TARGET_SYSTEM: target,
      BASE_URL: baseUrl,
      VUS: String(vus),
      DURATION: process.env.DURATION || '60s',
      WARMUP_DURATION: process.env.WARMUP_DURATION || '30s',
      WARMUP_GRACEFUL_STOP: process.env.WARMUP_GRACEFUL_STOP || '30s',
      RUN_ID: String(meta.run_id),
      REPEAT: String(repeat),
      MATRIX_ID: meta.matrix_id,
      RUN_STARTED_AT: runMeta.started_at,
      RUN_RESULT_FILE: output,
      RUN_UNIQUE: String(Date.now()),
      CONDITION: condition,
      CACHE_STATE: runMeta.cache_state,
      THROTTLER_STATE: runMeta.throttler_state,
      K6_VERSION: version,
      K6_RESULTS_DIR: RESULTS_DIR,
      SCAN_TOKEN_TARGET: '96000',
      THROTTLE_ENABLED: options.disableThrottle ? 'false' : 'true',
    };
    runMeta.started_at = env.RUN_STARTED_AT = new Date().toISOString();
    const k6Args = ['run', '--summary-trend-stats=avg,med,p(95),p(99),max', path.join(K6_DIR, 'scripts', SCRIPT_FILES[endpoint])];
    const result = spawnSync(k6, k6Args, { cwd: K6_DIR, env, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
    emitCaptured(process.stdout, result.stdout);
    emitCaptured(process.stderr, result.stderr);
    if (!fs.existsSync(output)) {
      writeInvalidRun(output, runMeta, `k6 tidak menghasilkan summary (exit ${result.status ?? 'unknown'})`);
    } else {
      const summary = JSON.parse(fs.readFileSync(output, 'utf8'));
      summary.k6_exit_code = result.status;
      if (result.error) {
        summary.valid = false;
        summary.invalid_reason = result.error.message;
      } else if (result.status !== 0) {
        summary.valid = false;
        summary.invalid_reason = result.status === 99 ? 'k6 threshold failed' : `k6 exit code ${result.status}`;
      }
      fs.writeFileSync(output, JSON.stringify(summary, null, 2));
    }
    const saved = JSON.parse(fs.readFileSync(output, 'utf8'));
    return { valid: saved.valid === true, reason: saved.invalid_reason || null };
  } catch (error) {
    writeInvalidRun(output, runMeta, error.message);
    console.error(`[INVALID] ${target}/${endpoint}: ${error.message}`);
    return { valid: false, reason: error.message };
  } finally {
    if (child) await terminateBackend(child, target);
  }
}

async function executeOne(meta, options, k6, version, output) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    console.log(`Percobaan ${attempt}/2 untuk ${meta.target}/${meta.endpoint}, ${meta.vus} VU, run ${meta.repeat}.`);
    const result = await executeAttempt(meta, options, k6, version, output, attempt);
    if (result.valid) return { valid: true, attempts: attempt };
    if (attempt === 1) console.warn(`Run tidak valid; mengulang sekali. Penyebab: ${result.reason || 'tidak diketahui'}`);
  }
  return { valid: false, attempts: 2 };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('node run-matrix.js [--target all|laravel|nestjs] [--vus 25,50,100] [--repeat 5] [--endpoint login,kegiatan,registrasi,scan,statistik] [--cooldown 30] [--matrix-id ID] [--resume] [--condition laravel-baseline|nestjs-indexed|laravel-indexed] [--condition-extra laravel-indexed] [--disable-throttle] [--yes]');
    return;
  }
  enableConsoleSessionLogging();
  const matrixId = options.matrixId || new Date().toISOString().replace(/[:.]/g, '-');
  process.env.MATRIX_ID = matrixId;
  const targets = targetsFor(options);
  const plan = [];
  let runNumber = 0;
  for (const endpoint of options.endpoints) {
    for (const vus of options.vus) {
      for (let repeat = 1; repeat <= options.repeat; repeat += 1) {
        const orderedTargets = repeat % 2 === 1 ? targets : [...targets].reverse();
        for (const entry of orderedTargets) {
          runNumber += 1;
          const meta = { ...entry, endpoint, vus, repeat, run_id: runNumber, matrix_id: matrixId };
          plan.push({ meta, output: resultPath(entry.target, entry.condition, endpoint, vus, repeat, matrixId) });
        }
      }
    }
  }
  const completed = options.resume ? plan.filter((item) => readValidResult(item.output, matrixId)) : [];
  const pending = plan.filter((item) => !completed.includes(item));
  const runCount = plan.length;
  const pendingCount = pending.length;
  const phaseSeconds = (
    Number.parseFloat(process.env.WARMUP_DURATION || '30s')
    + Number.parseFloat(process.env.WARMUP_GRACEFUL_STOP || '30s')
    + Number.parseFloat(process.env.DURATION || '60s')
  );
  const resetStartEstimate = 30;
  const totalSeconds = pendingCount * (phaseSeconds + options.cooldown + resetStartEstimate);
  const totalMinutes = Math.round(totalSeconds / 60);
  console.log(`Matriks: ${matrixId}${options.resume ? ' (resume aktif)' : ''}.`);
  console.log(`Rencana: ${runCount} kombinasi; ${pendingCount} akan dijalankan, ${completed.length} run valid dilewati; ${options.endpoints.join(', ')}; VU ${options.vus.join(', ')}; ${options.repeat} pengulangan.`);
  console.log(`Perkiraan total sekitar ${Math.floor(totalMinutes / 60)} jam ${totalMinutes % 60} menit (termasuk warm-up, measure, cooldown ${options.cooldown}s, dan asumsi reset/start backend 30s/run).`);
  if (options.target === 'all') assertSharedDatabase();
  if (options.target === 'all' && !options.yes && !(await confirm('Matriks ini menjalankan backend lokal dan mereset data peserta uji.'))) {
    console.log('Dibatalkan sebelum backend/data disentuh.');
    return;
  }
  if (options.target !== 'all' && !options.yes && !(await confirm('Pengujian akan mereset data peserta uji dan menjalankan backend lokal.'))) {
    console.log('Dibatalkan sebelum backend/data disentuh.');
    return;
  }
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const scanDataPath = path.join(K6_DIR, 'data/scannables.json');
  if (pendingCount > 0 && pending.some((item) => item.meta.endpoint === 'scan') && fs.existsSync(scanDataPath)) {
    const scanData = JSON.parse(fs.readFileSync(scanDataPath, 'utf8'));
    if (scanData.length < 96000) throw new Error('data/scannables.json belum berisi 96.000 token; jalankan seed-k6.ts pada database khusus pengujian sebelum runner.');
  } else if (pendingCount > 0 && pending.some((item) => item.meta.endpoint === 'scan')) {
    throw new Error('data/scannables.json belum dibuat; jalankan seed-k6.ts pada database khusus pengujian sebelum runner.');
  }
  const k6 = k6Binary();
  const version = run(k6, ['version'], { echo: false }).trim().split('\n')[0];
  let overallInvalidThresholdExceeded = false;
  for (const endpoint of options.endpoints) {
    const sessionStamp = new Date().toISOString().replace(/[:.]/g, '-');
    activeLogPath = path.join(RESULTS_DIR, 'logs', `session-${endpoint}-${sessionStamp}.log`);
    fs.mkdirSync(path.dirname(activeLogPath), { recursive: true });
    fs.writeFileSync(activeLogPath, `MATRIX_ID=${matrixId}\nENDPOINT=${endpoint}\nSTARTED_AT=${new Date().toISOString()}\n\n`);
    const sessionStart = Date.now();
    const session = {
      valid: completed.filter((item) => item.meta.endpoint === endpoint).length,
      invalid: 0,
      skipped: completed.filter((item) => item.meta.endpoint === endpoint).length,
      total: plan.filter((item) => item.meta.endpoint === endpoint).length,
    };
    const endpointPlan = plan.filter((item) => item.meta.endpoint === endpoint);
    let endpointRun = 0;
    for (const item of endpointPlan) {
      endpointRun += 1;
      if (completed.includes(item)) {
        console.log(`\n[${endpointRun}/${endpointPlan.length}] Lewati run valid ${item.meta.target}/${item.meta.condition} ${endpoint}, ${item.meta.vus} VU, run ${item.meta.repeat}.`);
        continue;
      }
      const { meta, output } = item;
      console.log(`\n[${endpointRun}/${endpointPlan.length}] ${meta.target}/${meta.condition} ${endpoint}, ${meta.vus} VU, run ${meta.repeat}`);
      const result = await executeOne(meta, options, k6, version, output);
      if (result.valid) session.valid += 1;
      else session.invalid += 1;
      const pendingBefore = pending.filter((entry) => entry.meta.endpoint === endpoint && endpointPlan.indexOf(entry) > endpointPlan.indexOf(item)).length;
      if (options.cooldown > 0 && pendingBefore > 0) await sleep(options.cooldown * 1000);
    }
    const sessionSeconds = Number(((Date.now() - sessionStart) / 1000).toFixed(1));
    const invalidPercent = session.total ? session.invalid / session.total * 100 : 0;
    console.log(`\nRingkasan sesi ${endpoint}: valid=${session.valid}, tidak_valid=${session.invalid}, dilewati_resume=${session.skipped}, total=${session.total}, waktu=${sessionSeconds}s, invalid=${invalidPercent.toFixed(1)}%.`);
    appendLog(`\nFINISHED_AT=${new Date().toISOString()}\nSUMMARY valid=${session.valid} invalid=${session.invalid} skipped=${session.skipped} total=${session.total} elapsed_seconds=${sessionSeconds} invalid_percent=${invalidPercent.toFixed(1)}\n`);
    if (invalidPercent > 10) overallInvalidThresholdExceeded = true;
    activeLogPath = null;
  }
  console.log(`\nSelesai. Ringkasan hasil: ${RESULTS_DIR}`);
  if (overallInvalidThresholdExceeded) {
    console.error('Ada sesi dengan run tidak valid lebih dari 10%; runner mengembalikan exit code 2 agar run-sessions berhenti.');
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
