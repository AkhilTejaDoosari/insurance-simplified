#!/usr/bin/env bash
# The steps of .github/workflows/engine-release.yml. Runs in GitHub Actions only; the logs are public.
#   release.sh ci               wait until CI has passed for this commit
#   release.sh publish <file>   push the scanned image, named by commit; prints its digest as output
#   release.sh deploy           wake the server, run deploy.sh on it, check /health from outside
# Env: GITHUB_SHA, GITHUB_OUTPUT; publish: IMAGE_SHA256; deploy: IMAGE_DIGEST, ENGINE_PUBLIC_HOST,
# ENGINE_WEB_URL. RELEASE_WAIT_SECONDS is the pause between looks (10).
set -euo pipefail

pause="${RELEASE_WAIT_SECONDS:-10}"
log=$(mktemp)
trap 'rm -f "$log"' EXIT
hide() { sed -E 's/[0-9]{12}\.dkr/<account>.dkr/g; s/(arn:aws:[a-z0-9-]*:[a-z0-9-]*:)[0-9]{12}/\1<account>/g'; }
fail() {
  echo "::error title=Engine release::$1"
  exit 1
}

[[ "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail "no commit"
tag="${GITHUB_SHA:0:12}"
name=insurance-app-engine

digest_of() {
  aws ecr describe-images --repository-name "$name" --image-ids "imageTag=$tag" --query 'imageDetails[0].imageDigest' --output text 2>"$log"
}

case "${1:-}" in
  ci)
    # Three looks a minute at most; CI takes about 5 minutes.
    for _ in $(seq 1 120); do
      state=$(gh run list --workflow ci.yml --commit "$GITHUB_SHA" --event push --limit 1 \
        --json status,conclusion --jq '.[0] | "\(.status) \(.conclusion)"' 2>"$log") || state=unknown
      case "$state" in
        "completed success") echo "CI passed for $tag."; exit 0 ;;
        completed*) fail "CI did not pass for $tag: nothing is published" ;;
      esac
      sleep "$((pause * 2))"
    done
    fail "CI did not finish for $tag: nothing is published"
    ;;

  publish)
    file="${2:?usage: release.sh publish <file>}"
    [[ "${IMAGE_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || fail "no scanned image"
    [ "$(shasum -a 256 "$file" | cut -d' ' -f1)" = "$IMAGE_SHA256" ] || fail "this is not the image that was scanned"
    digest=$(digest_of) || digest=""
    if [[ "$digest" == sha256:* ]]; then
      echo "$tag is published already; a published version is never replaced."
    else
      docker load --quiet --input "$file" >"$log" 2>&1 || fail "could not load the image"
      account=$(aws sts get-caller-identity --query Account --output text 2>"$log") || fail "no AWS access"
      registry="$account.dkr.ecr.us-east-2.amazonaws.com"
      aws ecr get-login-password 2>"$log" | docker login --username AWS --password-stdin "$registry" >"$log" 2>&1 || fail "no access to the registry"
      docker tag "$name:scanned" "$registry/$name:$tag"
      docker push --quiet "$registry/$name:$tag" >"$log" 2>&1 || fail "could not publish the image"
      digest=$(digest_of) || digest=""
    fi
    [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "the published image has no digest"
    echo "Published $name:$tag"
    echo "digest=$digest" >>"$GITHUB_OUTPUT"
    ;;

  deploy)
    [[ "${IMAGE_DIGEST:-}" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "no published image"
    # Both end up in a command on the server: a plain host name and a plain https origin only.
    [[ "${ENGINE_PUBLIC_HOST:-}" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || fail "ENGINE_PUBLIC_HOST is not a host name"
    [[ "${ENGINE_WEB_URL:-}" =~ ^https://[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || fail "APP_BASE_URL is not an https origin"

    id=$(aws ec2 describe-instances --filters "Name=tag:Name,Values=$name" Name=instance-state-name,Values=pending,running,stopping,stopped \
      --query 'Reservations[].Instances[].InstanceId' --output text 2>"$log") || fail "could not look for the server"
    [[ "$id" =~ ^i-[0-9a-f]+$ ]] || fail "expected exactly one server"
    # A server that is just stopping can't be started yet, so ask again until it is.
    awake=""
    for _ in $(seq 1 30); do
      if aws ec2 start-instances --instance-ids "$id" >"$log" 2>&1; then
        online=$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$id" --query 'InstanceInformationList[0].PingStatus' --output text 2>"$log") || online=""
        if [ "$online" = Online ]; then awake=1; break; fi
      fi
      sleep "$pause"
    done
    [ -n "$awake" ] || fail "the server did not wake"
    echo "The server is awake."

    repo=/opt/insurance-app/repo
    commands=$(jq -cn --arg a "cloud-init status --wait >/dev/null || true" \
      --arg b "git -C $repo fetch --quiet origin main" \
      --arg c "git -C $repo checkout --quiet --detach $GITHUB_SHA" \
      --arg d "ENGINE_PUBLIC_HOST=$ENGINE_PUBLIC_HOST ENGINE_WEB_URL=$ENGINE_WEB_URL bash $repo/infra/engine-vps/deploy.sh $GITHUB_SHA $IMAGE_DIGEST" \
      '{commands: ["set -e", $a, $b, $c, $d], executionTimeout: ["2400"]}')
    run=$(aws ssm send-command --instance-ids "$id" --document-name AWS-RunShellScript --comment "deploy $tag" \
      --parameters "$commands" --query Command.CommandId --output text 2>"$log") || fail "could not start the deploy"
    state=Pending
    # deploy.sh may wait 10 minutes for a boot and 5 for a read, and then roll back.
    for _ in $(seq 1 250); do
      sleep "$pause"
      state=$(aws ssm get-command-invocation --command-id "$run" --instance-id "$id" --query Status --output text 2>"$log") || state=Pending
      case "$state" in Pending | InProgress | Delayed) ;; *) break ;; esac
    done
    # deploy.sh prints names and states only; nothing else from the server reaches the public log.
    aws ssm get-command-invocation --command-id "$run" --instance-id "$id" \
      --query '[StandardOutputContent, StandardErrorContent]' --output text 2>"$log" | grep -oE 'deploy: .*' | hide || true
    [ "$state" = Success ] || fail "the deploy ended as $state; deploy.sh brings the previous version back"

    for _ in $(seq 1 18); do # the first certificate can take a minute or two
      if curl -fsS --max-time 10 -o /dev/null "https://$ENGINE_PUBLIC_HOST/health" 2>"$log"; then
        echo "Live: $tag answers over HTTPS."
        exit 0
      fi
      sleep "$pause"
    done
    fail "$tag runs, but does not answer over HTTPS: check that the domain points at the fixed address"
    ;;

  *)
    echo "usage: release.sh ci | publish <file> | deploy" >&2
    exit 2
    ;;
esac
