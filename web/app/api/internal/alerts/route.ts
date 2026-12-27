// The hourly warnings of the site on AWS (D-149): how much of the AI budget is used, and whether the
// hidden-instruction check failed to run today (D-090), and whether the engine was asked to wake and
// never answered. GitHub can't read the AWS database (there is no
// key to give it), so the app reads its own counters and answers percentages and one count, never more.
// The numbers and limits are those of infra/ops/spend-alert.sh and instructions-alert.sh, which still
// watch the old site's Supabase database.
//
// Called by .github/workflows/expire-sessions.yml right after the sweep, so the sleeping database wakes
// once an hour. 200: nothing to warn about. 409: a warning, named in `alerts`. 503: not configured or
// the counters can't be read, which is a warning too. The job fails on anything but 200, and that
// e-mails the owner.
import { NextRequest, NextResponse } from "next/server";
import { errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { resolveCounterStore } from "@/app/lib/ops/counter-store";
import { wakeLeftUnanswered } from "@/app/lib/engine/wake";
import { cronSecretError } from "@/app/lib/ops/cron-secret";
import { unrunKey } from "@/app/lib/ops/instructions-alert";
import { monthSpendKey, spendCaps, spendKey } from "@/app/lib/ops/spend-cap";

export const dynamic = "force-dynamic";

const ALERT_PERCENT = 80;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = newRequestId();
  const denied = cronSecretError(request, process.env.CRON_SECRET, requestId, "Alerts not configured.");
  if (denied) return denied;
  const caps = spendCaps();
  const store = resolveCounterStore();
  if (typeof caps === "string" || !store) {
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, message: "Alerts not configured." });
  }
  try {
    const now = Date.now();
    const percent = (micro: number, usd: number) => Math.floor((micro / (usd * 1_000_000)) * 100);
    const dayPercent = percent(await store.read(spendKey(now)), caps.dayUsd);
    const monthPercent = percent(await store.read(monthSpendKey(now)), caps.monthUsd);
    const checksNotRun = await store.read(unrunKey(now));
    const alerts = [
      ...(dayPercent >= ALERT_PERCENT ? ["daily_spend"] : []),
      ...(monthPercent >= ALERT_PERCENT ? ["monthly_spend"] : []),
      ...(checksNotRun > 0 ? ["instructions_check_not_run"] : []),
      ...((await wakeLeftUnanswered(store, now)) ? ["engine_wake_failed"] : []),
    ];
    return NextResponse.json(
      { alerts, dayPercent, monthPercent, checksNotRun },
      { status: alerts.length ? 409 : 200, headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    logFailure(requestId, "ops.alerts", err);
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
  }
}
