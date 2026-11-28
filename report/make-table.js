const fs = require('fs');
const path = require('path');

const RESULTS_DIR = path.resolve(__dirname, '../results');
const ENDPOINTS = ['login', 'kegiatan', 'registrasi', 'scan', 'statistik'];
const ENDPOINT_LABELS = {
  login: 'Login',
  kegiatan: 'Daftar kegiatan',
  registrasi: 'Registrasi',
  scan: 'Pemindaian QR',
  statistik: 'Statistik',
};

function readResults() {
  if (!fs.existsSync(RESULTS_DIR)) return [];

  const files = fs.readdirSync(RESULTS_DIR).filter((f) => f.endsWith('.json'));
  const entries = [];

  for (const file of files) {
    try {
      const content = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, file), 'utf8'));
      entries.push(content);
    } catch (e) {
      // Abaikan file non-valid
    }
  }
  return entries;
}

function aggregateMetrics(entries, system, endpoint) {
  const matches = entries.filter((e) => e.system === system && e.endpoint === endpoint);
  if (matches.length === 0) return null;

  const count = matches.length;
  const sum = matches.reduce(
    (acc, cur) => {
      acc.total_requests += cur.total_requests || 0;
      acc.throughput_rps += cur.throughput_rps || 0;
      acc.duration_avg_ms += cur.duration_avg_ms || 0;
      acc.duration_p95_ms += cur.duration_p95_ms || 0;
      acc.failed_rate_pct += cur.failed_rate_pct || 0;
      return acc;
    },
    { total_requests: 0, throughput_rps: 0, duration_avg_ms: 0, duration_p95_ms: 0, failed_rate_pct: 0 }
  );

  return {
    runs: count,
    total_requests: Math.round(sum.total_requests / count),
    throughput_rps: Number((sum.throughput_rps / count).toFixed(1)),
    duration_avg_ms: Number((sum.duration_avg_ms / count).toFixed(1)),
    duration_p95_ms: Number((sum.duration_p95_ms / count).toFixed(1)),
    failed_rate_pct: Number((sum.failed_rate_pct / count).toFixed(1)),
  };
}

function formatNumber(num, decimals = 0) {
  if (num === null || num === undefined) return '-';
  return num.toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function main() {
  const entries = readResults();

  console.log('\n### Tabel 4.13 Hasil Pengujian Beban k6, 100 Virtual User, 60 Detik (Pengukuran Aktual)\n');
  console.log('| Endpoint | Backend | Total request | Req/s | Rata-rata (ms) | p95 (ms) | Gagal (%) | Selisih rata-rata (%) |');
  console.log('| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |');

  for (const ep of ENDPOINTS) {
    const lara = aggregateMetrics(entries, 'laravel', ep);
    const nest = aggregateMetrics(entries, 'nestjs', ep);

    let selisihRata = '-';
    if (lara && nest && lara.duration_avg_ms > 0) {
      const diff = ((nest.duration_avg_ms - lara.duration_avg_ms) / lara.duration_avg_ms) * 100;
      selisihRata = `${diff > 0 ? '+' : ''}${diff.toFixed(1).replace('.', ',')}%`;
    }

    const label = ENDPOINT_LABELS[ep];

    // Baris Laravel
    if (lara) {
      console.log(
        `| ${label} | Sebelum (Laravel) | ${formatNumber(lara.total_requests)} | ${formatNumber(lara.throughput_rps, 1)} | ${formatNumber(lara.duration_avg_ms)} | ${formatNumber(lara.duration_p95_ms)} | ${formatNumber(lara.failed_rate_pct, 1)}% | - |`
      );
    } else {
      console.log(`| ${label} | Sebelum (Laravel) | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | - |`);
    }

    // Baris NestJS
    if (nest) {
      console.log(
        `| | Sesudah (NestJS) | ${formatNumber(nest.total_requests)} | ${formatNumber(nest.throughput_rps, 1)} | ${formatNumber(nest.duration_avg_ms)} | ${formatNumber(nest.duration_p95_ms)} | ${formatNumber(nest.failed_rate_pct, 1)}% | ${selisihRata} |`
      );
    } else {
      console.log(`| | Sesudah (NestJS) | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | [[BELUM DIUKUR]] | ${selisihRata} |`);
    }
  }
  console.log('\n*Catatan: Rumus selisih rata-rata: `((Sesudah - Sebelum) / Sebelum) × 100%`.*\n');
}

main();
