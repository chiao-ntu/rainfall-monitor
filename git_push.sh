#!/bin/bash
# 把這一輪產出的檔案存回儲存庫（會存檔的排程共用這一支）
#   用法：先 git add 要存的檔，再 bash git_push.sh "說明"
#
# 為什麼不用 git pull --rebase：data.json 這類檔每一輪整份重寫，只要別的排程或使用者上傳先存了一版，
#   合併就一定衝突，整輪資料存不回去（2026-12-30 第 2498 次、12-29 第 2486 次主排程就是這樣失敗）。
# 現在：以儲存庫最新的內容為底，只放上這一輪產出的檔案。別人剛上傳的檔案不會被動到，也不會有合併衝突。
set -u
B="${GITHUB_REF_NAME:-main}"
if git diff --cached --quiet; then echo "無變更，不用存回"; exit 0; fi
git commit -q -m "$1" || exit 1
OUR=$(git rev-parse HEAD); C=$OUR; T=$(mktemp -d)
git diff-tree -r --no-renames --no-commit-id --full-index "$OUR~1" "$OUR" | sed -E 's/^:[0-7]+ ([0-7]+) [0-9a-f]+ ([0-9a-f]+) [A-Z][0-9]*\t/\1 \2\t/' > "$T/files"
echo "要存回 $(wc -l < "$T/files") 個檔"
for i in 1 2 3 4 5 6; do
  if git push -q origin "$C:refs/heads/$B"; then echo "已存回（第 $i 次）"; exit 0; fi
  echo "儲存庫剛有別的更新，改以最新版為底再存（$i/6）"
  sleep $((i * ${GIT_PUSH_WAIT:-3}))
  git fetch -q origin "$B" || continue
  BASE=$(git rev-parse FETCH_HEAD); rm -f "$T/index"
  GIT_INDEX_FILE="$T/index" git read-tree "$BASE" && GIT_INDEX_FILE="$T/index" git update-index --index-info < "$T/files" || exit 1
  C=$(git commit-tree "$(GIT_INDEX_FILE="$T/index" git write-tree)" -p "$BASE" -m "$1") || exit 1
done
echo "::error::連續 6 次都沒有存回，下一輪會再試"; exit 1
