#!/bin/sh
set -eu
docker compose up -d --wait db
if ! docker compose exec -T db psql -U planner -Atc "SELECT 1 FROM pg_database WHERE datname = 'planner_test'" | grep -qx 1; then
  docker compose exec -T db createdb -U planner planner_test
fi
