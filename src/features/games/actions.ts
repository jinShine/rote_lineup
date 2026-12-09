"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { UUID_RE } from "@/lib/validate";
import { canUseHalf, FORMATS, type PeriodMode, type Sport, type TeamCount } from "@/lib/game/formats";
import { pairingAt, recommendPeriods, TIME_RANGE } from "@/lib/game/periods";

export type GameSetupInput = {
  startsAt: string;
  venue: string;
  sport: Sport;
  periodMode: PeriodMode;
  format: number;
  teamCount: TeamCount;
  qmin: number;
  rental: number;
  brk: number;
};

const VENUE_MAX = 60;
const inRange = (v: number, r: { min: number; max: number }) => Number.isInteger(v) && v >= r.min && v <= r.max;

// 쿼터 수 n은 클라이언트 값을 믿지 않고 여기서 다시 계산한다
export async function createGame(teamId: string, input: GameSetupInput): Promise<ActionResult<{ gameId: string }>> {
  const fail = (reason: string): ActionResult<{ gameId: string }> => ({ ok: false, reason });
  if (!UUID_RE.test(teamId) || !input) return fail("invalid_input");

  const { sport, periodMode, format, teamCount, qmin, rental, brk } = input;
  const venue = typeof input.venue === "string" ? input.venue.trim() : "";
  if (sport !== "futsal" && sport !== "soccer") return fail("invalid_input");
  if (periodMode !== "quarter" && periodMode !== "half") return fail("invalid_input");
  if (teamCount !== 2 && teamCount !== 3) return fail("invalid_input");
  if (!FORMATS[sport].includes(format)) return fail("invalid_input");
  if (periodMode === "half" && !canUseHalf(sport, teamCount)) return fail("invalid_input");
  if (!inRange(qmin, TIME_RANGE.quarter) || !inRange(rental, TIME_RANGE.rental) || !inRange(brk, TIME_RANGE.brk)) {
    return fail("invalid_input");
  }
  if (venue.length > VENUE_MAX) return fail("invalid_input");
  if (typeof input.startsAt !== "string" || Number.isNaN(Date.parse(input.startsAt))) return fail("invalid_input");

  const { n } = recommendPeriods({ teamCount, periodMode, qmin, rental, brk });
  const pairs = Array.from({ length: n }, (_, i) => pairingAt(teamCount, i));

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("create_game", {
    p_team: teamId,
    p_starts_at: new Date(input.startsAt).toISOString(),
    p_venue: venue,
    p_sport: sport,
    p_period_mode: periodMode,
    p_format: format,
    p_team_count: teamCount,
    p_qmin: qmin,
    p_rental: rental,
    p_break: brk,
    p_pairs: pairs,
  });
  if (error || !data) return fail(error ? rpcReason(error) : "unknown");
  return { ok: true, data: { gameId: data as string } };
}
