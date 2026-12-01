#!/usr/bin/env bash
set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${TARGET:-all}"
VUS="${LEVELS:-25,50,100}"
REPEAT="${REPEAT:-5}"
COOLDOWN="${COOLDOWN:-30}"
MATRIX_ID="${MATRIX_ID:-k6-$(date -u +%Y%m%dT%H%M%SZ)}"
NODE_BIN="${NODE_BIN:-node}"
ENDPOINTS=(login kegiatan registrasi scan statistik)

for endpoint in "${ENDPOINTS[@]}"; do
  echo "=== Sesi ${endpoint}; matrix_id=${MATRIX_ID} ==="
  args=("${DIR}/run-matrix.js" --target "$TARGET" --vus "$VUS" --repeat "$REPEAT" --cooldown "$COOLDOWN" --endpoint "$endpoint" --matrix-id "$MATRIX_ID" --resume --yes)
  if [[ "${THROTTLE_DISABLED:-false}" == "true" ]]; then args+=(--disable-throttle); fi
  if [[ -n "${CONDITION:-}" ]]; then args+=(--condition "$CONDITION"); fi

  if "$NODE_BIN" "${args[@]}"; then
    status=0
  else
    status=$?
  fi
  if [[ $status -eq 2 ]]; then
    echo "Berhenti: sesi ${endpoint} memiliki lebih dari 10% run tidak valid."
    exit 2
  elif [[ $status -ne 0 ]]; then
    echo "Berhenti: runner sesi ${endpoint} gagal dengan exit code ${status}."
    exit "$status"
  fi

  if [[ "$endpoint" != "statistik" ]]; then
    echo "Jeda 5 menit sebelum sesi berikutnya..."
    sleep 300
  fi
done

echo "Semua sesi endpoint selesai. matrix_id=${MATRIX_ID}"
