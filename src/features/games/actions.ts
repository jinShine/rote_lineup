"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { NAME_MAX, normalizeName, UUID_RE } from "@/lib/validate";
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

// ───────── 참석자 ─────────

// 화면이 쓰는 참석자 한 줄. tempName이 있으면 임시 선수
export type AttendeeRow = { id: string; playerId: string | null; tempName: string | null; name: string };

const TEMPS_MAX = 60;

type AttendeeDb = { id: string; player_id: string | null; temp_name: string | null; name_snapshot: string };
const toRow = (a: AttendeeDb): AttendeeRow => ({ id: a.id, playerId: a.player_id, tempName: a.temp_name, name: a.name_snapshot });

// 팀원 id와 임시 이름을 함께 추가한다. 이미 참석 중인 팀원은 서버가 무시하고, 새로 추가된 행만 돌려준다
export async function addAttendees(
  gameId: string,
  playerIds: string[],
  temps: string[],
): Promise<ActionResult<{ added: AttendeeRow[] }>> {
  if (!UUID_RE.test(gameId) || !Array.isArray(playerIds) || !Array.isArray(temps)) return { ok: false, reason: "invalid_input" };
  if (!playerIds.every((id) => typeof id === "string" && UUID_RE.test(id))) return { ok: false, reason: "invalid_player" };
  if (temps.length > TEMPS_MAX || !temps.every((t) => typeof t === "string")) return { ok: false, reason: "invalid_input" };
  const names = temps.map(normalizeName);
  if (names.some((n) => n.length === 0 || n.length > NAME_MAX)) return { ok: false, reason: "invalid_name" };
  if (playerIds.length === 0 && names.length === 0) return { ok: true, data: { added: [] } };

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("add_attendees", { p_game: gameId, p_players: playerIds, p_temps: names });
  if (error) return { ok: false, reason: rpcReason(error) };
  return { ok: true, data: { added: ((data ?? []) as AttendeeDb[]).map(toRow) } };
}

export async function removeAttendee(attendeeId: string): Promise<ActionResult> {
  if (!UUID_RE.test(attendeeId)) return { ok: false, reason: "invalid_input" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("remove_attendee", { p_attendee: attendeeId });
  if (error) return { ok: false, reason: rpcReason(error) };
  return { ok: true, data: undefined };
}

// 임시 선수 이름만 바꾼다. 저장된 이름(정규화 후)을 돌려준다
export async function renameTemp(attendeeId: string, name: string): Promise<ActionResult<{ name: string }>> {
  if (!UUID_RE.test(attendeeId) || typeof name !== "string") return { ok: false, reason: "invalid_input" };
  const clean = normalizeName(name);
  if (clean.length === 0 || clean.length > NAME_MAX) return { ok: false, reason: "invalid_name" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("rename_temp_attendee", { p_attendee: attendeeId, p_name: clean });
  if (error) return { ok: false, reason: rpcReason(error) };
  return { ok: true, data: { name: clean } };
}
