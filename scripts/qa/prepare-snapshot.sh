#!/usr/bin/env bash

set -euo pipefail

echo "=== LOTUSLEARN QA SNAPSHOT ==="

mkdir -p /qa

git clone --branch "$QA_BRANCH" \
    /input/repo.bundle /qa/repo

cd /qa/repo

test "$(git rev-parse HEAD)" = "$QA_HEAD"
test "$(git branch --show-current)" = "$QA_BRANCH"

git config core.autocrlf false

if test -s /input/changes.patch; then
    git apply --check /input/changes.patch
    git apply /input/changes.patch
fi

cp -R /input/new/. /qa/repo/

git status --porcelain=v1 -uall \
    | LC_ALL=C sort > /qa/actual.status

LC_ALL=C sort /input/expected.status \
    > /qa/expected.sorted

diff -u /qa/expected.sorted /qa/actual.status

echo "SNAPSHOT_CHANGESET=PASS"

while IFS=$'\t' read -r expected path; do

    test -f "$path"

    actual="$(git -c core.safecrlf=false hash-object -- "$path")"

    if test "$actual" != "$expected"; then
        echo "SNAPSHOT_BLOB_MISMATCH: $path"
        exit 1
    fi

    echo "SNAPSHOT_BLOB_MATCH: $path"

done < /input/expected.blobs

git diff HEAD --check

echo "SNAPSHOT_HEAD=PASS"
echo "SNAPSHOT_BLOBS=PASS"
echo "SNAPSHOT_CERTIFICATION=PASS"
