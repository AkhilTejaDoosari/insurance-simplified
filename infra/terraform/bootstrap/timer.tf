# The hourly deletion's clock (D-151): an EventBridge rule calls the website's sweep once an hour. GitHub's
# schedule really starts every 4 to 8 hours, so it stays only as the second net. The rule, the address and
# the password are set by the approved website release (infra/ops/web-release.sh timer), so the password
# never reaches Terraform's state. Here: the two roles AWS needs for it.

# AWS keeps the password for the call in Secrets Manager through this role of its own.
resource "aws_iam_service_linked_role" "api_destinations" {
  aws_service_name = "apidestinations.events.amazonaws.com"
}

# What the rule may do: call that one address, nothing else.
resource "aws_iam_role" "timer" {
  name = "insurance-boot-timer"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:events:us-east-2:${local.account_id}:rule/insurance-app-hourly" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "timer" {
  name = "permissions"
  role = aws_iam_role.timer.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "CallTheSweep"
      Effect   = "Allow"
      Action   = "events:InvokeApiDestination"
      Resource = "arn:aws:events:us-east-2:${local.account_id}:api-destination/insurance-app-hourly/*"
    }]
  })
}
