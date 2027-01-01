#!/usr/bin/env bash
# Runs the migrations and SQL tests on a throwaway local database (uses the usual PG* variables).
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${LAB_TEST_DB:-lab_test}"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
run() { psql -q -v ON_ERROR_STOP=1 -d "$DB" -o /dev/null -f "$1"; }
run supabase/tests/stub.sql
for f in supabase/migrations/*.sql; do run "$f"; done
run supabase/tests/lab_test.sql
echo "SQL tests passed"
