#!/usr/bin/env bash
# A throwaway stand-in for the AWS Amplify database, on this machine only: Postgres 17 and PostgREST in
# Docker, with web/migrations applied the way AWS applies them (name order, one transaction each).
# For web/tests/ops/amplify-database.db.test.ts, which also plays AWS's signature check.
#
#   scripts/local-amplify-database.sh          start, apply, print the address to export
#   scripts/local-amplify-database.sh stop     remove both containers and their data
#
# It is not Amplify itself: AWS's own limits and its real sign-in are checked at the launch (002 T030).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB=insurance-amplify-db
API=insurance-amplify-rest
NET=insurance-amplify
PORT="${AMPLIFY_TEST_PORT:-54399}"
# a fixed value for a container that only this machine can reach
SECRET=local-test-only-not-a-secret-0123456789

stop() {
  docker rm -f -v "$API" "$DB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
stop
[ "${1:-}" = "stop" ] && exit 0

docker network create "$NET" >/dev/null
# the Postgres image the local Supabase stack uses (CI has it already). It gives anon and authenticated
# rights on every new table, which Amplify does not: the migration's own revokes have to hold here
docker run -d --name "$DB" --network "$NET" -e POSTGRES_PASSWORD=local-test-only \
  public.ecr.aws/supabase/postgres:17.11.0.006 >/dev/null
sql() { docker exec -i -e PGPASSWORD=local-test-only "$DB" psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d postgres "$@"; }
# it restarts once while it sets itself up: wait until it says the setup is over
for _ in $(seq 1 120); do
  docker logs "$DB" 2>&1 | grep -q 'PostgreSQL init process complete' && sql -c 'select 1' >/dev/null 2>&1 && break
  sleep 0.5
done
for f in "$ROOT"/web/migrations/*.sql; do
  echo "applying $(basename "$f")"
  sql --single-transaction <"$f"
done
docker run -d --name "$API" --network "$NET" -p "127.0.0.1:$PORT:3000" \
  -e PGRST_DB_URI="postgres://postgres:local-test-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" -e PGRST_DB_MAX_ROWS=1000 \
  public.ecr.aws/supabase/postgrest:v16.5 >/dev/null
for _ in $(seq 1 60); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/ops_counters")" = 401 ] && break
  sleep 0.5
done
echo "export AMPLIFY_TEST_POSTGREST=http://127.0.0.1:$PORT"
