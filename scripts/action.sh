#!/usr/bin/env bash
# The GitHub Action in action.yml: draws the diagrams, and tells if a drawing is different from the one in the repository.
# With mode: diff, pull-request.mjs shows in the pull request what changed in the diagrams.
set -euo pipefail

case "$MODE" in check | draw | diff) ;; *) echo "::error::mode must be \"check\", \"draw\" or \"diff\", not \"$MODE\"."; exit 2 ;; esac
files=()
while IFS= read -r file; do
  file="${file#"${file%%[![:space:]]*}"}"; file="${file%"${file##*[![:space:]]}"}"
  # A name that starts with a hyphen is a file here, not an option.
  case "$file" in '') ;; -*) files+=("./$file") ;; *) files+=("$file") ;; esac
done <<< "$FILES"
[ ${#files[@]} -gt 0 ] || { echo "::error::files is empty. Give a file or a folder."; exit 2; }
style=(); [ -z "$STYLE" ] || style=(--style "$STYLE")

if [ "$MODE" != diff ]; then
  before="$(git status --porcelain --untracked-files=all)"
  [ -z "$before" ] || { echo "::error::The working folder has changes before the drawings are made. Run this action directly after actions/checkout."; echo "$before"; exit 2; }
fi

# In its own folder, so that a package of the repository with the same name does not take its place.
program="$(mktemp -d)"
npm install --prefix "$program" --no-save --no-audit --no-fund --ignore-scripts --loglevel=error "saydraw@$VERSION"
if [ "$MODE" = diff ]; then
  export SAYDRAW="$program/node_modules/saydraw/dist/saydraw.mjs"
  node "$SAYDRAW" help diff > /dev/null 2>&1 || { echo "::error::mode: diff needs Saydraw 1.4.0 or later. Change \"version\"."; exit 2; }
  exec node "$(dirname "$0")/pull-request.mjs"
fi
"$program/node_modules/.bin/saydraw" "${files[@]}" ${style[@]+"${style[@]}"}

different="$(git status --porcelain --untracked-files=all)"
if [ -z "$different" ]; then
  echo "changed=false" >> "$GITHUB_OUTPUT"
  echo "All drawings are up to date."
  exit 0
fi
echo "changed=true" >> "$GITHUB_OUTPUT"
echo "$different"
[ "$MODE" = draw ] || { echo "::error::These drawings are not up to date. Run saydraw on your computer and commit the result, or use mode: draw."; exit 1; }
