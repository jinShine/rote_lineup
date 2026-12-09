"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { NAME_MAX, normalizeName, UUID_RE } from "@/lib/validate";
import { canUseHalf, FORMATS, PRESETS, type PeriodMode, type Sport, type TeamCount } from "@/lib/game/formats";
import { buildDrawPayload, matchDefaultSlots, type DrawMatch } from "@/lib/game/draw";
import { copySlots, type Slot } from "@/lib/game/placements";
import type { TeamLabel } from "@/lib/teamColors";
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

// ───────── 추첨 ─────────

const LABELS: TeamLabel[] = ["A", "B", "C"];

// 화면에서 정한 팀을 확정한다. 배치(slots)는 클라이언트 값을 받지 않고 DB의 쿼터·프리셋으로 여기서 계산한다
export async function commitDraw(gameId: string, teams: Record<TeamLabel, string[]>): Promise<ActionResult> {
  const fail = (reason: string): ActionResult => ({ ok: false, reason });
  if (!UUID_RE.test(gameId) || !teams || typeof teams !== "object") return fail("invalid_input");

  const supabase = await createServerSupabase();
  const frame = await readGameFrame(supabase, gameId);
  if (!frame.ok) return frame;
  const { teamCount, preset, matches: drawMatches } = frame.data;

  // 쓰는 팀만 남기고, 안 쓰는 팀(2팀 경기의 C)은 비어 있어야 한다
  const used = LABELS.slice(0, teamCount);
  const clean: Record<TeamLabel, string[]> = { A: [], B: [], C: [] };
  for (const label of LABELS) {
    const list = teams[label] ?? [];
    if (!Array.isArray(list) || !list.every((id) => typeof id === "string" && UUID_RE.test(id))) return fail("invalid_input");
    if (!used.includes(label) && list.length > 0) return fail("invalid_draw");
    clean[label] = [...list];
  }
  if (used.some((label) => clean[label].length === 0)) return fail("invalid_draw");

  const { data: attendees, error: ae } = await supabase.from("attendees").select("id").eq("game_id", gameId).is("excluded_at", null);
  if (ae || !attendees) return fail("unknown");
  if (attendees.length < teamCount * 2) return fail("not_enough");

  // 받은 id가 이 경기의 참석자 전원과 정확히 같아야 한다(빠짐·중복·다른 경기 id 거부)
  const given = used.flatMap((label) => clean[label]);
  const want = new Set(attendees.map((a) => a.id));
  if (given.length !== want.size || new Set(given).size !== given.length || !given.every((id) => want.has(id))) {
    return fail("invalid_draw");
  }

  const { assign, slots } = buildDrawPayload(clean, drawMatches, preset);
  const { error } = await supabase.rpc("apply_draw", { p_game: gameId, p_assign: assign, p_slots: slots });
  if (error) return fail(rpcReason(error));
  return { ok: true, data: undefined };
}

// 추첨을 되돌린다(팀 배정·모든 쿼터 배치 삭제). 참석자를 다시 고를 수 있게 된다
export async function clearDraw(gameId: string): Promise<ActionResult> {
  if (!UUID_RE.test(gameId)) return { ok: false, reason: "invalid_input" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("clear_draw", { p_game: gameId });
  if (error) return { ok: false, reason: rpcReason(error) };
  return { ok: true, data: undefined };
}

// ───────── 공용: 경기 골격 ─────────

type Supa = Awaited<ReturnType<typeof createServerSupabase>>;

type GameFrame = {
  sport: Sport;
  teamCount: TeamCount;
  periodMode: PeriodMode;
  preset: { pos: string; x: number; d: number }[];
  sideId: Map<TeamLabel, string>;
  // order_index 순서
  matches: DrawMatch[];
};

// 경기 종목·포맷·팀(sides)·쿼터 대진을 읽는다. 추첨과 쿼터 추가가 같은 기본 배치 계산에 쓴다
async function readGameFrame(supabase: Supa, gameId: string): Promise<ActionResult<GameFrame>> {
  const { data: game } = await supabase
    .from("games")
    .select("sport, format, team_count, period_mode")
    .eq("id", gameId)
    .maybeSingle();
  if (!game) return { ok: false, reason: "not_found" };
  const preset = PRESETS[game.sport as Sport]?.[game.format];
  if (!preset) return { ok: false, reason: "unknown" };

  const [{ data: sides, error: se }, { data: matches, error: me }] = await Promise.all([
    supabase.from("sides").select("id, label").eq("game_id", gameId),
    supabase.from("matches").select("id, home_side_id, away_side_id").eq("game_id", gameId).order("order_index"),
  ]);
  if (se || me || !sides || !matches) return { ok: false, reason: "unknown" };

  const labelOf = new Map(sides.map((s) => [s.id, s.label as TeamLabel]));
  const drawMatches: DrawMatch[] = [];
  for (const m of matches) {
    const home = labelOf.get(m.home_side_id);
    const away = labelOf.get(m.away_side_id);
    if (!home || !away) return { ok: false, reason: "unknown" };
    drawMatches.push({ id: m.id, home, away });
  }
  return {
    ok: true,
    data: {
      sport: game.sport as Sport,
      teamCount: game.team_count as TeamCount,
      periodMode: game.period_mode as PeriodMode,
      preset,
      sideId: new Map(sides.map((s) => [s.label as TeamLabel, s.id])),
      matches: drawMatches,
    },
  };
}

// ───────── 라인업 ─────────

// add_match RPC의 제한과 같다
const MATCHES_MAX = 30;
const SLOTS_MAX = 40;
const POS_MAX = 10;

type PlacementDb = { attendee_id: string; role: string; position_label: string | null; x: number | null; d: number | null };
const toSlot = (p: PlacementDb): Slot => ({
  attendeeId: p.attendee_id,
  role: p.role === "bench" ? "bench" : "field",
  pos: p.position_label,
  x: p.x ?? 0,
  d: p.d ?? 0,
});
const toRpcSlot = (s: Slot) => ({ attendee_id: s.attendeeId, role: s.role, pos: s.pos, x: s.x, d: s.d });

const isSlot = (s: unknown): s is Slot => {
  if (!s || typeof s !== "object") return false;
  const v = s as Record<string, unknown>;
  return (
    typeof v.attendeeId === "string" &&
    UUID_RE.test(v.attendeeId) &&
    (v.role === "field" || v.role === "bench") &&
    (v.pos === null || (typeof v.pos === "string" && v.pos.length <= POS_MAX)) &&
    typeof v.x === "number" &&
    Number.isFinite(v.x) &&
    typeof v.d === "number" &&
    Number.isFinite(v.d)
  );
};

// 드래그·교체·포지션 변경으로 바뀐 행만 저장한다. RPC가 선수·팀·값 범위를 다시 검사한다
export async function saveSlots(matchId: string, slots: Slot[]): Promise<ActionResult<{ draftRev: number }>> {
  if (!UUID_RE.test(matchId) || !Array.isArray(slots) || slots.length === 0 || slots.length > SLOTS_MAX) {
    return { ok: false, reason: "invalid_input" };
  }
  if (!slots.every(isSlot)) return { ok: false, reason: "invalid_slot" };
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("save_slots", { p_match: matchId, p_slots: slots.map(toRpcSlot) });
  if (error) return { ok: false, reason: rpcReason(error) };
  return { ok: true, data: { draftRev: data as number } };
}

export type AddedMatch = { match: { id: string; home: TeamLabel; away: TeamLabel }; slots: Slot[]; draftRev: number };

// 맨 뒤에 쿼터를 붙인다. 대진(pairingAt)과 기본 배치(출전 회차에 따른 벤치 순환)는 DB 상태로 여기서 계산한다
export async function addMatch(gameId: string): Promise<ActionResult<AddedMatch>> {
  const fail = (reason: string): ActionResult<AddedMatch> => ({ ok: false, reason });
  if (!UUID_RE.test(gameId)) return fail("invalid_input");

  const supabase = await createServerSupabase();
  const frame = await readGameFrame(supabase, gameId);
  if (!frame.ok) return frame;
  const { teamCount, preset, sideId, matches } = frame.data;
  if (matches.length >= MATCHES_MAX) return fail("too_many_matches");

  const { data: rows, error: ae } = await supabase
    .from("attendees")
    .select("id, side_id, side_order")
    .eq("game_id", gameId)
    .is("excluded_at", null)
    .not("side_id", "is", null)
    .order("side_order");
  if (ae || !rows) return fail("unknown");
  const teams: Record<TeamLabel, string[]> = { A: [], B: [], C: [] };
  for (const label of LABELS) {
    const id = sideId.get(label);
    teams[label] = rows.filter((r) => r.side_id === id).map((r) => r.id);
  }

  const [home, away] = pairingAt(teamCount, matches.length);
  const slots = matchDefaultSlots(teams, matches, { home, away }, preset);
  const { data: matchId, error } = await supabase.rpc("add_match", {
    p_game: gameId,
    p_home: home,
    p_away: away,
    p_slots: slots.map(toRpcSlot),
  });
  if (error || !matchId) return fail(error ? rpcReason(error) : "unknown");

  const { data: g } = await supabase.from("games").select("draft_rev").eq("id", gameId).maybeSingle();
  return { ok: true, data: { match: { id: matchId as string, home, away }, slots, draftRev: g?.draft_rev ?? 0 } };
}

// 각 팀이 이 쿼터 전에 마지막으로 뛴 쿼터의 배치를 복사한다. 두 팀 다 이전 쿼터가 없으면 nothing_to_copy
export async function copyPrevious(matchId: string): Promise<ActionResult<{ slots: Slot[]; draftRev: number }>> {
  const fail = (reason: string): ActionResult<{ slots: Slot[]; draftRev: number }> => ({ ok: false, reason });
  if (!UUID_RE.test(matchId)) return fail("invalid_input");

  const supabase = await createServerSupabase();
  const { data: cur } = await supabase
    .from("matches")
    .select("id, game_id, order_index, home_side_id, away_side_id")
    .eq("id", matchId)
    .maybeSingle();
  if (!cur) return fail("not_found");
  const { data: earlier, error: me } = await supabase
    .from("matches")
    .select("id, home_side_id, away_side_id")
    .eq("game_id", cur.game_id)
    .lt("order_index", cur.order_index)
    .order("order_index", { ascending: false });
  if (me || !earlier) return fail("unknown");

  // 팀(side)마다 가장 최근 이전 쿼터
  const prevOf = new Map<string, string>();
  for (const side of [cur.home_side_id, cur.away_side_id]) {
    const prev = earlier.find((m) => m.home_side_id === side || m.away_side_id === side);
    if (prev) prevOf.set(side, prev.id);
  }
  if (prevOf.size === 0) return fail("nothing_to_copy");

  const ids = [matchId, ...new Set(prevOf.values())];
  const { data: rows, error: pe } = await supabase
    .from("placements")
    .select("match_id, side_id, attendee_id, role, position_label, x, d")
    .in("match_id", ids);
  if (pe || !rows) return fail("unknown");

  const current = rows.filter((r) => r.match_id === matchId);
  const changed: Slot[] = [];
  for (const [side, prevId] of prevOf) {
    const from = rows.filter((r) => r.match_id === prevId && r.side_id === side).map(toSlot);
    const to = current.filter((r) => r.side_id === side).map(toSlot);
    const copied = copySlots(from, to);
    if (copied) changed.push(...copied);
  }
  if (changed.length === 0) return fail("nothing_to_copy");

  const { data: rev, error } = await supabase.rpc("save_slots", { p_match: matchId, p_slots: changed.map(toRpcSlot) });
  if (error) return fail(rpcReason(error));

  const byId = new Map(changed.map((c) => [c.attendeeId, c]));
  const slots = current.map(toSlot).map((s) => byId.get(s.attendeeId) ?? s);
  return { ok: true, data: { slots, draftRev: rev as number } };
}
