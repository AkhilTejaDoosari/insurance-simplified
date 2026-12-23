"""Print this UTC month's AI spend in USD, one number, for the dashboard (002 T019).

    python -m app.recovery.month_spend

infra/engine-vps/idle-stop.sh runs it in the engine container and logs the number. It reads the
ledger the caps use, so the page and the cap never disagree. Prints nothing without a ledger."""

import os
import sys

from app.recovery.budget import SpendLedger


def main() -> int:
    path = os.environ.get("ENGINE_SPEND_LEDGER", "").strip()
    if not path:
        return 1
    # the cap here is only a required argument: nothing is reserved
    print(f"{SpendLedger(path, 1.0, daily=True).month_usd():.6f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
