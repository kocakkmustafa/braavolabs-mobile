#!/usr/bin/env bash
# Local supply-chain scan for the private mobile repo (no GitHub Actions here).
# Run from the repo root: scripts/security-scan.local.sh [out-dir]
# Needs: gitleaks, osv-scanner; syft optional (SBOM). Output: reports in out-dir.
set -uo pipefail
out="${1:-${TMPDIR:-/tmp}/mobile-security-scan}"
mkdir -p "$out"
fail=0
echo "== gitleaks (all history, triaged findings in .gitleaks-baseline.json)"
gitleaks git --no-banner --redact --baseline-path .gitleaks-baseline.json \
  --report-format json --report-path "$out/gitleaks.json" --exit-code 1 . || fail=1
echo "== osv-scanner (lockfiles)"
osv-scanner scan source -r --format table . | tee "$out/osv.txt"
osv=${PIPESTATUS[0]}
# 1 = advisories found (informational); anything else = scan did not complete.
[ "$osv" -eq 0 ] || [ "$osv" -eq 1 ] || { echo "osv: scan error (exit $osv)"; fail=1; }
if command -v syft >/dev/null 2>&1; then
  echo "== SBOM"
  syft dir:. -o spdx-json="$out/sbom.spdx.json" -q
  osv-scanner scan source --sbom "$out/sbom.spdx.json" --format table | tee "$out/sbom-osv.txt"
  sb=${PIPESTATUS[0]}
  [ "$sb" -eq 0 ] || [ "$sb" -eq 1 ] || { echo "sbom scan error (exit $sb)"; fail=1; }
else
  echo "== SBOM skipped: syft not installed"
fi
echo "reports: $out"
exit "$fail"
