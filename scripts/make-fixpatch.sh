#!/bin/sh
# Usage: make-fixpatch.sh <seed-slug> <fixed-src-dir>
# <fixed-src-dir> holds the FIXED versions of files/... (same relative paths).
# Builds a temp git repo from files/ (excluding repro.py), copies fixed files,
# and writes a unified diff to seed/<slug>/fix.patch.
set -eu
SLUG="$1"
FIXED="$2"
ROOT=$(pwd)
SRC="$ROOT/seed/$SLUG/files"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP"
# copy patchable files (everything except repro.py at root)
(cd "$SRC" && find . -type f ! -path "./repro.py" -exec cp --parents {} "$TMP/" \;)
cp -r "$FIXED"/. "$TMP"/
cd "$TMP"
git init -q .
git config user.email seed@agent-overflow.invalid
git config user.name "seed"
# commit the BUGGY state: rebuild from SRC (excluding repro)
rm -rf "$TMP"/* "$TMP"/.git 2>/dev/null || true
(cd "$SRC" && find . -type f ! -path "./repro.py" -exec cp --parents {} "$TMP/" \;)
git init -q .
git config user.email seed@agent-overflow.invalid
git config user.name "seed"
git add -A
git commit -qm base
cp -r "$FIXED"/. "$TMP"/
git diff > "$ROOT/seed/$SLUG/fix.patch"
echo "wrote seed/$SLUG/fix.patch"
cat "$ROOT/seed/$SLUG/fix.patch"
