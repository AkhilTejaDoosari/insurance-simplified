#!/usr/bin/env bash
# The steps of .github/workflows/web-release.yml. Runs in GitHub Actions only; the logs are public.
#   web-release.sh cli               install the pinned AWS CLI, its signature checked
#   web-release.sh unpack <file>     put the built site in place, if it is the one that was built
#   web-release.sh app               make the Amplify app and its database, the first time only
#   web-release.sh settings          the site's settings, secrets, permission mode and logs
#   web-release.sh deploy            publish, check the site, go back if the check fails
#   web-release.sh timer             AWS calls the hourly deletion on this site (D-151)
#   web-release.sh resume            wake a database that AWS paused
# Env: AWS_ACCOUNT_ID; unpack: SITE_SHA256; settings: ENGINE_PUBLIC_HOST and the three WEB_SECRETS;
# deploy and timer: CRON_SECRET. WEB_RELEASE_WAIT_SECONDS is the pause between looks (10).
#
# Why the app is not made with "aws amplifygen3 create": that command makes two roles with nearly full
# power over the account. Here the site gets insurance-app-web, which Terraform made.
set -euo pipefail

app=insurance-simplified
stage=production
CLI_VERSION=2.44.6 # amplifygen3 needs 2.43 or newer; GitHub's runners had 2.42 (2026-12-26)
CLI_SIGNER=FB5DB77FD5C118B80511ADA8A6310ACC4672475C # fingerprint of the public key in aws-cli.pub.asc, not a secret
WEB_SECRETS="ENGINE_SERVICE_TOKEN CRON_SECRET OPS_COUNTER_KEY_SALT"

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
web="${WEB_DIR:-$here/../../web}" # amplify.jsonc and migrations/ are read from here
pause="${WEB_RELEASE_WAIT_SECONDS:-10}"
log=$(mktemp)
work=$(mktemp -d)
trap 'rm -rf "$log" "$work"' EXIT
export AWS_PAGER="" AWS_REGION=us-east-2 AWS_AMPLIFY_TELEMETRY=0 CI=true

fail() {
  echo "::error title=Website release::$1"
  exit 1
}
site_host() {
  local h
  h=$(amplify env get --env "$stage" --output json 2>"$log" | jq -r '.Url // ""') || h=""
  h="${h#https://}"
  h="${h%/}"
  [[ "$h" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || fail "AWS named no address for the site"
  echo "$h"
}
# Only AWS's error code reaches the public log, never its message (it can name the account).
why() { grep -oE '\(([A-Za-z]+(Exception|Denied|Error|Validation))\)' "$log" | head -1 || true; }
amplify() { (cd "$web" && aws amplifygen3 "$@"); }
need_account() { [[ "${AWS_ACCOUNT_ID:-}" =~ ^[0-9]{12}$ ]] || fail "AWS_ACCOUNT_ID is not 12 digits"; }

case "${1:-}" in
  cli)
    base="https://awscli.amazonaws.com/awscli-exe-linux-x86_64-$CLI_VERSION.zip"
    curl -fsS --proto '=https' --max-time 300 -o "$work/cli.zip" "$base" 2>"$log" || fail "could not fetch the AWS CLI"
    curl -fsS --proto '=https' --max-time 60 -o "$work/cli.zip.sig" "$base.sig" 2>"$log" || fail "could not fetch the AWS CLI's signature"
    mkdir -m 700 "$work/gpg"
    export GNUPGHOME="$work/gpg"
    gpg --batch --quiet --import "$here/aws-cli.pub.asc" 2>"$log" || fail "could not read Amazon's public key"
    signed=$(gpg --batch --status-fd 1 --verify "$work/cli.zip.sig" "$work/cli.zip" 2>"$log") || fail "the AWS CLI is not signed by Amazon"
    grep -qE "^\[GNUPG:\] VALIDSIG .*\b$CLI_SIGNER\$" <<<"$signed" || fail "the AWS CLI is not signed by Amazon"
    unzip -q "$work/cli.zip" -d "$work" || fail "could not unpack the AWS CLI"
    "$work/aws/install" --install-dir "${RUNNER_TEMP:?}/aws-cli" --bin-dir "$RUNNER_TEMP/aws-bin" >"$log" 2>&1 || fail "could not install the AWS CLI"
    echo "$RUNNER_TEMP/aws-bin" >>"${GITHUB_PATH:?}"
    echo "AWS CLI $CLI_VERSION, signed by Amazon."
    ;;

  unpack)
    file="${2:?usage: web-release.sh unpack <file>}"
    [[ "${SITE_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || fail "no built site"
    [ "$(shasum -a 256 "$file" | cut -d' ' -f1)" = "$SITE_SHA256" ] || fail "this is not the site that was built and tested"
    tar -xzf "$file" -C "$web"
    [ -f "$web/.amplify/deployment-manifest.json" ] || fail "the built site is incomplete"
    ;;

  app)
    need_account
    if amplify app get --output json >"$work/app.json" 2>"$log"; then
      echo "The app exists already."
    elif grep -q "not found" "$log"; then
      role="arn:aws:iam::$AWS_ACCOUNT_ID:role/insurance-app-web"
      # AWS always makes a preview environment too. Nothing is ever deployed there: the release role may
      # not. Full mode for production: AWS's default would keep the site from S3 and the engine's server.
      jq -n --arg app "$app" --arg role "$role" '{
        AppName: $app,
        Web: {BuildConfig: {InstallCommand: "npm ci", BuildCommand: "npx --no-install adapter-nextjs build", OutputDirectory: ".amplify"}},
        Backend: {MigrationsDirectory: "migrations"},
        DefaultEnvironmentsConfiguration: [
          {EnvironmentType: "PRODUCTION", EnvironmentPermissionsConfig: {ExecutionRoleArn: $role, PermissionMode: "FULL"},
           Backend: {Database: {MaxBackendCapacityUnits: 1, BackupRetentionDays: 1}}},
          {EnvironmentType: "PREVIEW", EnvironmentPermissionsConfig: {ExecutionRoleArn: $role, PermissionMode: "SCOPED"},
           Backend: {Database: {MaxBackendCapacityUnits: 1, BackupRetentionDays: 1}}}
        ]}' >"$work/create.json"
      # The short-lived access goes to curl on stdin, never on a command line.
      code=$(printf 'user = "%s:%s"\nheader = "x-amz-security-token: %s"\n' \
        "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}" "${AWS_SESSION_TOKEN:?}" |
        curl --silent --proto '=https' --max-time 60 --config - --aws-sigv4 "aws:amz:$AWS_REGION:amplifygen3" \
          --header 'content-type: application/json' --data-binary "@$work/create.json" \
          --output "$log" --write-out '%{http_code}' "https://amplifygen3.$AWS_REGION.api.aws/apps") || code=000
      [ "$code" = 200 ] || fail "could not make the app (HTTP $code)"
      echo "Made the app $app."
    else
      fail "could not look for the app $(why)"
    fi
    status=""
    for _ in $(seq 1 60); do # a new database takes some minutes
      status=$(amplify app get --output json 2>"$log" | jq -r '.Backend.Status // "NONE"') || status=unknown
      case "$status" in
        READY) echo "Its database is ready."; exit 0 ;;
        PAUSED) fail "AWS has paused the database: run this workflow with mode resume" ;;
        NONE) fail "the app has no database" ;;
      esac
      sleep "$pause"
    done
    fail "the database is not ready ($status)"
    ;;

  settings)
    need_account
    [[ "${ENGINE_PUBLIC_HOST:-}" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || fail "ENGINE_PUBLIC_HOST is not a host name"
    for name in $WEB_SECRETS; do
      # A short or many-line value is a paste gone wrong.
      [[ "${!name:-}" =~ ^[^[:space:]]{16,}$ ]] || fail "the GitHub secret $name is missing, shorter than 16 characters or holds a space"
    done
    grep -E '^[A-Z][A-Z0-9_]*=' "$here/web.settings" >"$work/plain"
    printf 'S3_BUCKET=insurance-app-uploads-%s\nENGINE_URL=https://%s\n' "$AWS_ACCOUNT_ID" "$ENGINE_PUBLIC_HOST" >>"$work/plain"

    # A name set by hand would stay for ever and nobody would see it here.
    present=$(amplify var list --env "$stage" --output json 2>"$log" | jq -r '.Variables[].Key') || fail "could not read the setting names $(why)"
    wanted=$( (cut -d= -f1 "$work/plain"; tr ' ' '\n' <<<"$WEB_SECRETS") | sort)
    extra=$(sort <<<"$present" | comm -23 - <(echo "$wanted") | grep . | paste -sd' ' -) || extra=""
    [ -z "$extra" ] || fail "set in Amplify but not in infra/ops/web.settings: $extra"

    while IFS='=' read -r name value; do
      amplify var set "$name" "$value" --env "$stage" </dev/null >"$log" 2>&1 || fail "could not set $name $(why)"
    done <"$work/plain"
    for name in $WEB_SECRETS; do
      printf %s "${!name}" | amplify var set "$name" --secret --env "$stage" >"$log" 2>&1 || fail "could not set $name $(why)"
    done
    amplify env edit --env "$stage" --role-arn "arn:aws:iam::$AWS_ACCOUNT_ID:role/insurance-app-web" \
      --role-permissions-mode full >"$log" 2>&1 || fail "could not set the site's role $(why)"
    # AWS would keep visitors' IP addresses in its access logs by default. Ours stay off.
    amplify logs-config edit --env "$stage" --access-log-cwl-sampling-rate 0 --access-log-s3-sampling-rate 0 >"$log" 2>&1 ||
      fail "could not turn the access logs off $(why)"
    echo "Set: $(paste -sd' ' - <<<"$wanted"). Access logs are off."
    ;;

  deploy)
    [ -n "${CRON_SECRET:-}" ] || fail "no CRON_SECRET"
    [ -f "$web/.amplify/deployment-manifest.json" ] || fail "no built site"
    before=$(amplify env get --env "$stage" --output json 2>"$log" | jq -r '.ActiveDeployment.DeploymentId // ""') || before=""
    amplify deploy --env "$stage" --prebuilt --output json >"$work/deploy.json" 2>"$log" ||
      fail "the deployment did not succeed $(why); the site stays on its last version"
    # Changes to tables that are applied stay, whatever happens next: a rollback moves only the site.
    id=$(jq -r '.DeploymentId // ""' "$work/deploy.json") || id=""
    [[ "$id" =~ ^[a-z0-9]{10}$ ]] || fail "AWS named no deployment"
    host=$(site_host) || { echo "$host"; exit 1; }
    echo "Deployed $id: https://$host"

    # What the server prints is kept 14 days (AWS's default is for ever), like the engine's logs.
    group="/aws/amplifygen3/$app/$stage/runtime-logs.local"
    aws logs create-log-group --log-group-name "$group" >"$log" 2>&1 || grep -q ResourceAlreadyExists "$log" || fail "could not find the site's log $(why)"
    for g in $(aws logs describe-log-groups --log-group-name-prefix "/aws/amplifygen3/$app/" --query 'logGroups[].logGroupName' --output text 2>"$log"); do
      aws logs put-retention-policy --log-group-name "$g" --retention-in-days 14 >"$log" 2>&1 || fail "could not limit the site's log to 14 days $(why)"
    done

    # The page, the files' store through the site's own role, and the database, which may need to wake.
    # The engine is released on its own, so its state is shown and never undoes a website release.
    good=""
    for _ in $(seq 1 18); do
      sleep "$pause"
      page=$(curl -s --proto '=https' --max-time 20 -o /dev/null -w '%{http_code}' "https://$host/" 2>/dev/null) || page=000
      ready=$(curl -s --proto '=https' --max-time 20 "https://$host/api/ready" 2>/dev/null | jq -r '.checks | "\(.database) \(.storage) \(.engine)"' 2>/dev/null) || ready=""
      read -r database storage engine <<<"${ready:-none none none}"
      # 200 or 409: the site read its database (409 = there is a warning, sent by the hourly job).
      answer=$(printf 'Authorization: Bearer %s\n' "$CRON_SECRET" |
        curl -s --proto '=https' --max-time 60 -X POST --header @- -o /dev/null -w '%{http_code}' "https://$host/api/internal/alerts" 2>/dev/null) || answer=000
      if [ "$page" = 200 ] && [ "$database" = checked_hourly ] && [ "$storage" = reachable ] && [[ "$answer" =~ ^(200|409)$ ]]; then
        good=1
        break
      fi
    done
    echo "Page $page, files ${storage:-none}, database answer $answer, engine ${engine:-none}."
    if [ -z "$good" ]; then
      if [[ "$before" =~ ^[a-z0-9]{10}$ ]] && [ "$before" != "$id" ]; then
        amplify rollback --env "$stage" --id "$id" >"$log" 2>&1 || fail "the new version fails its check, and going back failed too $(why)"
        fail "the new version fails its check; the site is back on $before"
      fi
      fail "the first version fails its check; there is no older one to go back to"
    fi
    [ "${APP_BASE_URL:-}" = "https://$host" ] ||
      echo "::notice title=New address::https://$host is not the GitHub variable APP_BASE_URL yet: specs/002-aws-launch/runbook.md step 5."
    echo "Live: https://$host"
    ;;

  timer)
    need_account
    [[ "${CRON_SECRET:-}" =~ ^[^[:space:]]{16,}$ ]] || fail "the GitHub secret CRON_SECRET is missing, shorter than 16 characters or holds a space"
    host=$(site_host) || { echo "$host"; exit 1; }
    timer=insurance-app-hourly
    # The password is stored once. AWS changes a stored one only for somebody who may read it, and this role
    # may not (first seen in run 52161500559). A new CRON_SECRET: docs/operations.md, "The schedule".
    if connection=$(aws events describe-connection --name "$timer" --query ConnectionArn --output text 2>"$log"); then
      echo "The timer keeps the password it has."
    else
      grep -q ResourceNotFound "$log" || fail "could not look for the timer $(why)"
      # It goes to AWS in a file, never on a command line; AWS keeps it in Secrets Manager.
      (umask 077; jq -n --arg name "$timer" '{Name: $name, AuthorizationType: "API_KEY",
        AuthParameters: {ApiKeyAuthParameters: {ApiKeyName: "Authorization", ApiKeyValue: ("Bearer " + env.CRON_SECRET)}}}' >"$work/connection.json")
      connection=$(aws events create-connection --cli-input-json "file://$work/connection.json" --query ConnectionArn --output text 2>"$log") ||
        fail "could not store the timer's password $(why)"
    fi
    state=""
    for _ in $(seq 1 30); do
      state=$(aws events describe-connection --name "$timer" --query ConnectionState --output text 2>"$log") || state=unknown
      [ "$state" != AUTHORIZED ] || break
      sleep "$pause"
    done
    [ "$state" = AUTHORIZED ] || fail "the timer's password is not ready ($state)"
    verb=update
    aws events describe-api-destination --name "$timer" >"$log" 2>&1 || { grep -q ResourceNotFound "$log" || fail "could not look for the timer's address $(why)"; verb=create; }
    destination=$(aws events "$verb-api-destination" --name "$timer" --connection-arn "$connection" --http-method POST \
      --invocation-endpoint "https://$host/api/internal/expire-sessions" --invocation-rate-limit-per-second 1 \
      --query ApiDestinationArn --output text 2>"$log") || fail "could not set the timer's address $(why)"
    # AWS waits 5 seconds for an answer. The first call may only wake the database; the tries after it delete.
    jq -n --arg to "$destination" --arg role "arn:aws:iam::$AWS_ACCOUNT_ID:role/insurance-boot-timer" \
      '[{Id: "sweep", Arn: $to, RoleArn: $role, Input: "{}", RetryPolicy: {MaximumRetryAttempts: 5, MaximumEventAgeInSeconds: 1800}}]' >"$work/targets.json"
    aws events put-rule --name "$timer" --schedule-expression "cron(17 * * * ? *)" --state ENABLED >"$log" 2>&1 || fail "could not set the timer $(why)"
    missed=$(aws events put-targets --rule "$timer" --targets "file://$work/targets.json" --query FailedEntryCount --output text 2>"$log") ||
      fail "could not point the timer at the site $(why)"
    [ "$missed" = 0 ] || fail "could not point the timer at the site"
    echo "AWS runs the deletion every hour, at minute 17."
    ;;

  resume)
    amplify backend resume >"$log" 2>&1 || fail "could not wake the database $(why)"
    echo "AWS is waking the database."
    ;;

  *)
    echo "usage: web-release.sh cli | unpack <file> | app | settings | deploy | timer | resume" >&2
    exit 2
    ;;
esac
