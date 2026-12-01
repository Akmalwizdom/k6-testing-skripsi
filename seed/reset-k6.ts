import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TARGET_PARTICIPANTS = 116000n;
const FIRST_SCANNABLE_ID = 20001n;

async function main() {
  console.log('--- Reset Dataset ke Kondisi Awal k6 ---');

  // 1. Hapus seluruh registrasi k6 setelah baris seed, termasuk fase warm-up.
  const deletedRegistrations = await prisma.participant.deleteMany({
    where: {
      OR: [
        { name: { startsWith: 'K6-' } },
        { name: { startsWith: 'Peserta VU' } },
        { nohp: { startsWith: '0812' } },
      ],
      id: { gt: TARGET_PARTICIPANTS },
    },
  });
  console.log(`1. Menghapus ${deletedRegistrations.count} data peserta sementara hasil registrasi.`);

  // 2. Reset semua token scan (20.001-116.000), termasuk pool warm-up dan measure.
  const resetScans = await prisma.participant.updateMany({
    where: {
      id: { gte: FIRST_SCANNABLE_ID, lte: TARGET_PARTICIPANTS },
    },
    data: {
      scannedAt: null,
      scannedBy: null,
    },
  });
  console.log(`2. Mereset ${resetScans.count} status presensi peserta uji scan ke belum hadir.`);

  console.log('Reset kondisi awal berhasil!');
}

main()
  .catch((e) => {
    console.error('Gagal reset dataset:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
