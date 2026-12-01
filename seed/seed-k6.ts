import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/bcrypt';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

const TARGET_ACTIVITIES = 290;
// 2x pool at 100 VU and ~530 req/s: 31,800 warm-up + 63,600 measure.
const ESTIMATED_MAX_RPS = 530;
const TOKEN_MARGIN_MULTIPLIER = 2;
const WARMUP_SECONDS = 30;
const MEASURE_SECONDS = 60;
const WARMUP_SCANNABLES = Math.ceil(ESTIMATED_MAX_RPS * WARMUP_SECONDS * TOKEN_MARGIN_MULTIPLIER / 1000) * 1000;
const MEASURE_SCANNABLES = Math.ceil(ESTIMATED_MAX_RPS * MEASURE_SECONDS * TOKEN_MARGIN_MULTIPLIER / 1000) * 1000;
const TARGET_SCANNABLES = WARMUP_SCANNABLES + MEASURE_SCANNABLES;
const TARGET_PARTICIPANTS = TARGET_SCANNABLES + 20000;
const TARGET_SCANNED = 20000;
const TARGET_USERS = 200;
const BATCH_SIZE = 1000;

async function main() {
  console.log('--- Mulai Seeding Dataset k6 ---');
  console.log(`Pool scan (100 VU, estimasi ${ESTIMATED_MAX_RPS} req/s, margin ${TOKEN_MARGIN_MULTIPLIER}x): warm-up ${WARMUP_SCANNABLES.toLocaleString('id-ID')} + measure ${MEASURE_SCANNABLES.toLocaleString('id-ID')} = ${TARGET_SCANNABLES.toLocaleString('id-ID')} token.`);
  console.log(`Target: ${TARGET_ACTIVITIES} kegiatan, ${TARGET_PARTICIPANTS} peserta (${TARGET_SCANNED} presensi, ${TARGET_SCANNABLES} token scan), ${TARGET_USERS} akun beban + 1 akun setup`);

  // 1. Bersihkan data uji sebelumnya
  console.log('1. Membersihkan data lama...');
  await prisma.participant.deleteMany();
  await prisma.activity.deleteMany();
  await prisma.organizationLimit.deleteMany();
  await prisma.organization.deleteMany();
  await prisma.user.deleteMany({
    where: { username: { startsWith: 'testuser_' } },
  });

  // 2. Buat Organisasi
  console.log('2. Membuat Organisasi...');
  const orgsData = [
    { id: 1, name: 'Dinas Komunikasi dan Informatika Provinsi Jawa Tengah', shortName: 'Diskominfo', internal: 1 },
    { id: 2, name: 'Dinas Kesehatan Provinsi Jawa Tengah', shortName: 'Dinkes', internal: 1 },
    { id: 3, name: 'Badan Kepegawaian Daerah Provinsi Jawa Tengah', shortName: 'BKD', internal: 1 },
    { id: 4, name: 'Mitra Vendor Teknologi Informasi', shortName: 'Mitra IT', internal: 0 },
    { id: 5, name: 'Universitas Dian Nuswantoro', shortName: 'UDINUS', internal: 0 },
  ];
  for (const org of orgsData) {
    await prisma.organization.upsert({
      where: { id: org.id },
      update: {},
      create: org,
    });
  }

  // 3. Satu akun per VU per fase agar warm-up dan measure tidak berbagi akun.
  console.log(`3. Membuat ${TARGET_USERS} akun user...`);
  const passwordHash = await hash('password123', 10);
  const usersJsonData: Array<{ email: string; password: string }> = [];
  const usersData = [];

  for (let i = 1; i <= TARGET_USERS; i++) {
    const email = `testuser_${i}@komdigi.com`;
    usersJsonData.push({ email, password: 'password123' });
    usersData.push({
      name: `Test User ${i}`,
      username: `testuser_${i}`,
      email: email,
      password: passwordHash,
      phone: `08129999${String(i).padStart(4, '0')}`,
      roleId: 1,
      dinasId: 1,
      bidangId: 1,
    });
  }
  await prisma.user.createMany({ data: usersData, skipDuplicates: true });
  await prisma.user.upsert({
    where: { email: 'k6_setup@komdigi.com' },
    update: {},
    create: {
      name: 'k6 setup account',
      username: 'k6_setup',
      email: 'k6_setup@komdigi.com',
      password: passwordHash,
      phone: '0812999900000',
      roleId: 1,
      dinasId: 1,
      bidangId: 1,
    },
  });

  // Simpan users.json untuk SharedArray k6
  const dataDir = path.resolve(__dirname, '../data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify(usersJsonData, null, 2));

  // 4. Buat 290 Kegiatan
  console.log(`4. Membuat ${TARGET_ACTIVITIES} kegiatan...`);
  const activitiesJsonData: Array<{ id: number; codeUrl: string }> = [];
  const activitiesData = [];
  const now = new Date();

  for (let i = 1; i <= TARGET_ACTIVITIES; i++) {
    const codeUrl = `kegiatan-k6-${i}`;
    activitiesJsonData.push({ id: i, codeUrl });
    activitiesData.push({
      id: BigInt(i),
      dinasId: 1,
      bidangId: 1,
      name: `Kegiatan Simulasi Pengujian k6 #${i}`,
      date: new Date(now.getTime() - (i % 60) * 86400000), // bervariasi lampau & sekarang
      time: now,
      location: 'Gedung Grhadhika Bhakti Praja Provinsi Jawa Tengah',
      information: `Simulasi kegiatan ke-${i} untuk pengujian beban k6`,
      codeUrl: codeUrl,
      limitParticipant: false,
      createdBy: 1,
    });
  }
  await prisma.activity.createMany({ data: activitiesData, skipDuplicates: true });
  fs.writeFileSync(path.join(dataDir, 'activities.json'), JSON.stringify(activitiesJsonData, null, 2));

  // 5. Buat 116.000 peserta: 20.000 presensi dan 96.000 token scan sekali pakai.
  console.log(`5. Membuat ${TARGET_PARTICIPANTS} peserta secara batch...`);
  const scannablesJsonData: Array<{ activityId: number; participantId: number; qrCode: string }> = [];

  let batch = [];
  for (let i = 1; i <= TARGET_PARTICIPANTS; i++) {
    const actId = (i % TARGET_ACTIVITIES) + 1;
    const isAlreadyScanned = i <= TARGET_SCANNED;
    const qrCode = `ESN-${actId}-${i}`;

    if (!isAlreadyScanned) {
      scannablesJsonData.push({
        activityId: actId,
        participantId: i,
        qrCode: qrCode,
      });
    }

    batch.push({
      id: BigInt(i),
      activityId: actId,
      name: `Peserta Dataset #${i}`,
      jabatan: i % 2 === 0 ? 'Pranata Komputer' : 'Analis Kebijakan',
      instansi: orgsData[i % orgsData.length].name,
      organizationId: orgsData[i % orgsData.length].id,
      nohp: `0813${String(i).padStart(8, '0')}`,
      gender: i % 2 === 0 ? 'L' : 'P',
      qrCode: qrCode,
      scannedAt: isAlreadyScanned ? new Date(now.getTime() - 3600000) : null,
      scannedBy: isAlreadyScanned ? 1 : null,
      role: 'peserta',
    });

    if (batch.length >= BATCH_SIZE || i === TARGET_PARTICIPANTS) {
      await prisma.participant.createMany({ data: batch, skipDuplicates: true });
      process.stdout.write(`   Tersimpan ${i}/${TARGET_PARTICIPANTS} peserta\r`);
      batch = [];
    }
  }

  if (scannablesJsonData.length !== TARGET_SCANNABLES) {
    throw new Error(`Jumlah token scan ${scannablesJsonData.length}, seharusnya ${TARGET_SCANNABLES}.`);
  }
  fs.writeFileSync(path.join(dataDir, 'scannables.json'), JSON.stringify(scannablesJsonData, null, 2));
  console.log(`\nSeeding selesai! Total scannable siap uji: ${scannablesJsonData.length}`);
}

main()
  .catch((e) => {
    console.error('Gagal seed dataset:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
