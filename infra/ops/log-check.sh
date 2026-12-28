#!/usr/bin/env bash
# Line 12 of the live-site checklist (specs/002-aws-launch/quickstart.md): the last day's logs hold
# none of the given words, such as an uploaded file's name or a sentence of its PDF.
#   AWS_PROFILE=... log-check.sh "words" ["more words" ...]
# `aws-view` may not read logs, so the owner runs it. Prints a count per log, never a log line.
# One hit, or one log that can't be read = exit 1.
set -uo pipefail
[ $# -gt 0 ] || { echo "give the words to look for"; exit 2; }
region=us-east-2
since=$((($(date +%s) - 86400) * 1000))
bad=0
groups=$(aws logs describe-log-groups --region "$region" --query 'logGroups[].logGroupName' --output text | tr '\t' '\n' |
  grep -E '^/(insurance-app|aws/amplifygen3/insurance-simplified)/')
[ -n "$groups" ] || { echo "FAIL     no logs found"; exit 1; }
for group in $groups; do
  for words in "$@"; do
    if ! ids=$(aws logs filter-log-events --region "$region" --log-group-name "$group" --start-time "$since" \
      --filter-pattern "\"$words\"" --query 'events[].eventId' --output text 2>/dev/null); then
      echo "FAIL     $group: can't be read"; bad=1; continue
    fi
    hits=$(printf '%s' "$ids" | tr '\t' '\n' | grep -vc '^None$' || true)
    if [ "$hits" = 0 ]; then echo "PASS     $group: nothing"; else echo "FAIL     $group: $hits lines"; bad=1; fi
  done
done
exit "$bad"
