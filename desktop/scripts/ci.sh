#!/usr/bin/env bash
# Provider-neutral local/CI check runner. Runs every automated check that exists today.
# It does NOT build signed artifacts, publish, deploy, or touch the network beyond dependency fetch
# the caller already configured (cargo --offline is used when CARGO_OFFLINE=1).
# A CI provider/path has not been agreed (see TASK-031), so no workflow file is generated.
set -euo pipefail
cd "$(dirname "$0")/.."
OFFLINE=${CARGO_OFFLINE:+--offline}

echo "== frontend typecheck + build"
npm run typecheck
npm run build

echo "== node tests (security sanitizer, editor captions)"
node --test tests/security/ tests/editor/

echo "== rust: desktop shell (IPC, boundaries, lifecycle)"
(cd src-tauri && cargo test $OFFLINE)

for crate in store core connectors media; do
  echo "== rust: desktop/crates/$crate"
  (cd "crates/$crate" && cargo test $OFFLINE)
done
echo "== rust: workers/personal/messenger (pending stub)"
(cd workers/personal/messenger && cargo test $OFFLINE)
echo "All automated checks passed. Native run, signing and real-provider checks are NOT covered."
