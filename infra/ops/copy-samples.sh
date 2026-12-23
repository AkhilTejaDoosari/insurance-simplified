#!/usr/bin/env bash
# Copies the sample comparison (samples/v1/) from the Supabase bucket to the S3 bucket, inside an
# approved GitHub workflow run, so the Mac needs no AWS access (002 T017). The seed script writes
# the sample to Supabase first (web/scripts/seed-demo/seed.ts). Run again: it overwrites.
#
# Everything is fetched and checked before the first write, and the template, which names the
# PDFs, is written last. Files that S3 has and Supabase does not are left alone.
#
# The logs are public: they show counts and the names of checks only. AWS's and curl's own
# messages (keys, addresses, account numbers) are never printed.
# Env: SUPABASE_URL, SUPABASE_OPS_KEY, SUPABASE_STORAGE_BUCKET, S3_BUCKET.
# AWS access needed: s3:PutObject on samples/v1/* of that bucket, nothing else.
set -euo pipefail

SET="samples/v1"
MAX_BYTES=$((20 * 1024 * 1024))
MAX_FILES=50

fail() {
  echo "::error title=Copy samples::$1"
  exit 1
}

for name in SUPABASE_URL SUPABASE_OPS_KEY SUPABASE_STORAGE_BUCKET S3_BUCKET; do
  [ -n "${!name:-}" ] || fail "$name is not set"
done
base="${SUPABASE_URL%/}"
[[ "$base" =~ ^https://[A-Za-z0-9.-]+$ ]] || fail "SUPABASE_URL must be an https address without a path"
[[ "$SUPABASE_STORAGE_BUCKET" =~ ^[A-Za-z0-9._-]+$ ]] || fail "SUPABASE_STORAGE_BUCKET is not a bucket name"
[[ "$S3_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || fail "S3_BUCKET is not a bucket name"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The key goes to curl on stdin: never on a command line, never printed.
supabase() {
  printf 'apikey: %s\nAuthorization: Bearer %s\n' "$SUPABASE_OPS_KEY" "$SUPABASE_OPS_KEY" |
    curl --silent --fail --proto '=https' --connect-timeout 10 --max-time 120 \
      --max-filesize "$MAX_BYTES" --header @- "$@" 2>/dev/null
}

# Names of the files directly in one folder. Supabase marks a folder with a null id.
list() {
  local body
  body=$(jq -nc --arg p "$1" --argjson n "$MAX_FILES" '{prefix: $p, limit: $n, offset: 0}')
  supabase --header 'content-type: application/json' --data "$body" \
    "$base/storage/v1/object/list/$SUPABASE_STORAGE_BUCKET" |
    jq -er 'if type == "array" then [.[] | select(.id != null) | .name | select(startswith(".") | not)] | join("\n") else error("no list") end' 2>/dev/null
}

top=$(list "$SET") || fail "could not list the sample"
docs=$(list "$SET/documents") || fail "could not list the sample PDFs"
[ "$top" = "template.json" ] || fail "key check: $SET/ must hold template.json and nothing else"
[ -n "$docs" ] || fail "key check: no sample PDF"
[ "$(wc -l <<<"$docs")" -lt "$MAX_FILES" ] || fail "key check: too many sample files"

count=0
while IFS= read -r name; do
  [[ "$name" =~ ^[0-9a-f]{64}\.pdf$ ]] || fail "key check: a sample PDF has an unexpected name"
  file="$work/$name"
  supabase --output "$file" "$base/storage/v1/object/$SUPABASE_STORAGE_BUCKET/$SET/documents/$name" </dev/null || fail "could not fetch a sample PDF"
  [ "$(wc -c <"$file")" -le "$MAX_BYTES" ] || fail "size check: a sample PDF is over 20 MiB"
  [ "$(head -c 5 "$file")" = "%PDF-" ] || fail "type check: a sample file is not a PDF"
  [ "$(shasum -a 256 "$file" | cut -d' ' -f1).pdf" = "$name" ] || fail "content check: a sample PDF does not match its name"
  count=$((count + 1))
done <<<"$docs"

template="$work/template.json"
supabase --output "$template" "$base/storage/v1/object/$SUPABASE_STORAGE_BUCKET/$SET/template.json" </dev/null || fail "could not fetch the template"
wanted=$(jq -er '.documents | map(.sha256) | if length > 0 and all(type == "string" and test("^[0-9a-f]{64}$")) then join("\n") else error("bad") end' "$template" 2>/dev/null) ||
  fail "type check: the template is not the sample's JSON"
while IFS= read -r sha; do
  [ -f "$work/$sha.pdf" ] || fail "content check: the template names a PDF that is not there"
done <<<"$wanted"
echo "Checked: names, sizes, types, contents."

put() {
  aws s3api put-object --bucket "$S3_BUCKET" --key "$1" --body "$2" --content-type "$3" \
    --checksum-algorithm SHA256 >/dev/null 2>&1 </dev/null || fail "could not write $4 to S3"
}
while IFS= read -r name; do
  put "$SET/documents/$name" "$work/$name" application/pdf "a sample PDF"
done <<<"$docs"
put "$SET/template.json" "$template" application/json "the template"
echo "Copied to S3: pdf=$count template=1"
