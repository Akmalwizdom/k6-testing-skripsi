#!/usr/bin/env bash
# run-all.sh
# Menjalankan seluruh skenario k6 untuk satu sistem target secara berulang.
#
# Penggunaan:
#   ./run-all.sh nestjs 5 true    # Mode isolasi aktif (default)
#   ./run-all.sh laravel 5 true
#   ./run-all.sh nestjs 5 false   # Mode keep-alive (tanpa restart)

set -e

TARGET="${1:-nestjs}"
REPEAT="${2:-5}"
ISOLATE="${3:-true}"
BASE_URL="${4:-}"

echo "=========================================================="
echo "  PENGUJIAN BEBAN K6 - KOMPARASI LARAVEL VS NESTJS"
echo "  Target Sistem : ${TARGET}"
echo "  Jumlah Run    : ${REPEAT} kali per skenario"
echo "  Isolasi Proses: ${ISOLATE}"
echo "=========================================================="

K6_VERSION_RAW=$(k6 version 2>/dev/null || echo "unknown")
echo "Versi k6: ${K6_VERSION_RAW}"

TARGET_PORT=3000
if [ "${TARGET}" = "laravel" ]; then
  TARGET_PORT=8000
fi

if [ -z "${BASE_URL}" ]; then
  BASE_URL="http://localhost:${TARGET_PORT}/api"
fi

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NEST_BACKEND_DIR="$(cd "${DIR}/../../main_project/esensi-backend" && pwd)"
LARAVEL_BACKEND_DIR="$(cd "${DIR}/../../absensi-app-v1-production/esensi-backend" && pwd)"
RESULTS_DIR="${DIR}/../results"
mkdir -p "${RESULTS_DIR}"

SCRIPTS=(
  "01-login.js:login"
  "02-kegiatan.js:kegiatan"
  "03-registrasi.js:registrasi"
  "04-scan.js:scan"
  "05-statistik.js:statistik"
)
if [ "${TARGET}" = "nestjs" ]; then
  SCRIPTS+=("03-registrasi-publik.js:registrasi-publik")
fi

export K6_NO_USAGE_REPORT="true"

stop_port_process() {
  local port=$1
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "${port}/tcp" >/dev/null 2>&1 || true
  elif command -v lsof >/dev/null 2>&1; then
    pids=$(lsof -ti:"${port}" || true)
    if [ -n "${pids}" ]; then
      kill -9 ${pids} >/dev/null 2>&1 || true
    fi
  fi
  sleep 1
}

wait_port_ready() {
  local port=$1
  for i in $(seq 1 30); do
    if nc -z 127.0.0.1 "${port}" 2>/dev/null || (echo > "/dev/tcp/127.0.0.1/${port}") 2>/dev/null; then
      sleep 1
      return 0
    fi
    sleep 1
  done
  return 1
}

for r in $(seq 1 "${REPEAT}"); do
  echo ""
  echo ">>> [RUN #${r} DARI ${REPEAT}] TARGET: ${TARGET} <<<"

  for item in "${SCRIPTS[@]}"; do
    script_file="${item%%:*}"
    endpoint_name="${item##*:}"

    echo ""
    echo "----------------------------------------------------------"
    echo "Mengeksekusi: ${endpoint_name} (Run #${r})"
    echo "----------------------------------------------------------"

    if [ "${ISOLATE}" = "true" ]; then
      stop_port_process "${TARGET_PORT}"
    fi

    # Reset kondisi dataset
    echo "Mereset kondisi dataset..."
    (cd "${NEST_BACKEND_DIR}" && npx ts-node "${DIR}/../seed/reset-k6.ts" > /dev/null 2>&1) || true

    BACKEND_PID=""
    if [ "${ISOLATE}" = "true" ]; then
      echo "Menyalakan backend ${TARGET} bersih..."
      if [ "${TARGET}" = "nestjs" ]; then
        if [ -f "${NEST_BACKEND_DIR}/dist/main.js" ]; then
          (cd "${NEST_BACKEND_DIR}" && node dist/main.js > /dev/null 2>&1 & echo $! > /tmp/esensi_backend.pid)
        else
          (cd "${NEST_BACKEND_DIR}" && npm run start > /dev/null 2>&1 & echo $! > /tmp/esensi_backend.pid)
        fi
      else
        (cd "${LARAVEL_BACKEND_DIR}" && php artisan serve --port="${TARGET_PORT}" > /dev/null 2>&1 & echo $! > /tmp/esensi_backend.pid)
      fi
      BACKEND_PID=$(cat /tmp/esensi_backend.pid 2>/dev/null || true)

      if ! wait_port_ready "${TARGET_PORT}"; then
        echo "[ERROR] Backend gagal aktif di port ${TARGET_PORT}"
        continue
      fi
    fi

    REPEAT_TAG="${r}"
    if [ "${ISOLATE}" = "true" ]; then
      REPEAT_TAG="isolated-${r}"
    fi

    TARGET_SYSTEM="${TARGET}" \
    BASE_URL="${BASE_URL}" \
    RUN_REPEAT="${REPEAT_TAG}" \
    K6_VERSION="${K6_VERSION_RAW}" \
    k6 run "${DIR}/../scripts/${script_file}"

    if [ "${ISOLATE}" = "true" ]; then
      echo "Mematikan backend..."
      if [ -n "${BACKEND_PID}" ]; then
        kill -9 "${BACKEND_PID}" >/dev/null 2>&1 || true
      fi
      stop_port_process "${TARGET_PORT}"
    fi
  done
done

echo ""
echo "=========================================================="
echo "Pengujian k6 untuk ${TARGET} selesai! Hasil tersimpan di k6/results/"
echo "Jalankan 'node report/make-table.js' untuk membuat Tabel 4.13."
echo "=========================================================="
