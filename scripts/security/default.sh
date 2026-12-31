#!/usr/bin/env bash
# Package safety settings for the Searcheek web app and VS Code extension only.
# Writes a .npmrc inside each project. Global npm settings are not changed.
#
#   ./harden-searcheek.sh [--audit] [project-folder ...]
#
# With no folders it uses the two Searcheek folders (Git Bash on Windows),
# or the current folder if neither exists.
set -euo pipefail

readonly SETTINGS=(
  'save-exact=true'
  'min-release-age=3' # days; needs npm 11.10 or later
  'engine-strict=true'
  'audit-level=high'
)
readonly DEFAULT_PROJECTS=('/d/searcheek_with_landing' '/e/Tunip/extensions/vscode')

warn() { printf 'warn: %s\n' "$*" >&2; }

audit=false
projects=()
for arg in "$@"; do
  case "$arg" in
    --audit) audit=true ;;
    -h | --help) sed -n '2,9p' "$0"; exit 0 ;;
    -*) warn "unknown option $arg"; exit 2 ;;
    *) projects+=("$arg") ;;
  esac
done

if ((${#projects[@]} == 0)); then
  for dir in "${DEFAULT_PROJECTS[@]}"; do
    [[ -d $dir ]] && projects+=("$dir")
  done
  ((${#projects[@]})) || projects=("$PWD")
fi

command -v npm >/dev/null 2>&1 || { warn 'npm is not installed'; exit 1; }

IFS=. read -r major minor _ <<<"$(npm --version)"
if ((major < 11 || (major == 11 && minor < 10))); then
  warn "npm $(npm --version) ignores min-release-age. Upgrade: npm install -g npm@latest"
fi

# Replace only the keys managed here and keep every other line.
write_npmrc() {
  local file="$1/.npmrc" tmp setting
  tmp="$(mktemp)"
  if [[ -f $file ]]; then cat "$file" >"$tmp"; fi
  for setting in "${SETTINGS[@]}"; do
    awk -v key="${setting%%=*}" '{ line = $0; sub(/^[ \t]*/, "", line); split(line, p, /[ \t]*=/); if (p[1] != key) print }' "$tmp" >"$tmp.next"
    mv "$tmp.next" "$tmp"
  done
  printf '%s\n' "${SETTINGS[@]}" >>"$tmp"
  cat "$tmp" >"$file" # keeps the existing file permissions
  rm -f "$tmp"
  printf 'Updated %s\n' "$file"
}

done_count=0
status=0
for project in "${projects[@]}"; do
  if [[ ! -f $project/package.json ]]; then
    warn "skipped $project (no package.json)"
    continue
  fi
  write_npmrc "$project"
  done_count=$((done_count + 1))

  if [[ ! -f $project/package-lock.json ]]; then
    warn "$project has no package-lock.json. Run npm install and commit the lock file."
    continue
  fi
  if [[ $audit == true ]]; then
    (cd "$project" && npm audit --omit=dev --audit-level=high) || { warn "$project has audit findings or the audit failed"; status=1; }
  fi
done

if ((done_count == 0)); then
  warn 'nothing updated'
  exit 2
fi
exit "$status"