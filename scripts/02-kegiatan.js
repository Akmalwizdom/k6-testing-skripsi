/**
 * Skenario 2: Daftar Kegiatan
 * Menguji performa pemuatan daftar kegiatan yang tampil pertama kali setelah login.
 *
 * Sesuai proposal & panduan:
 * - Executor: constant-vus
 * - VU: 100
 * - Durasi: 60 detik
 * - Tanpa sleep() / think time
 * - Tiap VU memakai token hasil login (diambil pada setup(), tidak login di setiap iterasi)
 * - Request GET identik untuk kedua backend (${BASE_URL}/kegiatan)
 * - Bersifat baca-saja (read-only), tanpa caching di backend
 */
import http from 'k6/http';
import { check } from 'k6';
import {
  BASE_URL,
  TARGET_SYSTEM,
  VUS,
  DURATION,
  ADMIN_CREDENTIALS,
  AUTH_TOKEN,
  buildThresholds,
} from '../config/env.js';
import { createSummaryHandler } from '../lib/summary.js';

export const options = {
  scenarios: {
    kegiatan_test: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
    },
  },
  thresholds: buildThresholds(),
};

/**
 * Setup: Dapatkan token otentikasi login sekali di awal untuk digunakan seluruh VU
 */
export function setup() {
  if (AUTH_TOKEN) {
    return { token: AUTH_TOKEN };
  }

  try {
    const loginRes = http.post(
      `${BASE_URL}/login`,
      JSON.stringify(ADMIN_CREDENTIALS),
      {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
      },
    );

    if (loginRes.status === 200 || loginRes.status === 201) {
      let token = null;
      try {
        const body = loginRes.json();
        token = body?.result?.token || body?.token;
      } catch (e) {
        const match = loginRes.body.match(/"token":"([^"]+)"/);
        token = match ? match[1] : null;
      }
      if (token) return { token };
    }
  } catch (e) {
    // Abaikan error koneksi saat inspect atau server belum menyala
  }

  return { token: null };
}

export default function (data) {
  const headers = {
    'Accept': 'application/json',
  };

  if (data?.token) {
    headers['Authorization'] = `Bearer ${data.token}`;
  }

  const params = {
    headers: headers,
    tags: {
      endpoint: 'kegiatan',
      system: TARGET_SYSTEM,
    },
  };

  const res = http.get(`${BASE_URL}/kegiatan`, params);

  check(res, {
    'kegiatan status is 200': (r) => r.status === 200,
    'has valid activities list': (r) => {
      try {
        const body = r.json();
        // Laravel: { success: true, message: '...', result: [...] }
        // NestJS: { success: true, code: 200, result: [...] } atau array langsung
        const list = Array.isArray(body)
          ? body
          : (Array.isArray(body?.result) ? body.result : (Array.isArray(body?.data) ? body.data : null));
        return Array.isArray(list) && list.length > 0;
      } catch (e) {
        return false;
      }
    },
  });
}

export const handleSummary = createSummaryHandler('kegiatan', TARGET_SYSTEM);
