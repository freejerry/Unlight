#!/usr/bin/env bash
set -euo pipefail
source_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
output="${1:-$source_dir/../../../web-client/friend-search-order.wasm}"
rustc_bin="${RUSTC:-rustc}"
work="$(mktemp -d "${TMPDIR:-/tmp}"/friend-ruffle-oracle.XXXXXX)"
trap 'rm -rf "$work"' EXIT
cd "$work"
curl -fsSL https://static.crates.io/crates/hashbrown/hashbrown-0.17.1.crate -o hashbrown.crate
printf 'ed5909b6e89a2db4456e54cd5f673791d7eca6732202bbf2a9cc504fe2f9b84a  hashbrown.crate\n' | sha256sum -c -
tar -xf hashbrown.crate
command cp "$source_dir/oracle.rs" .
"$rustc_bin" --crate-name hashbrown --edition=2024 --crate-type=rlib --target wasm32-unknown-unknown \
  --remap-path-prefix "$work=/friend-ruffle-oracle" -C opt-level=s hashbrown-0.17.1/src/lib.rs -o libhashbrown.rlib
"$rustc_bin" --edition=2021 --crate-type=cdylib --target wasm32-unknown-unknown \
  --remap-path-prefix "$work=/friend-ruffle-oracle" --extern hashbrown=libhashbrown.rlib \
  -C opt-level=s -C panic=abort -C strip=symbols oracle.rs -o "$output"
