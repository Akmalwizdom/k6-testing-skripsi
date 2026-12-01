const fs = require('fs');
const path = require('path');

const RESULTS_DIR = path.resolve(process.env.K6_RESULTS_DIR || path.join(__dirname, '../results'));
const ENDPOINTS = ['login', 'kegiatan', 'registrasi', 'scan', 'statistik'];
const LABELS = { login: 'Login', kegiatan: 'Daftar kegiatan', registrasi: 'Registrasi peserta', scan: 'Scan QR', statistik: 'Statistik' };
const METRICS = [
  ['duration_avg_ms', 'Avg (ms)'],
  ['duration_p95_ms', 'p95 (ms)'],
  ['throughput_rps', 'Req/s'],
  ['failed_rate_pct', 'Error (%)'],
];

function readResults() {
  if (!fs.existsSync(RESULTS_DIR)) return [];
  return fs.readdirSync(RESULTS_DIR)
    .filter((file) => file.endsWith('.json') && file !== 'environment.json')
    .flatMap((file) => {
      try {
        const json = fs.readFileSync(path.join(RESULTS_DIR, file), 'utf8').replace(/^\uFEFF/, '');
        const value = JSON.parse(json);
        if (!value.endpoint) return [];
        return [{ ...value, _source_file: file, _source_mtime: fs.statSync(path.join(RESULTS_DIR, file)).mtimeMs }];
      } catch { return []; }
    });
}

function median(numbers) {
  const sorted = numbers.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function format(value, decimals = 2) {
  return value === null || value === undefined ? '—' : value.toLocaleString('id-ID', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function range(entries, key) {
  const values = entries.map((entry) => Number(entry[key])).filter(Number.isFinite);
  if (!values.length) return '—';
  return `${format(Math.min(...values))}–${format(Math.max(...values))}`;
}

function grouped(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = [entry.condition, entry.system || entry.backend, entry.endpoint, entry.vus].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

function resultTime(entry) {
  const parsed = Date.parse(entry.finished_at || entry.started_at || '');
  return Number.isFinite(parsed) ? parsed : entry._source_mtime || 0;
}

function combinationKey(entry) {
  return [
    entry.condition || '',
    entry.system || entry.backend || '',
    entry.endpoint || '',
    entry.vus ?? '',
    entry.run ?? entry.repeat ?? entry.run_id ?? '',
  ].join('|');
}

function isValid(entry) {
  return entry.valid === true && (entry.k6_exit_code === undefined || entry.k6_exit_code === 0);
}

function useLatestMatrix(entries) {
  const latestValid = new Map();
  const latestInvalid = new Map();
  for (const entry of entries) {
    const key = combinationKey(entry);
    const target = isValid(entry) ? latestValid : latestInvalid;
    const previous = target.get(key);
    if (!previous || resultTime(entry) > resultTime(previous)) target.set(key, entry);
  }
  const invalid = [...latestInvalid.entries()]
    .filter(([key]) => !latestValid.has(key))
    .map(([, entry]) => entry);
  return { valid: [...latestValid.values()], invalid };
}

function medianRows(groups, condition, system, endpoint, vus) {
  const entries = groups.get([condition, system, endpoint, vus].join('|')) || [];
  return {
    entries,
    values: Object.fromEntries(METRICS.map(([key]) => [key, median(entries.map((entry) => Number(entry[key])))])),
  };
}

function main() {
  const selected = useLatestMatrix(readResults());
  const entries = [...selected.valid, ...selected.invalid];
  if (!entries.length) {
    console.log(`Belum ada berkas hasil JSON pada ${RESULTS_DIR}`);
    return;
  }
  const validEntries = selected.valid;
  const groups = grouped(validEntries);
  const levels = [...new Set(entries.map((entry) => Number(entry.vus)).filter(Number.isFinite))].sort((a, b) => a - b);

  console.log('\n### Median antar-run dan rentang min–maks');
  console.log('| Endpoint | VU | Backend/kondisi | Run valid | Avg (ms) median [rentang] | p95 (ms) median [rentang] | Req/s median [rentang] | Error (%) median [rentang] |');
  console.log('|---|---:|---|---:|---:|---:|---:|---:|');
  for (const endpoint of ENDPOINTS) {
    for (const vus of levels) {
      for (const [system, condition] of [['laravel', 'laravel-baseline'], ['nestjs', 'nestjs-indexed'], ['laravel', 'laravel-indexed']]) {
        const { entries: runs, values } = medianRows(groups, condition, system, endpoint, vus);
        if (!runs.length) continue;
        const cells = METRICS.map(([key]) => `${format(values[key])} [${range(runs, key)}]`);
        console.log(`| ${LABELS[endpoint]} | ${vus} | ${system} / ${condition} | ${runs.length} | ${cells.join(' | ')} |`);
      }
    }
  }

  console.log('\n### Selisih NestJS terhadap Laravel baseline (%)');
  console.log('| Endpoint | VU | Metrik | Selisih |');
  console.log('|---|---:|---|---:|');
  for (const endpoint of ENDPOINTS) {
    for (const vus of levels) {
      const laravel = medianRows(groups, 'laravel-baseline', 'laravel', endpoint, vus).values;
      const nest = medianRows(groups, 'nestjs-indexed', 'nestjs', endpoint, vus).values;
      for (const [key, label] of METRICS) {
        const delta = laravel[key] && nest[key] !== null ? ((nest[key] - laravel[key]) / Math.abs(laravel[key])) * 100 : null;
        console.log(`| ${LABELS[endpoint]} | ${vus} | ${label} | ${delta === null ? '—' : `${delta > 0 ? '+' : ''}${format(delta)}%`} |`);
      }
    }
  }

  const curve = ['backend,condition,endpoint,vus,p95_ms,req_s'];
  for (const [key, runs] of groups) {
    const [condition, system, endpoint, vus] = key.split('|');
    curve.push([system, condition, endpoint, vus, median(runs.map((entry) => Number(entry.duration_p95_ms))), median(runs.map((entry) => Number(entry.throughput_rps)))].join(','));
  }
  fs.writeFileSync(path.join(RESULTS_DIR, 'curve-data.csv'), `${curve.join('\n')}\n`);
  console.log(`\nKurva tersimpan: ${path.join(RESULTS_DIR, 'curve-data.csv')}`);

  const invalid = selected.invalid;
  const lawWarnings = [];
  for (const entry of validEntries) {
    const effectiveVus = Number(entry.throughput_rps) * Number(entry.duration_avg_ms) / 1000;
    const deviation = Number(entry.vus) ? Math.abs(effectiveVus - Number(entry.vus)) / Number(entry.vus) * 100 : 0;
    if (deviation > 20) lawWarnings.push({ entry, effectiveVus, deviation });
  }
  console.log('\n### Run tidak valid');
  if (!invalid.length) console.log('Tidak ada run yang ditandai tidak valid.');
  for (const entry of invalid) console.log(`- ${entry.system || entry.backend}/${entry.endpoint} ${entry.vus} VU run ${entry.run}: ${entry.invalid_reason || 'threshold gagal'}`);
  console.log('\n### Pemeriksaan hukum Little (>20% dari VU konfigurasi)');
  if (!lawWarnings.length) console.log('Tidak ada penyimpangan yang melewati 20%.');
  for (const { entry, effectiveVus, deviation } of lawWarnings) console.log(`- ${entry.system}/${entry.endpoint} ${entry.vus} VU run ${entry.run}: efektif ${format(effectiveVus)} VU (selisih ${format(deviation)}%).`);
  for (const [key, runs] of groups) {
    if (runs.length !== 5) console.log(`Catatan jumlah run: ${key} memiliki ${runs.length} run valid; rancangan mengharapkan 5.`);
  }
}

main();
