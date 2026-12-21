#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export COMPOSE_FILE=compose.yaml:benchmarks/compose.yaml
export DB_PORT="${BENCH_DB_PORT:-55438}" API_PORT="${BENCH_API_PORT:-18082}"
export POSTGRES_PASSWORD=planner-benchmark
export PYTHONPATH=ingestion
test -x ingestion/.venv/bin/python || { echo "Set up ingestion/.venv first" >&2; exit 1; }
run_id=$(ingestion/.venv/bin/python -c 'import uuid; print(uuid.uuid4().hex)')
export COMPOSE_PROJECT_NAME="untbench-$run_id"
if [ -n "$(docker compose ps -aq)" ]; then
  echo "Benchmark project name in use" >&2
  exit 1
fi
trap 'docker compose --profile app down --volumes --rmi local' EXIT
docker compose up -d --build --wait app
ingestion/.venv/bin/python benchmarks/catalog.py
