// The reading engine's server sleeps when unused (002 US2). POST wakes it, for something a visitor
// asked for; GET only looks. Both answer { state } and nothing else: no id, address or error text
// (app/lib/engine/wake.ts). No session is needed: nothing stored is read. POST is rate limited in
// web/middleware.ts, and the server is started at most 40 times a day, 35 of them for one visitor (8 after the test period, D-158).
import { after, NextResponse, type NextRequest } from "next/server";
import { noteWhenAwake, readEngineState, wakeEngine, type EngineState } from "@/app/lib/engine/wake";

export const dynamic = "force-dynamic";

const answer = (state: EngineState) => NextResponse.json({ state }, { headers: { "cache-control": "no-store" } });

export async function GET() {
  return answer(await readEngineState());
}

export async function POST(request: NextRequest) {
  const { state, started } = await wakeEngine(request.headers);
  if (started) after(() => noteWhenAwake());
  return answer(state);
}
