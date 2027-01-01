#!/usr/bin/env bash
set -euo pipefail

# Syncs key=value pairs from .env to Vercel environment variables.
# Usage:
#   ./scripts/sync-vercel-env.sh [production|preview|development] [--dry-run]
#
# One-time setup:
#   npx vercel login
#   npx vercel link

ENV_FILE="${ENV_FILE:-.env}"
TARGET_ENV="${1:-production}"
DRY_RUN="${2:-}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Error: $ENV_FILE not found in $(pwd)" >&2
  exit 1
fi

echo "Syncing keys from $ENV_FILE -> Vercel ($TARGET_ENV)..."

count=0
while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
  # Strip carriage returns
  line="${raw_line%$'\r'}"
  # Skip empty lines and comments
  [[ -z "${line//[[:space:]]/}" || "$line" =~ ^[[:space:]]*# ]] && continue
  # Must contain '='
  [[ "$line" != *=* ]] && continue

  key="${line%%=*}"
  val="${line#*=}"

  # Trim whitespace around key
  key="$(echo "$key" | xargs)"
  [[ -z "$key" ]] && continue

  # Strip matching surrounding single or double quotes from value
  if [[ "$val" =~ ^\"(.*)\"$ ]]; then
    val="${BASH_REMATCH[1]}"
  elif [[ "$val" =~ ^\'(.*)\'$ ]]; then
    val="${BASH_REMATCH[1]}"
  fi

  if [[ "$DRY_RUN" == "--dry-run" ]]; then
    echo "  [dry-run] would sync: $key"
  else
    echo "  -> syncing $key..."
    printf '%s' "$val" | npx --yes vercel env add "$key" "$TARGET_ENV" --force >/dev/null
  fi
  count=$((count + 1))
done < "$ENV_FILE"

echo "Done ($count variables processed for '$TARGET_ENV')."
if [[ "$DRY_RUN" != "--dry-run" ]]; then
  echo "Tip: run 'npx vercel --prod' (or redeploy in Vercel) to apply the updated env vars."
fi
