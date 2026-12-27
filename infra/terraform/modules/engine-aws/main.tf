# The engine's server and everything it stands on (002 T007). One small EC2 server that is off until
# a visitor needs it. Ports 443 and 80 only, no SSH: admin access is AWS's Session Manager.
# Everything here can be removed by one command and built again (research.md §9).

terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

# --- network: one public subnet; no NAT gateway, ever (FR-003) ---

resource "aws_vpc" "main" {
  cidr_block = "10.20.0.0/24"
  tags       = { Name = "insurance-app" }
}

resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.20.0.0/26"
  tags       = { Name = "insurance-app-public" }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "insurance-app" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "insurance-app-public" }

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "engine" {
  name        = "insurance-app-engine"
  description = "HTTPS, and HTTP only to redirect to it"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "insurance-app-engine" }
}

resource "aws_vpc_security_group_ingress_rule" "web" {
  for_each = { https = 443, http = 80 }

  security_group_id = aws_security_group.engine.id
  description       = each.key
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = each.value
  to_port           = each.value
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.engine.id
  description       = "The engine calls the web app, AWS and the AI providers"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

# --- what the server may do: read its three keys, pull images, write logs, admin session ---

resource "aws_iam_role" "engine" {
  name                 = "insurance-app-engine"
  permissions_boundary = var.boundary_arn

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "engine" {
  name = "permissions"
  role = aws_iam_role.engine.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadItsKeys"
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:GetParameters"]
        Resource = "arn:aws:ssm:us-east-2:${var.account_id}:parameter/insurance-app/*"
      },
      {
        # Only these three values, only through Parameter Store, which names the parameter in every
        # request to KMS. The key itself is AWS's own (aws/ssm); its id is not known before first use.
        Sid      = "DecryptThem"
        Effect   = "Allow"
        Action   = "kms:Decrypt"
        Resource = "arn:aws:kms:us-east-2:${var.account_id}:key/*"
        Condition = {
          StringEquals = {
            "kms:ViaService" = "ssm.us-east-2.amazonaws.com"
            "kms:EncryptionContext:PARAMETER_ARN" = [
              for name in ["ENGINE_SERVICE_TOKEN", "ENGINE_ANTHROPIC_API_KEY", "ENGINE_GEMINI_PAID_API_KEY"] :
              "arn:aws:ssm:us-east-2:${var.account_id}:parameter/insurance-app/${name}"
            ]
          }
        }
      },
      {
        Sid    = "AdminSession"
        Effect = "Allow"
        Action = [
          "ssm:UpdateInstanceInformation",
          "ssmmessages:CreateControlChannel",
          "ssmmessages:CreateDataChannel",
          "ssmmessages:OpenControlChannel",
          "ssmmessages:OpenDataChannel",
          "ec2messages:*",
        ]
        Resource = "*"
      },
      { Sid = "RegistryLogin", Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      {
        Sid      = "PullImages"
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
        Resource = aws_ecr_repository.engine.arn
      },
      {
        Sid      = "WriteLogs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:DescribeLogStreams", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:us-east-2:${var.account_id}:log-group:/insurance-app/*"
      },
    ]
  })
}

resource "aws_iam_instance_profile" "engine" {
  name = "insurance-app-engine"
  role = aws_iam_role.engine.name
}

# --- the server ---

data "aws_ssm_parameter" "image" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

resource "aws_instance" "engine" {
  ami                                  = data.aws_ssm_parameter.image.insecure_value
  instance_type                        = "t3.medium"
  subnet_id                            = aws_subnet.public.id
  vpc_security_group_ids               = [aws_security_group.engine.id]
  iam_instance_profile                 = aws_iam_instance_profile.engine.name
  associate_public_ip_address          = true   # the first start needs the internet before the fixed address is attached
  instance_initiated_shutdown_behavior = "stop" # idle-stop.sh shuts it down from inside: stop, never delete
  user_data                            = templatefile("${path.module}/first-boot.sh.tftpl", { repository = var.github_repository })

  # The website's role, the $14 stop, the release and infra.sh all find the server by this name.
  tags        = { Name = "insurance-app-engine" }
  volume_tags = { Name = "insurance-app-engine" }

  credit_specification {
    cpu_credits = "standard" # "unlimited" would bill extra for long heavy work
  }

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1 # the server itself only: a container that reads a visitor's PDF never gets its role
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = 20
    encrypted             = true
    delete_on_termination = true
  }

  lifecycle {
    # A newer Amazon Linux image or first-boot text must not replace the server and its spending
    # records. deploy.sh keeps the server's own files current; a rebuild picks up the rest.
    ignore_changes = [ami, user_data, associate_public_ip_address]
  }

  depends_on = [aws_iam_role_policy.engine, aws_route_table_association.public]
}

resource "aws_eip" "engine" {
  domain = "vpc"
  tags   = { Name = "insurance-app-engine" }

  depends_on = [aws_internet_gateway.main]
}

resource "aws_eip_association" "engine" {
  instance_id   = aws_instance.engine.id
  allocation_id = aws_eip.engine.id
}

# --- images: named by commit, never overwritten, the last 3 kept ---

resource "aws_ecr_repository" "engine" {
  name                 = "insurance-app-engine"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true # images can be built again from the commit
}

resource "aws_ecr_lifecycle_policy" "engine" {
  repository = aws_ecr_repository.engine.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 3 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 3 }
      action       = { type = "expire" }
    }]
  })
}

# --- $14: stop this server (the other half, no more wakes, is in uploads-s3 beside the web role) ---

resource "aws_budgets_budget_action" "stop_server" {
  budget_name        = var.budget.name
  action_type        = "RUN_SSM_DOCUMENTS"
  approval_model     = "AUTOMATIC"
  notification_type  = "ACTUAL"
  execution_role_arn = var.budget.stop_role_arn

  action_threshold {
    action_threshold_type  = "ABSOLUTE_VALUE"
    action_threshold_value = var.budget.stop_at_usd
  }

  definition {
    ssm_action_definition {
      action_sub_type = "STOP_EC2_INSTANCES"
      instance_ids    = [aws_instance.engine.id]
      region          = "us-east-2"
    }
  }

  subscriber {
    address           = var.budget.email
    subscription_type = "EMAIL"
  }
}
