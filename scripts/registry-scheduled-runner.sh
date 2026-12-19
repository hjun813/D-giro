#!/usr/bin/env bash
# One guarded invocation. This wrapper does not authorize or switch on LIVE.
set -euo pipefail
umask 077

if (( $# != 0 )); then
  printf '%s\n' 'registry_runner result=unexpected_arguments' >&2
  exit 64
fi
root="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
entry="$root/scripts/registry-iros-authorized.ts"
mode="${REGISTRY_IROS_RUN_MODE:-preflight}"
case "$mode" in
  preflight|tick) ;;
  *) printf '%s\n' 'registry_runner result=invalid_mode' >&2; exit 64 ;;
esac
if [[ ! -r "$entry" ]]; then
  printf '%s\n' 'registry_runner result=authorized_entry_missing' >&2
  exit 78
fi

max_seconds="${REGISTRY_IROS_RUN_TIMEOUT_SECONDS:-300}"
if [[ ! "$max_seconds" =~ ^[0-9]{2,3}$ ]] ||
   (( 10#$max_seconds < 30 || 10#$max_seconds > 840 )); then
  printf '%s\n' 'registry_runner result=invalid_timeout' >&2
  exit 64
fi

if [[ "$mode" == preflight ]]; then
  # No runner state is created for a preflight. The CLI itself guarantees no
  # browser launch or remote request in this mode.
  exec timeout --kill-after=10s "${max_seconds}s" node --experimental-strip-types "$entry" preflight
fi

read -r slot_date weekday local_hhmm < <(TZ=Asia/Seoul date '+%F %u %H%M')
if [[ ! "$slot_date" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ||
      ! "$weekday" =~ ^[1-7]$ || ! "$local_hhmm" =~ ^[0-9]{4}$ ]]; then
  printf '%s\n' 'registry_runner result=invalid_clock' >&2
  exit 78
fi
# Bound late starts so a missed job is not replayed in the middle of the day.
if (( weekday > 5 || 10#$local_hhmm < 1830 || 10#$local_hhmm > 1844 )); then
  printf '%s\n' 'registry_runner result=outside_weekday_kst_window'
  exit 0
fi
case ",${REGISTRY_COLLECTION_HOLIDAYS:-}," in
  *",$slot_date,"*) printf '%s\n' 'registry_runner result=holiday_skipped'; exit 0 ;;
esac

state="${REGISTRY_IROS_RUN_STATE_DIR:-}"
# Mount a single owner-only persistent directory. Never proceed without it:
# a fresh container filesystem would forget that today's job already ran.
if [[ "$state" != /* || ! -d "$state" || -L "$state" ]] ||
   [[ "$(stat -c '%u:%a' -- "$state")" != "$(id -u):700" ]]; then
  printf '%s\n' 'registry_runner result=private_state_directory_required' >&2
  exit 78
fi

exec 9>"$state/runner.lock"
if ! flock -n 9; then
  printf '%s\n' 'registry_runner result=another_attempt_in_progress'
  exit 0
fi

marker="$state/$slot_date.attempt"
if [[ -e "$marker" || -L "$marker" ]]; then
  printf '%s\n' 'registry_runner result=already_attempted_today'
  exit 0
fi

# Refuse to consume the daily marker for an invalid pilot document, local
# session file, or DB configuration. The CLI preflight performs no networking.
if ! timeout --kill-after=10s "${max_seconds}s" node --experimental-strip-types "$entry" preflight >/dev/null 2>&1; then
  printf '%s\n' 'registry_runner result=pilot_preflight_failed' >&2
  exit 78
fi

# A crash/timeout after claiming the slot is deliberately not retried; we may
# already have queried IROS before the process was interrupted.
printf '%s\n' 'started' >"$marker"
result=0
timeout --kill-after=10s "${max_seconds}s" node --experimental-strip-types "$entry" tick || result=$?
if (( result == 0 )); then
  printf '%s\n' 'ok' >"$marker"
  printf '%s\n' 'registry_runner result=complete'
else
  printf '%s\n' 'failed' >"$marker"
  printf 'registry_runner result=terminated exit_code=%d\n' "$result" >&2
fi
exit "$result"
