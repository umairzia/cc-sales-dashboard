#!/usr/bin/env bash
# Full verification: build, unit tests, offline check, browser tests on the
# synthetic sample + edge cases, and an independent pandas cross-check.
#
#   tests/run_all.sh                     # synthetic data only
#   tests/run_all.sh a.csv [b.csv ...]   # also check real exports (results go
#                                        # to a temp dir outside the repo)
#   GROUPS_FILE=groups.csv tests/run_all.sh a.csv   # …and again with customer groups
#   GROUPS_FILE=groups.csv NOTES_FILE=notes.csv tests/run_all.sh a.csv   # …and with customer notes
# Needs: python3 + pandas + numpy, node + playwright (Chromium).
set -uo pipefail
cd "$(dirname "$0")/.."
OUT=tests/output
mkdir -p "$OUT"
fails=0
step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
run() { "$@" || { fails=$((fails + 1)); echo "   ^ FAILED: $*"; }; }

step "Build"
run python3 build.py

step "Unit tests (parse + metrics)"
run node --test --test-reporter=spec tests/unit.test.mjs

step "Offline check: no external URLs in src / href / fetch / url() / @import"
hits=$(grep -noE '(src|href|action)\s*=\s*["'"'"']?\s*(https?:)?//|fetch\(\s*["'"'"'`]\s*(https?:)?//|url\(\s*["'"'"']?\s*(https?:)?//|@import' dashboard.html || true)
if [ -n "$hits" ]; then echo "$hits"; fails=$((fails + 1)); else echo "PASS  0 external references in dashboard.html"; fi
grep -q "connect-src 'none'" dashboard.html && echo "PASS  Content-Security-Policy blocks all network requests" || { echo "FAIL  CSP missing"; fails=$((fails + 1)); }

step "Browser: synthetic 12-month sample (file://, offline, every control exercised, PDF)"
run node tests/e2e.mjs sample-data/sample_transactions.csv --out "$OUT" --name sample --expect-unit month --expect-timeframe long --interact --pdf --expect-notice "Only the export is loaded"
run python3 tests/verify_metrics.py sample-data/sample_transactions.csv "$OUT/sample.json"
run node tests/e2e.mjs sample-data/sample_transactions.csv --out "$OUT" --name sample_grouped --groups tests/fixtures/sample_customer_groups.csv
run python3 tests/verify_metrics.py sample-data/sample_transactions.csv "$OUT/sample_grouped.json" --groups tests/fixtures/sample_customer_groups.csv
run node tests/e2e.mjs sample-data/sample_transactions.csv --out "$OUT" --name sample_notes --groups tests/fixtures/sample_customer_groups.csv --notes tests/fixtures/sample_customer_notes.csv --interact --expect-no-notice "Only the export is loaded"
run node tests/e2e.mjs sample-data/sample_transactions.csv --out "$OUT" --name old_browser --old-browser
run python3 tests/verify_metrics.py sample-data/sample_transactions.csv "$OUT/sample_notes.json" --groups tests/fixtures/sample_customer_groups.csv --notes tests/fixtures/sample_customer_notes.csv

step "Browser: several overlapping exports (two layouts) combine to the single file's figures"
C="tests/fixtures/chunk_a_nov_jan.csv,tests/fixtures/chunk_b_jan_apr_newer_layout.csv"
run node tests/e2e.mjs "$C" --add tests/fixtures/chunk_c_apr_oct.csv --out "$OUT" --name chunks --expect-notice "3 files combined"
run python3 tests/verify_metrics.py sample-data/sample_transactions.csv "$OUT/chunks.json"
run python3 tests/verify_metrics.py "$C,tests/fixtures/chunk_c_apr_oct.csv" "$OUT/chunks.json"
run node tests/e2e.mjs "tests/fixtures/chunk_a_nov_jan.csv,tests/fixtures/chunk_c_apr_oct.csv" --out "$OUT" --name chunks_gap --expect-notice "No transactions at all between"

step "Browser: timeframes (3 weeks, 3 months, 3 years, 5 years) and edge cases"
run node tests/e2e.mjs tests/fixtures/span_3_weeks.csv --out "$OUT" --expect-unit day --expect-timeframe short --interact
run python3 tests/verify_metrics.py tests/fixtures/span_3_weeks.csv "$OUT/span_3_weeks.json"
run node tests/e2e.mjs tests/fixtures/span_3_years.csv --out "$OUT" --expect-unit month --expect-timeframe multi --interact
run python3 tests/verify_metrics.py tests/fixtures/span_3_years.csv "$OUT/span_3_years.json"
run node tests/e2e.mjs tests/fixtures/span_90_days.csv --out "$OUT" --expect-unit week --expect-timeframe medium --interact
run python3 tests/verify_metrics.py tests/fixtures/span_90_days.csv "$OUT/span_90_days.json"
run node tests/e2e.mjs tests/fixtures/span_5_years.csv --out "$OUT" --expect-unit quarter --expect-timeframe multi --interact
run python3 tests/verify_metrics.py tests/fixtures/span_5_years.csv "$OUT/span_5_years.json"
run node tests/e2e.mjs tests/fixtures/export_2026_layout.csv --out "$OUT" --expect-unit week --interact
run python3 tests/verify_metrics.py tests/fixtures/export_2026_layout.csv "$OUT/export_2026_layout.json"
run node tests/e2e.mjs tests/fixtures/one_customer.csv --out "$OUT" --expect-unit week --interact
run python3 tests/verify_metrics.py tests/fixtures/one_customer.csv "$OUT/one_customer.json"
run node tests/e2e.mjs tests/fixtures/missing_status_column.csv --out "$OUT" --expect-error "Missing required column: Status"
run node tests/e2e.mjs tests/fixtures/malformed_quote.csv --out "$OUT" --expect-error "Unterminated quoted field starting on line 3"
run node tests/e2e.mjs tests/fixtures/us_dates.csv --out "$OUT" --expect-error "expected DD/MM/YYYY HH:MM (day first) or YYYY-MM-DD"
run node tests/e2e.mjs tests/fixtures/not_a_csv.csv --out "$OUT" --expect-error "does not look like a CSV"

REAL=$(mktemp -d)
GROUPS_ARGS=()
[ -n "${GROUPS_FILE:-}" ] && GROUPS_ARGS=(--groups "$GROUPS_FILE")
[ -n "${NOTES_FILE:-}" ] && GROUPS_ARGS+=(--notes "$NOTES_FILE")
for f in "$@"; do
  step "Browser + pandas: $(basename "$f") (results kept outside the repo)"
  n=$(basename "$f" .csv)
  run node tests/e2e.mjs "$f" --out "$REAL" --name "$n" --interact
  run python3 tests/verify_metrics.py "$f" "$REAL/$n.json"
  if [ ${#GROUPS_ARGS[@]} -gt 0 ]; then
    run node tests/e2e.mjs "$f" --out "$REAL" --name "$n.grouped" "${GROUPS_ARGS[@]}"
    run python3 tests/verify_metrics.py "$f" "$REAL/$n.grouped.json" "${GROUPS_ARGS[@]}"
  fi
done
[ "$#" -gt 0 ] && echo "   results: $REAL" || rmdir "$REAL"

step "Result"
if [ "$fails" -eq 0 ]; then echo "ALL CHECKS PASSED"; else echo "$fails CHECK GROUP(S) FAILED"; fi
exit $([ "$fails" -eq 0 ] && echo 0 || echo 1)
