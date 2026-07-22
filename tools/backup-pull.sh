#!/usr/bin/env bash
#
# Pull Postgres backups off the VPS onto this machine.
#
# This is the layer that actually protects against losing the server. The
# nightly dump on the VPS (/opt/backup-db.sh, cron 02:15 UTC) only survives
# problems that leave the disk intact; if the droplet goes, so does it. Run
# this regularly to keep an off-box copy.
#
#   ./tools/backup-pull.sh          # pull anything new
#   ./tools/backup-pull.sh --verify # pull, then check every local file
#
# Backups land OUTSIDE this repo on purpose: the dump contains auth.users, i.e.
# real emails and password hashes, and must never be committed.

set -euo pipefail

HOST=root@156.155.250.79
KEY="$HOME/.ssh/id_ed25519_strategicbw"
REMOTE_DIR=/opt/backups
LOCAL_DIR="$HOME/si-backups"
MIN_BYTES=100000

VERIFY=0
[ "${1:-}" = "--verify" ] && VERIFY=1

mkdir -p "$LOCAL_DIR"
chmod 700 "$LOCAL_DIR"

echo "==> pulling from $HOST:$REMOTE_DIR"
# --ignore-existing so a local file is never overwritten by a remote one that
# got truncated; -t preserves mtimes so the age check below is meaningful.
rsync -at --ignore-existing \
  -e "ssh -i $KEY -o StrictHostKeyChecking=no" \
  --include='si-db-*.sql.gz' --exclude='*' \
  "$HOST:$REMOTE_DIR/" "$LOCAL_DIR/"

chmod 600 "$LOCAL_DIR"/si-db-*.sql.gz 2>/dev/null || true

COUNT=$(find "$LOCAL_DIR" -name 'si-db-*.sql.gz' | wc -l)
if [ "$COUNT" -eq 0 ]; then
  echo "FAIL: no backups present locally" >&2
  exit 1
fi

NEWEST=$(find "$LOCAL_DIR" -name 'si-db-*.sql.gz' -printf '%T@ %p\n' | sort -rn | head -1 | cut -d' ' -f2-)
AGE_H=$(( ( $(date +%s) - $(stat -c %Y "$NEWEST") ) / 3600 ))

# Integrity check. Cheap on one file, so always do the newest; --verify does all.
check() {
  gzip -t "$1" || { echo "FAIL: corrupt gzip: $1" >&2; return 1; }
  local sz; sz=$(stat -c %s "$1")
  [ "$sz" -ge "$MIN_BYTES" ] || { echo "FAIL: too small ($sz B): $1" >&2; return 1; }
}

if [ "$VERIFY" -eq 1 ]; then
  echo "==> verifying all $COUNT local backups"
  find "$LOCAL_DIR" -name 'si-db-*.sql.gz' -print0 | while IFS= read -r -d '' f; do check "$f"; done
else
  check "$NEWEST"
fi

echo "==> $COUNT backup(s) in $LOCAL_DIR"
echo "==> newest: $(basename "$NEWEST") ($(du -h "$NEWEST" | cut -f1)), ${AGE_H}h old"

# Loud about staleness — a backup job that quietly stopped working looks
# identical to one that's fine until the day you need it.
if [ "$AGE_H" -gt 48 ]; then
  echo "WARNING: newest backup is ${AGE_H}h old — check the VPS cron (/var/log/si-backup.log)" >&2
  exit 2
fi
