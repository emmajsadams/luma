#!/bin/sh
# Keeps promptfoo local: no telemetry, update checks or sharing, and its database inside the ignored .luma folder.
set -e
cd "$(dirname "$0")/.."
export PROMPTFOO_DISABLE_TELEMETRY=1 PROMPTFOO_DISABLE_UPDATE=1 PROMPTFOO_DISABLE_SHARING=1 PROMPTFOO_CONFIG_DIR="$PWD/.luma/promptfoo"
command="$1"; shift
case "$command" in
  run) pnpm -s luma:up && exec node_modules/.bin/promptfoo eval -c evals/promptfoo/promptfooconfig.yaml --no-cache -j 4 "$@" ;;
  view) exec node_modules/.bin/promptfoo view "$@" ;;
esac
