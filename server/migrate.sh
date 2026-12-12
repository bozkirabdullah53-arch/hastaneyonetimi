#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
for file in backend/migrations/[0-9]*.sql; do
  echo "Applying idempotent migration: $file"
  psql -X -v ON_ERROR_STOP=1 --single-transaction -f "$file"
done
