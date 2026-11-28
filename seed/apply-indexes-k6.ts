import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const indexes = [
  ['users', 'idx_users_deleted', '`deleted_at`'],
  ['activities', 'idx_activities_deleted_date', '`deleted_at`, `date`'],
  ['activities', 'idx_activities_code_deleted', '`code_url`, `deleted_at`'],
  ['organizations', 'idx_organizations_internal_deleted', '`internal`, `deleted_at`'],
  ['participants', 'idx_participants_activity_deleted', '`activity_id`, `deleted_at`'],
  ['participants', 'idx_participants_activity_scanned', '`activity_id`, `scanned_at`'],
  ['participants', 'idx_participants_org_deleted', '`organization_id`, `deleted_at`'],
  ['participants', 'idx_participants_qr_deleted', '`qr_code`, `deleted_at`'],
  ['participants', 'idx_participants_deleted', '`deleted_at`'],
  ['participants', 'idx_participants_export_cursor', '`activity_id`, `deleted_at`, `updated_at`'],
  ['participants', 'idx_participants_deleted_jabatan', '`deleted_at`, `jabatan`'],
  ['participants', 'idx_participants_deleted_scanned', '`deleted_at`, `scanned_at`'],
  ['organization_limits', 'idx_organization_limits_activity_deleted', '`activity_id`, `deleted_at`'],
  ['links', 'idx_links_deleted', '`deleted_at`'],
] as const;

async function main() {
  const condition = process.argv[2];
  if (!['laravel-baseline', 'nestjs-indexed', 'laravel-indexed'].includes(condition)) {
    throw new Error(`Unsupported condition: ${condition}`);
  }
  const shouldHaveIndexes = condition !== 'laravel-baseline';
  for (const [table, name, columns] of indexes) {
    const existing = await prisma.$queryRawUnsafe<Array<{ Key_name: string }>>(
      `SHOW INDEX FROM \`${table}\` WHERE Key_name = '${name}'`,
    );
    if (shouldHaveIndexes && existing.length === 0) {
      await prisma.$executeRawUnsafe(`ALTER TABLE \`${table}\` ADD INDEX \`${name}\` (${columns})`);
    } else if (!shouldHaveIndexes && existing.length > 0) {
      await prisma.$executeRawUnsafe(`ALTER TABLE \`${table}\` DROP INDEX \`${name}\``);
    }
  }
  let activeCount = 0;
  for (const [table, name] of indexes) {
    const existing = await prisma.$queryRawUnsafe<Array<{ Key_name: string }>>(
      `SHOW INDEX FROM \`${table}\` WHERE Key_name = '${name}'`,
    );
    activeCount += existing.length > 0 ? 1 : 0;
  }
  const expectedCount = shouldHaveIndexes ? indexes.length : 0;
  if (activeCount !== expectedCount) throw new Error(`Index kondisi ${condition}: terdeteksi ${activeCount}, diharapkan ${expectedCount}.`);
  console.log(`Kondisi index siap: ${condition} (${activeCount}/${indexes.length} index uji aktif)`);
}

main().catch((error) => {
  console.error('Gagal mengatur kondisi index k6:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
