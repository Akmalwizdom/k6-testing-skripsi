import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('--- Reset Dataset ke Kondisi Awal k6 ---');

  // 1. Hapus data registrasi transient yang dihasilkan oleh skrip 03-registrasi.js
  const deletedRegistrations = await prisma.participant.deleteMany({
    where: {
      OR: [
        { name: { startsWith: 'Peserta VU' } },
        { nohp: { startsWith: '0812' } },
      ],
      id: { gt: 24000n },
    },
  });
  console.log(`1. Menghapus ${deletedRegistrations.count} data peserta sementara hasil registrasi.`);

  // 2. Kembalikan 4.000 peserta uji scan (id: 20001 - 24000) ke status belum presensi (scannedAt = null)
  const resetScans = await prisma.participant.updateMany({
    where: {
      id: { gte: 20001n, lte: 24000n },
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
