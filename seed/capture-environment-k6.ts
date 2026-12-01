import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

const prisma = new PrismaClient();

function commandVersion(command: string, args: string[]) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')[0];
  } catch {
    return 'unavailable';
  }
}

async function main() {
  const condition = process.argv[2] || 'unspecified';
  const resultsDir = process.env.K6_RESULTS_DIR || path.resolve(__dirname, '../results');
  fs.mkdirSync(resultsDir, { recursive: true });
  const indexRows = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT TABLE_NAME, INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX, NON_UNIQUE
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
    ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX
  `;
  const counts: Record<string, number> = {};
  for (const table of ['users', 'activities', 'participants', 'organizations', 'organization_limits']) {
    const rows = await prisma.$queryRawUnsafe<Array<{ total: bigint }>>(`SELECT COUNT(*) AS total FROM \`${table}\``);
    counts[table] = Number(rows[0]?.total ?? 0);
  }
  const mysqlRows = await prisma.$queryRaw<Array<{ version: string }>>`SELECT VERSION() AS version`;
  const powerMode = process.platform === 'win32'
    ? commandVersion('powercfg', ['/getactivescheme'])
    : commandVersion('sh', ['-lc', 'cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || uname -a']);
  const environmentPath = path.join(resultsDir, 'environment.json');
  let environment: Record<string, any> = {};
  if (fs.existsSync(environmentPath)) {
    try { environment = JSON.parse(fs.readFileSync(environmentPath, 'utf8')); } catch { environment = {}; }
  }
  environment.captured_at = new Date().toISOString();
  environment.machine = {
    platform: `${os.platform()} ${os.release()}`,
    architecture: os.arch(),
    cpu_model: os.cpus()[0]?.model ?? 'unknown',
    cpu_count: os.cpus().length,
    memory_bytes: os.totalmem(),
    power_mode: powerMode,
  };
  environment.runtimes = {
    node: process.version,
    php: commandVersion('php', ['-v']),
    mysql: mysqlRows[0]?.version ?? 'unknown',
    k6: process.env.K6_VERSION || 'unknown',
  };
  environment.conditions = environment.conditions || {};
  environment.conditions[condition] = {
    captured_at: new Date().toISOString(),
    row_counts: counts,
    indexes: indexRows,
  };
  fs.writeFileSync(environmentPath, JSON.stringify(environment, (_key, value) => (
    typeof value === 'bigint' ? value.toString() : value
  ), 2));
  console.log(`Metadata lingkungan tersimpan: ${environmentPath} (${condition})`);
}

main().catch((error) => {
  console.error('Gagal mengambil metadata lingkungan:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
