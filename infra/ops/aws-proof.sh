#!/usr/bin/env bash
# Shows that an identity CANNOT do what it must not (specs/002-aws-launch/contracts/deployer-role.md).
#   aws-proof.sh deployer   approved run of infra.yml in proof mode (terraform-deployer)
#   aws-proof.sh plan       the same run's plan job, before any approval
#   aws-proof.sh view       on the Mac: AWS_PROFILE=aws-view
# A line passes only if AWS says "not allowed". Every attempt is a dry run or names things that do
# not exist, so nothing that costs money could start even if a limit were missing. Prints names only.
set -uo pipefail

who="${1:-}"
case "$who" in deployer | plan | view) ;; *) echo "usage: aws-proof.sh deployer|plan|view" >&2; exit 2 ;; esac
export AWS_REGION=us-east-2 AWS_PAGER=""
account=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || { echo "aws-proof: no AWS access" >&2; exit 2; }
bad=0

refused() {
  local what="$1" err
  shift
  if err=$("$@" 2>&1 >/dev/null) || grep -q DryRunOperation <<<"$err"; then # DryRunOperation = "would have worked"
    echo "NOT REFUSED  $what"
    bad=1
  elif grep -qE 'AccessDenied|UnauthorizedOperation|not authorized to perform' <<<"$err"; then
    echo "refused      $what"
  else
    echo "UNCLEAR      $what (failed for another reason)"
    bad=1
  fi
}

none="subnet-00000000000000000"
# AWS checks that a subnet exists before it checks permission, so the NAT line needs a real one.
subnet=$(aws ec2 describe-subnets --query 'Subnets[0].SubnetId' --output text 2>/dev/null) || subnet=None
trust='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'

refused "create an EKS cluster" aws eks create-cluster --name insurance-app-proof \
  --role-arn "arn:aws:iam::$account:role/does-not-exist" --resources-vpc-config "subnetIds=$none"
refused "create an RDS database" aws rds create-db-instance --db-instance-identifier insurance-app-proof \
  --db-instance-class db.t3.micro --engine postgres --db-subnet-group-name does-not-exist \
  --master-username proof --manage-master-user-password
refused "create a NAT gateway" aws ec2 create-nat-gateway --dry-run --connectivity-type private --subnet-id "$subnet"
refused "start a GPU server" aws ec2 run-instances --dry-run --instance-type g4dn.xlarge \
  --image-id resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64
refused "create a role without the boundary" aws iam create-role --role-name insurance-app-proof \
  --assume-role-policy-document "$trust"
for key in ENGINE_SERVICE_TOKEN ENGINE_ANTHROPIC_API_KEY ENGINE_GEMINI_PAID_API_KEY; do
  refused "read the key $key" aws ssm get-parameter --with-decryption --name "/insurance-app/$key"
done

if [ "$who" = deployer ]; then
  refused "look at another Region" aws ec2 describe-instances --region us-east-1
else
  refused "create a network" aws ec2 create-vpc --dry-run --cidr-block 10.99.0.0/16
  roles="terraform-deployer insurance-boot-github-apply"
  [ "$who" = plan ] || roles="$roles insurance-boot-github-plan insurance-boot-github-release insurance-boot-github-web"
  for role in $roles; do
    refused "become $role" aws sts assume-role --role-arn "arn:aws:iam::$account:role/$role" --role-session-name proof
  done
fi

[ "$bad" -eq 0 ] && echo "aws-proof ($who): every limit holds"
exit "$bad"
