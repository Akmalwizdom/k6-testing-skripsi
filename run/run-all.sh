#!/usr/bin/env bash
# Runner lintas platform bersama Windows agar urutan matriks dan reset tetap konsisten.
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "${DIR}/run-matrix.js" "$@"
