#!/usr/bin/env bash
# Applies all migrations to a throwaway PostgreSQL database (with Supabase
# auth/storage stubs) and runs the RLS / data-integrity tests.
#
# Usage:  PGHOST=... PGPORT=... PGUSER=postgres ./supabase/tests/run_sql_tests.sh
# Requires PostgreSQL 15+ with pg_trgm and pgcrypto. The pgvector migration (0005)
# is skipped automatically when the vector extension is not installed.
set -euo pipefail
cd "$(dirname "$0")/../.."

DB="td_photo_archive_test_$$"
PSQL="psql -v ON_ERROR_STOP=1 -q -X"

createdb "$DB"
trap 'dropdb --if-exists "$DB" >/dev/null 2>&1 || true' EXIT

$PSQL -d "$DB" -f supabase/tests/supabase_stubs.sql

HAS_VECTOR=$($PSQL -d "$DB" -tAc "select count(*) from pg_available_extensions where name = 'vector'")
for f in supabase/migrations/*.sql; do
  if [[ "$f" == *embeddings* && "$HAS_VECTOR" == "0" ]]; then
    echo "skip  $f (pgvector not installed here; applied on Supabase)"
    continue
  fi
  echo "apply $f"
  $PSQL -d "$DB" -f "$f"
done

echo "run   supabase/tests/rls_and_integrity.test.sql"
$PSQL -d "$DB" -f supabase/tests/rls_and_integrity.test.sql
echo "SQL tests passed"
