"""The metric line (002 data-model.md, MetricLine): numbers for the dashboard and alarms.

One JSON object per line on stdout, with exactly the fields below. No id, name, text or
address: a new field needs a change of the data model first.
"""

import json
import math
import sys
from typing import Literal

FIELDS = ("metric", "route", "status", "duration_ms", "cost_usd", "count")
UNMATCHED = "unmatched"  # a path no route has: the path itself is visitor input
WORKER = "worker"  # a document read by the background worker, which has no route


def _amount(value: float) -> float:
    return round(value, 6) if math.isfinite(value) and value > 0 else 0.0


def write_metric(
    metric: Literal["request", "document"],
    *,
    route: str,
    status: int,
    duration_ms: float,
    cost_usd: float = 0.0,
) -> None:
    """``route`` is a route template or a fixed word above, never a filled-in path."""
    values = (
        metric,
        route,
        min(max(status, 100), 599),
        round(_amount(duration_ms), 1),
        _amount(cost_usd),
        1,
    )
    # one write call, so lines of parallel requests never mix; independent of the log level
    sys.stdout.write(json.dumps(dict(zip(FIELDS, values, strict=True))) + "\n")
    sys.stdout.flush()
