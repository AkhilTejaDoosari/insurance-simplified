# The $14 stop: what it is ALLOWED to do lives here, out of the main stack's reach. The two budget
# actions themselves are in the main stack (T012 no more wakes, T007 stop the server), because an
# action must name the exact role and server, which do not exist yet at bootstrap.

resource "aws_iam_policy" "no_wake" {
  name        = "insurance-boot-no-wake"
  description = "Attached to the web app's role at 14 USD, or by the stop run: the server cannot be started"

  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Sid = "NoWake", Effect = "Deny", Action = "ec2:StartInstances", Resource = "*" }]
  })
}

resource "aws_iam_role" "budget_stop" {
  name = "insurance-boot-budget-stop"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "budgets.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "budget_stop" {
  name = "permissions"
  role = aws_iam_role.budget_stop.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "NoWakeOnTheWebRole"
        Effect    = "Allow"
        Action    = ["iam:AttachRolePolicy", "iam:DetachRolePolicy"]
        Resource  = "arn:aws:iam::${local.account_id}:role/insurance-app-web"
        Condition = { ArnEquals = { "iam:PolicyARN" = aws_iam_policy.no_wake.arn } }
      },
      {
        Sid       = "StopTheEngine"
        Effect    = "Allow"
        Action    = "ec2:StopInstances"
        Resource  = "arn:aws:ec2:us-east-2:${local.account_id}:instance/*"
        Condition = { StringEquals = { "aws:ResourceTag/Name" = "insurance-app-engine" } }
      },
      { Sid = "SeeIt", Effect = "Allow", Action = ["ec2:DescribeInstances", "ec2:DescribeInstanceStatus"], Resource = "*" },
      { Sid = "RunTheStop", Effect = "Allow", Action = "ssm:StartAutomationExecution", Resource = "*",
      Condition = { StringEquals = { "aws:RequestedRegion" = "us-east-2" } } },
    ]
  })
}
