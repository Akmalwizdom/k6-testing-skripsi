import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const EXPECTED_ACTIVITIES = 290;
const EXPECTED_LOAD_USERS = 200;
const FIRST_SCAN_ID = 20001n;
const LAST_SCAN_ID = 116000n;
const EXPECTED_SCANNABLES = 96000;

async function main() {
  const [activities, participants, unscanned, users, setupUser, organization] = await Promise.all([
    prisma.activity.count({ where: { deletedAt: null } }),
    prisma.participant.count({ where: { id: { gte: FIRST_SCAN_ID, lte: LAST_SCAN_ID } } }),
    prisma.participant.count({ where: { id: { gte: FIRST_SCAN_ID, lte: LAST_SCAN_ID }, scannedAt: null } }),
    prisma.user.count({ where: { email: { startsWith: 'testuser_' } } }),
    prisma.user.findUnique({ where: { email: 'k6_setup@komdigi.com' }, select: { id: true } }),
    prisma.organization.findFirst({ where: { id: 1, deletedAt: null }, select: { id: true } }),
  ]);
  const problems = [];
  if (activities !== EXPECTED_ACTIVITIES) problems.push(`kegiatan=${activities}, diharapkan ${EXPECTED_ACTIVITIES}`);
  if (participants !== EXPECTED_SCANNABLES) problems.push(`token peserta=${participants}, diharapkan ${EXPECTED_SCANNABLES}`);
  if (unscanned !== EXPECTED_SCANNABLES) problems.push(`token belum scan=${unscanned}, diharapkan ${EXPECTED_SCANNABLES}`);
  if (users !== EXPECTED_LOAD_USERS) problems.push(`akun beban=${users}, diharapkan ${EXPECTED_LOAD_USERS}`);
  if (!setupUser) problems.push('akun setup k6_setup@komdigi.com tidak ditemukan');
  if (!organization) problems.push('organisasi ID 1 tidak ditemukan');
  if (problems.length) throw new Error(`Dataset k6 belum siap: ${problems.join('; ')}`);
  console.log('Dataset k6 tervalidasi: 290 kegiatan, 96.000 token scan belum terpakai, 200 akun beban, akun setup dan organisasi tersedia.');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
