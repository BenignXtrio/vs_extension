#!/usr/bin/env bash
set -u
failed=0

git check-ignore -q .env || { echo "FAIL: .env is not ignored"; failed=1; }

tracked=$(git ls-files | grep -E '(^|/)\.env($|\.)' | grep -v '\.env\.example$')
[ -n "$tracked" ] && { echo "FAIL: tracked env files: $tracked"; failed=1; }

npm audit --audit-level=high || { echo "FAIL: npm audit"; failed=1; }

[ "$failed" -eq 0 ] && echo "All checks passed"
exit "$failed"
