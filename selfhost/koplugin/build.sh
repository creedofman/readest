#!/usr/bin/env bash
# Build the KOReader plugin zip for this household.
#
# Copies apps/readest.koplugin to a temp dir, stamps our Supabase anon key into
# main.lua there (the committed file still carries upstream's key), then runs
# upstream's build-koplugin.mjs on the copy. The key is never printed or written
# into the repository.
#
#   selfhost/koplugin/build.sh [KEY_ENV_FILE] [OUT_DIR]
#
# KEY_ENV_FILE holds a line ANON_KEY=... or NEXT_PUBLIC_SUPABASE_ANON_KEY=...
# (default: ~/.prime/agent/secrets/readest.env). OUT_DIR defaults to the cwd.
set -euo pipefail

key_file="${1:-$HOME/.prime/agent/secrets/readest.env}"
out_dir="$(cd "${2:-.}" && pwd)"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
version="$(node -p "require('$repo/apps/readest-app/package.json').version")-selfhost"

anon_key="$(sed -n -E 's/^(ANON_KEY|NEXT_PUBLIC_SUPABASE_ANON_KEY)=//p' "$key_file" | head -n1)"
[ -n "$anon_key" ] || { echo "error: no ANON_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY in $key_file" >&2; exit 1; }
anon_b64="$(printf %s "$anon_key" | base64 | tr -d '\n')"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/apps"
cp -R "$repo/apps/readest.koplugin" "$work/apps/readest.koplugin"

ANON_B64="$anon_b64" python3 - "$work/apps/readest.koplugin/main.lua" <<'PY'
import os, re, sys
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
text, n = re.subn(r'(local SUPABAE_ANON_KEY_BASE64 = ")[^"]*(")',
                  lambda m: m.group(1) + os.environ["ANON_B64"] + m.group(2), text)
if n != 1:
    sys.exit("SUPABAE_ANON_KEY_BASE64 not found exactly once in main.lua")
open(path, "w", encoding="utf-8").write(text)
PY

(cd "$work" && node apps/readest.koplugin/scripts/build-koplugin.mjs \
    --version "$version" --out "$out_dir/Readest-$version-1.koplugin.zip")
