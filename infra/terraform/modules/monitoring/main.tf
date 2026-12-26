# Logs, numbers, one dashboard and the emails (002 T019; specs/002-aws-launch/contracts/alerts.md).
# The engine writes lines of numbers only (engine/app/core/metrics.py); the filters below count them.
# Kept inside the free allowance: 6 of 10 custom metrics, 4 of 10 alarm metrics, 1 of 3 dashboards.

terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

locals {
  region = "us-east-2"
  space  = "insurance-app"
}

resource "aws_cloudwatch_log_group" "server" {
  for_each = toset(["engine", "worker", "caddy", "host"])

  name              = "/insurance-app/${each.key}"
  retention_in_days = 14 # FR-024
}

# --- log lines -> numbers ---

locals {
  filters = {
    requests      = { groups = ["engine"], pattern = "{ $.metric = \"request\" }", value = "1", metric = "Requests" }
    errors        = { groups = ["engine"], pattern = "{ ($.metric = \"request\") && ($.status >= 500) }", value = "1", metric = "ServerErrors" }
    duration      = { groups = ["engine"], pattern = "{ $.metric = \"request\" }", value = "$.duration_ms", metric = "DurationMs" }
    documents     = { groups = ["engine", "worker"], pattern = "{ $.metric = \"document\" }", value = "$.count", metric = "Documents" }
    document_cost = { groups = ["engine", "worker"], pattern = "{ $.metric = \"document\" }", value = "$.cost_usd", metric = "DocumentCostUsd" }
    ai_month      = { groups = ["host"], pattern = "{ $.metric = \"ai_month\" }", value = "$.usd", metric = "AiMonthUsd" }
  }

  filter_list = merge([for name, f in local.filters : { for g in f.groups : "${name}-${g}" => merge(f, { group = g }) }]...)
}

resource "aws_cloudwatch_log_metric_filter" "numbers" {
  for_each = local.filter_list

  name           = "insurance-app-${each.key}"
  log_group_name = aws_cloudwatch_log_group.server[each.value.group].name
  pattern        = each.value.pattern

  metric_transformation {
    name      = each.value.metric
    namespace = local.space
    value     = each.value.value
  }
}

# --- emails ---

resource "aws_sns_topic" "alerts" {
  name = "insurance-app-alerts"
}

# AWS sends one email to confirm this; no alarm arrives before the owner has clicked it.
resource "aws_sns_topic_subscription" "owner" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "insurance-app-errors"
  alarm_description   = "More than 5% of requests failed for 5 minutes (at least 20 requests)"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 5
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]

  metric_query {
    id          = "rate"
    expression  = "IF(requests >= 20, 100 * FILL(errors, 0) / requests, 0)"
    label       = "Error rate, percent"
    return_data = true
  }

  metric_query {
    id = "requests"

    metric {
      namespace   = local.space
      metric_name = "Requests"
      period      = 300
      stat        = "Sum"
    }
  }

  metric_query {
    id = "errors"

    metric {
      namespace   = local.space
      metric_name = "ServerErrors"
      period      = 300
      stat        = "Sum"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "traffic" {
  alarm_name          = "insurance-app-traffic"
  alarm_description   = "More than 300 requests in 5 minutes"
  namespace           = local.space
  metric_name         = "Requests"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 300
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# A running server reports its CPU every 5 minutes and a stopped one never does, so counting the
# reports counts the hours: 72 of them are 6 hours. It does not depend on idle-stop.sh, which it checks.
resource "aws_cloudwatch_metric_alarm" "too_long" {
  alarm_name          = "insurance-app-server-on-too-long"
  alarm_description   = "The server ran 6 hours in one day"
  namespace           = "AWS/EC2"
  metric_name         = "CPUUtilization"
  dimensions          = { InstanceId = var.instance_id }
  statistic           = "SampleCount"
  period              = 86400
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 72
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# --- the one page (last 24 hours by default) ---

locals {
  metric = {
    requests  = [local.space, "Requests"]
    errors    = [local.space, "ServerErrors"]
    documents = [local.space, "Documents"]
    cost      = [local.space, "DocumentCostUsd"]
  }

  widgets = [
    { title = "Requests", stat = "Sum", metrics = [local.metric.requests] },
    { title = "Error rate, %", stat = "Sum", metrics = [
      [{ expression = "100 * FILL(errors, 0) / requests", label = "Error rate, %", id = "rate" }],
      concat(local.metric.requests, [{ id = "requests", visible = false }]),
      concat(local.metric.errors, [{ id = "errors", visible = false }]),
    ] },
    { title = "Response time, ms", stat = "p50", metrics = [
      [local.space, "DurationMs", { stat = "p50", label = "half are faster than" }],
      [local.space, "DurationMs", { stat = "p95", label = "95% are faster than" }],
    ] },
    { title = "Documents read", stat = "Sum", metrics = [local.metric.documents] },
    { title = "Cost per document, USD", stat = "Sum", metrics = [
      [{ expression = "cost / documents", label = "USD per document", id = "each" }],
      concat(local.metric.cost, [{ id = "cost", visible = false }]),
      concat(local.metric.documents, [{ id = "documents", visible = false }]),
    ] },
    { title = "AI spend this month, USD (cap 5)", stat = "Maximum", metrics = [[local.space, "AiMonthUsd"]] },
  ]
}

resource "aws_cloudwatch_dashboard" "main" {
  dashboard_name = "insurance-app-main" # the deployer role may only touch insurance-app-*

  dashboard_body = jsonencode({
    start = "-PT24H"
    widgets = [for i, w in local.widgets : {
      type   = "metric"
      x      = (i % 3) * 8
      y      = floor(i / 3) * 6
      width  = 8
      height = 6
      properties = {
        title   = w.title
        region  = local.region
        view    = "timeSeries"
        stat    = w.stat
        period  = 3600
        metrics = w.metrics
      }
    }]
  })
}
