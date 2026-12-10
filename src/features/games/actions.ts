"use server";

import { isDrawn } from "@/lib/game/drawn";
import { createServerSupabase } from "@/lib/supabase/server";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { NAME_MAX, normalizeName, UUID_RE } from "@/lib/validate";
import { canUseHalf, FORMATS, PRESETS, type PeriodMode, type Sport, type TeamCount } from "@/lib/game/formats";
import { buildDrawPayload, matchDefaultSlots, type DrawMatch } from "@/lib/game/draw";
import { copySlots, reflowSlots, type Slot } from "@/lib/game/placements";
import type { TeamLabel } from "@/lib/teamColors";
import { pairingAt, recommendPeriods, TIME_RANGE } from "@/lib/game/periods";
import { checkBundles, previewBundle } from "@/lib/game/bundles";
import { broadcastPublished } from "@/lib/realtime";
import { signalScored } from "./score-signal";
import type { Stale, Versioned } from "@/lib/game/lineupVersions";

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

// 경기 만들기·설정 바꾸기 공용 입력 검사. 통과하면 다듬은 장소와 ISO 시작 시각을 돌려준다
function checkSetup(input: GameSetupInput): { venue: string; startsAt: string } | null {
  if (!input || typeof input !== "object") return null;
  const { sport, periodMode, format, teamCount, qmin, rental, brk } = input;
  const venue = typeof input.venue === "string" ? input.venue.trim() : "";
  if (sport !== "futsal" && sport !== "soccer") return null;
  if (periodMode !== "quarter" && periodMode !== "half") return null;
  if (teamCount !== 2 && teamCount !== 3) return null;
  if (!FORMATS[sport].includes(format)) return null;
  if (periodMode === "half" && !canUseHalf(sport, teamCount)) return null;
  if (!inRange(qmin, TIME_RANGE.quarter) || !inRange(rental, TIME_RANGE.rental) || !inRange(brk, TIME_RANGE.brk)) return null;
  if (venue.length > VENUE_MAX) return null;
  if (typeof input.startsAt !== "string" || Number.isNaN(Date.parse(input.startsAt))) return null;
  return { venue, startsAt: new Date(input.startsAt).toISOString() };
}

// 추천 쿼터 수만큼의 대진
function recommendedPairs(input: GameSetupInput): [TeamLabel, TeamLabel][] {
  const { teamCount, periodMode, qmin, rental, brk } = input;
  const { n } = recommendPeriods({ teamCount, periodMode, qmin, rental, brk });
  return Array.from({ length: n }, (_, i) => pairingAt(teamCount, i));
}

// 쿼터 수 n은 클라이언트 값을 믿지 않고 여기서 다시 계산한다
export async function createGame(teamId: string, input: GameSetupInput): Promise<ActionResult<{ gameId: string }>> {
  const fail = (reason: string): ActionResult<{ gameId: string }> => ({ ok: false, reason });
  if (!UUID_RE.test(teamId)) return fail("invalid_input");
  const clean = checkSetup(input);
  if (!clean) return fail("invalid_input");

  const { sport, periodMode, format, teamCount, qmin, rental, brk } = input;
  const { venue } = clean;
  const pairs = recommendedPairs(input);

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("create_game", {
    p_team: teamId,
    p_starts_at: clean.startsAt,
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

// 화면이 쓰는 참석자 한 줄. tempName이 있으면 임시 선수. bundle은 같은 팀으로 묶인 번호(없으면 null)
export type AttendeeRow = { id: string; playerId: string | null; tempName: string | null; name: string; bundle?: number | null };

const TEMPS_MAX = 60;
// 한 번에 뺄 수 있는 참석자 수(요청 크기 제한)
const ATTENDEES_MAX = 500;

type AttendeeDb = { id: string; player_id: string | null; temp_name: string | null; name_snapshot: string; bundle_no?: number | null };
const toRow = (a: AttendeeDb): AttendeeRow => ({
  id: a.id,
  playerId: a.player_id,
  tempName: a.temp_name,
  name: a.name_snapshot,
  bundle: a.bundle_no ?? null,
});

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

// 참석자 여러 명을 한 번에 뺀다([전체 해제]). 다른 경기 참석자 id가 섞이면 서버가 거부한다(invalid_attendee)
export async function removeAttendees(gameId: string, attendeeIds: string[]): Promise<ActionResult<{ removed: number }>> {
  if (!UUID_RE.test(gameId) || !Array.isArray(attendeeIds) || attendeeIds.length > ATTENDEES_MAX) return { ok: false, reason: "invalid_input" };
  if (!attendeeIds.every((id) => typeof id === "string" && UUID_RE.test(id))) return { ok: false, reason: "invalid_attendee" };
  if (attendeeIds.length === 0) return { ok: true, data: { removed: 0 } };
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("remove_attendees", { p_game: gameId, p_attendees: attendeeIds });
  if (error) return { ok: false, reason: rpcReason(error) };
  return { ok: true, data: { removed: (data as number) ?? 0 } };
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

// ───────── 묶음 ─────────

// 묶으면 팀을 고르게 나눌 수 없을 때. 화면이 안내 문구(5.2)를 만들 수 있게 이유·한 팀 최대 인원·팀 수를 함께 준다
export type BundleUnbalanced = {
  ok: false;
  reason: "bundles_unbalanced";
  why: "too_big" | "skewed";
  maxTeam: number;
  teamCount: TeamCount;
};

// 경기 팀 수와 제외되지 않은 참석자의 묶음 번호
async function readBundleState(supabase: Supa, gameId: string) {
  const [{ data: game }, { data: rows, error }] = await Promise.all([
    supabase.from("games").select("team_count").eq("id", gameId).maybeSingle(),
    supabase.from("attendees").select("id, bundle_no").eq("game_id", gameId).is("excluded_at", null),
  ]);
  if (!game || error || !rows) return null;
  return {
    teamCount: game.team_count as TeamCount,
    attendees: rows.map((r) => ({ id: r.id as string, bundle: (r.bundle_no as number | null) ?? null })),
  };
}

// 고른 참석자를 같은 팀으로 묶는다(이미 묶인 사람의 묶음과 합친다). 묶은 뒤 고르게 나눌 수 없으면 저장하지 않는다
export async function bundleAttendees(
  gameId: string,
  attendeeIds: string[],
): Promise<ActionResult<{ bundleNo: number }> | BundleUnbalanced> {
  if (!UUID_RE.test(gameId) || !Array.isArray(attendeeIds) || attendeeIds.length > ATTENDEES_MAX) {
    return { ok: false, reason: "invalid_input" };
  }
  if (!attendeeIds.every((id) => typeof id === "string" && UUID_RE.test(id))) return { ok: false, reason: "invalid_attendee" };
  if (new Set(attendeeIds).size < 2) return { ok: false, reason: "too_few" };

  const supabase = await createServerSupabase();
  const state = await readBundleState(supabase, gameId);
  if (!state) return { ok: false, reason: "not_found" };
  // 고른 id가 이 경기 참석자가 아니면 RPC가 invalid_attendee로 거부하므로 판정은 아는 사람으로만 한다
  const check = checkBundles(previewBundle(state.attendees, attendeeIds), state.teamCount);
  if (!check.ok) {
    return { ok: false, reason: "bundles_unbalanced", why: check.reason, maxTeam: check.maxTeam, teamCount: state.teamCount };
  }

  const { data, error } = await supabase.rpc("bundle_attendees", { p_game: gameId, p_attendee_ids: attendeeIds });
  if (error || typeof data !== "number") return { ok: false, reason: error ? rpcReason(error) : "unknown" };
  return { ok: true, data: { bundleNo: data } };
}

// 묶음 하나를 통째로 푼다
export async function unbundleAttendees(gameId: string, bundleNo: number): Promise<ActionResult> {
  if (!UUID_RE.test(gameId) || !Number.isInteger(bundleNo) || bundleNo < 1 || bundleNo > 32767) {
    return { ok: false, reason: "invalid_input" };
  }
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("unbundle", { p_game: gameId, p_bundle_no: bundleNo });
  if (error) return { ok: false, reason: rpcReason(error) };
  return { ok: true, data: undefined };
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

  const { data: attendees, error: ae } = await supabase
    .from("attendees")
    .select("id, bundle_no, side_id")
    .eq("game_id", gameId)
    .is("excluded_at", null);
  if (ae || !attendees) return fail("unknown");
  if (attendees.length < teamCount * 2) return fail("not_enough");
  // 추첨 전에만: 묶음 때문에 고르게 나눌 수 없는 상태면 추첨을 저장하지 않는다(결과가 묶음을 지켰는지는 보지 않는다: 이름 교환은 자유).
  // 이미 추첨된 경기는 묶음을 풀 수 없으므로 판정하지 않는다(다시 추첨·교환이 막다른 길이 되지 않게)
  const drawn = isDrawn(attendees.map((a) => ({ side_id: a.side_id, excluded_at: null })));
  if (!drawn && !checkBundles(attendees.map((a) => ({ id: a.id, bundle: a.bundle_no })), teamCount).ok) {
    return fail("bundles_unbalanced");
  }

  // 받은 id가 이 경기의 참석자 전원과 정확히 같아야 한다(빠짐·중복·다른 경기 id 거부)
  const given = used.flatMap((label) => clean[label]);
  const want = new Set(attendees.map((a) => a.id));
  if (given.length !== want.size || new Set(given).size !== given.length || !given.every((id) => want.has(id))) {
    return fail("invalid_draw");
  }

  const { assign, slots } = buildDrawPayload(clean, drawMatches, preset);
  const { error } = await supabase.rpc("apply_draw", { p_game: gameId, p_assign: assign, p_slots: slots });
  if (error) return fail(rpcReason(error));
  // 다시 추첨은 골·무승부 표시를 지운다: 열린 보기 링크·득점 화면이 점수를 다시 읽게 한다
  await signalScored(supabase, gameId);
  return { ok: true, data: undefined };
}

// 추첨을 되돌린다(팀 배정·모든 쿼터 배치 삭제). 참석자를 다시 고를 수 있게 된다
export async function clearDraw(gameId: string): Promise<ActionResult> {
  if (!UUID_RE.test(gameId)) return { ok: false, reason: "invalid_input" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("clear_draw", { p_game: gameId });
  if (error) return { ok: false, reason: rpcReason(error) };
  // 추첨 되돌리기도 골·무승부 표시를 지운다
  await signalScored(supabase, gameId);
  return { ok: true, data: undefined };
}

// ───────── 공용: 경기 골격 ─────────

type Supa = Awaited<ReturnType<typeof createServerSupabase>>;

type GameFrame = {
  sport: Sport;
  format: number;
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
      format: game.format,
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

const isVersion = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

// stale 실패에 붙일 정보: 마지막으로 바꾼 멤버 이름과 지금 서버 version(쿼터면 쿼터 version, 아니면 경기 version)
async function staleOf(supabase: Supa, target: { game: string } | { match: string }): Promise<Stale> {
  let gameId: string | null = "game" in target ? target.game : null;
  let version: number | null = null;
  if ("match" in target) {
    const { data: m } = await supabase.from("matches").select("game_id, version").eq("id", target.match).maybeSingle();
    gameId = m?.game_id ?? null;
    version = m?.version ?? null;
  }
  const { data: g } = gameId
    ? await supabase.from("games").select("version, last_editor_name").eq("id", gameId).maybeSingle()
    : { data: null };
  if ("game" in target) version = g?.version ?? null;
  return { ok: false, reason: "stale", editor: g?.last_editor_name ?? null, version };
}

const STALE_UNKNOWN: Stale = { ok: false, reason: "stale", editor: null, version: null };

async function readDraftRev(supabase: Supa, gameId: string | null | undefined): Promise<number> {
  if (!gameId) return 0;
  const { data: g } = await supabase.from("games").select("draft_rev").eq("id", gameId).maybeSingle();
  return g?.draft_rev ?? 0;
}

// 드래그·교체·포지션 변경으로 바뀐 행만 저장한다. RPC가 선수·팀·값 범위를 다시 검사한다.
// version: 화면이 알고 있는 그 쿼터 version. 다르면 stale. 성공하면 새 쿼터 version을 돌려준다.
// clientOpId: 저장 큐의 작업 id(§9.10). 이미 반영된 작업을 다시 보내면 서버가 그 작업의 version으로 성공을 돌려준다
export async function saveSlots(
  matchId: string,
  slots: Slot[],
  version: number,
  clientOpId: string,
): Promise<Versioned<{ draftRev: number; version: number }>> {
  if (
    !UUID_RE.test(matchId) ||
    !Array.isArray(slots) ||
    slots.length === 0 ||
    slots.length > SLOTS_MAX ||
    !isVersion(version) ||
    typeof clientOpId !== "string" ||
    !UUID_RE.test(clientOpId)
  ) {
    return { ok: false, reason: "invalid_input" };
  }
  if (!slots.every(isSlot)) return { ok: false, reason: "invalid_slot" };
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("save_slots", {
    p_match: matchId,
    p_slots: slots.map(toRpcSlot),
    p_version: version,
    p_client_op_id: clientOpId,
  });
  if (error) {
    const reason = rpcReason(error);
    return reason === "stale" ? staleOf(supabase, { match: matchId }) : { ok: false, reason };
  }
  // RPC는 새 쿼터 version을 돌려주므로 draft_rev(게시 바)는 경기에서 한 번 더 읽는다
  const { data: m } = await supabase.from("matches").select("games(draft_rev)").eq("id", matchId).maybeSingle();
  const draftRev = (m?.games as { draft_rev?: number } | null)?.draft_rev ?? 0;
  return { ok: true, data: { draftRev, version: data as number } };
}

// 경기 version을 검사하는 작업(쿼터 추가·삭제·순서·제외)의 성공 결과: 새 draft_rev와 새 경기 version
type GameWrite = { draftRev: number; gameVersion: number };

export type AddedMatch = { match: { id: string; home: TeamLabel; away: TeamLabel }; slots: Slot[] } & GameWrite;

// 맨 뒤에 쿼터를 붙인다. 대진(pairingAt)과 기본 배치(출전 회차에 따른 벤치 순환)는 DB 상태로 여기서 계산한다.
// gameVersion: 화면이 알고 있는 경기 version. 다르면 stale
export async function addMatch(gameId: string, gameVersion: number): Promise<Versioned<AddedMatch>> {
  const fail = (reason: string): ActionResult<AddedMatch> => ({ ok: false, reason });
  if (!UUID_RE.test(gameId) || !isVersion(gameVersion)) return fail("invalid_input");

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
    p_game_version: gameVersion,
  });
  if (error || !matchId) {
    const reason = error ? rpcReason(error) : "unknown";
    return reason === "stale" ? staleOf(supabase, { game: gameId }) : fail(reason);
  }
  // 성공하면 경기 version은 보낸 값 + 1이다(새 쿼터 version은 0)
  const draftRev = await readDraftRev(supabase, gameId);
  return { ok: true, data: { match: { id: matchId as string, home, away }, slots, draftRev, gameVersion: gameVersion + 1 } };
}

// 쿼터 하나를 지운다(배치도 함께). 쿼터가 하나뿐이면 last_match
export async function deleteMatch(matchId: string, gameVersion: number): Promise<Versioned<GameWrite>> {
  if (!UUID_RE.test(matchId) || !isVersion(gameVersion)) return { ok: false, reason: "invalid_input" };
  const supabase = await createServerSupabase();
  const { data: m } = await supabase.from("matches").select("game_id").eq("id", matchId).maybeSingle();
  const { error } = await supabase.rpc("delete_match", { p_match: matchId, p_game_version: gameVersion });
  if (error) {
    const reason = rpcReason(error);
    if (reason !== "stale") return { ok: false, reason };
    // 기다리는 동안 쿼터가 지워졌으면 경기를 모른다: version 없이 알린다
    return m ? staleOf(supabase, { game: m.game_id }) : STALE_UNKNOWN;
  }
  // 지운 쿼터의 골도 함께 지워졌다(FK cascade)
  await signalScored(supabase, m?.game_id);
  return { ok: true, data: { draftRev: await readDraftRev(supabase, m?.game_id), gameVersion: gameVersion + 1 } };
}

// 쿼터 순서를 바꾼다(matchIds = 이 경기 쿼터 id의 새 순서). 배치는 쿼터와 함께 움직인다.
// 순서가 바뀌면 모든 쿼터 version이 하나씩 오른다(bumped). 순서가 그대로면 아무것도 오르지 않는다
export async function reorderMatches(
  gameId: string,
  matchIds: string[],
  gameVersion: number,
): Promise<Versioned<GameWrite & { bumped: string[] }>> {
  if (!UUID_RE.test(gameId) || !isVersion(gameVersion)) return { ok: false, reason: "invalid_input" };
  if (!Array.isArray(matchIds) || matchIds.length === 0 || !matchIds.every((id) => typeof id === "string" && UUID_RE.test(id))) {
    return { ok: false, reason: "invalid_order" };
  }
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("reorder_matches", {
    p_game: gameId,
    p_match_ids: matchIds,
    p_game_version: gameVersion,
  });
  if (error) {
    const reason = rpcReason(error);
    return reason === "stale" ? staleOf(supabase, { game: gameId }) : { ok: false, reason };
  }
  const next = data as number;
  const draftRev = await readDraftRev(supabase, gameId);
  return { ok: true, data: { draftRev, gameVersion: next, bumped: next > gameVersion ? matchIds : [] } };
}

// 추첨 뒤 선수 제외(스펙 §9.2). fills: 제외자가 필드였던 쿼터마다 채울 같은 팀 벤치 선수(null이면 비워둔다).
// 제외자의 배치는 모든 쿼터에서 지워지고 기록(팀·순서·묶음)은 남는다. 새 draft_rev를 돌려준다
export async function excludeAttendee(
  attendeeId: string,
  fills: { matchId: string; attendeeId: string | null }[],
  gameVersion: number,
): Promise<Versioned<GameWrite & { bumped: string[] }>> {
  if (!UUID_RE.test(attendeeId) || !Array.isArray(fills) || fills.length > MATCHES_MAX || !isVersion(gameVersion)) {
    return { ok: false, reason: "invalid_input" };
  }
  const valid = fills.every(
    (f) =>
      !!f &&
      typeof f === "object" &&
      typeof f.matchId === "string" &&
      UUID_RE.test(f.matchId) &&
      (f.attendeeId === null || (typeof f.attendeeId === "string" && UUID_RE.test(f.attendeeId))),
  );
  if (!valid) return { ok: false, reason: "invalid_fill" };
  const supabase = await createServerSupabase();
  const { data: a } = await supabase.from("attendees").select("game_id").eq("id", attendeeId).maybeSingle();
  const { data, error } = await supabase.rpc("exclude_attendee", {
    p_attendee: attendeeId,
    p_fills: fills.map((f) => ({ match_id: f.matchId, attendee_id: f.attendeeId })),
    p_game_version: gameVersion,
  });
  if (error) {
    const reason = rpcReason(error);
    if (reason !== "stale") return { ok: false, reason };
    return a ? staleOf(supabase, { game: a.game_id }) : STALE_UNKNOWN;
  }
  // 제외자가 있던 쿼터는 version이 하나씩 올랐다
  const draftRev = await readDraftRev(supabase, a?.game_id);
  return { ok: true, data: { draftRev, gameVersion: gameVersion + 1, bumped: (data as string[] | null) ?? [] } };
}

// 각 팀이 이 쿼터 전에 마지막으로 뛴 쿼터의 배치를 복사한다. 두 팀 다 이전 쿼터가 없으면 nothing_to_copy.
// 이 쿼터 배치만 바꾸므로 쿼터 version(save_slots)으로 검사한다
type Copied = { slots: Slot[]; draftRev: number; version: number };
export async function copyPrevious(matchId: string, version: number): Promise<Versioned<Copied>> {
  const fail = (reason: string): ActionResult<Copied> => ({ ok: false, reason });
  if (!UUID_RE.test(matchId) || !isVersion(version)) return fail("invalid_input");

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
  // 제외된 참석자의 행은 빼고 다룬다(save_slots는 제외자를 받지 않는다)
  const { data: gone, error: xe } = await supabase
    .from("attendees")
    .select("id")
    .eq("game_id", cur.game_id)
    .not("excluded_at", "is", null);
  if (xe || !gone) return fail("unknown");
  const excluded = new Set(gone.map((g) => g.id));
  const live = rows.filter((r) => !excluded.has(r.attendee_id));

  const current = live.filter((r) => r.match_id === matchId);
  const changed: Slot[] = [];
  for (const [side, prevId] of prevOf) {
    const from = live.filter((r) => r.match_id === prevId && r.side_id === side).map(toSlot);
    const to = current.filter((r) => r.side_id === side).map(toSlot);
    const copied = copySlots(from, to);
    if (copied) changed.push(...copied);
  }
  if (changed.length === 0) return fail("nothing_to_copy");

  // 복사는 큐를 거치지 않으므로(연결돼 있을 때만 한다) client_op_id 없이 보낸다
  const { data: next, error } = await supabase.rpc("save_slots", {
    p_match: matchId,
    p_slots: changed.map(toRpcSlot),
    p_version: version,
    p_client_op_id: null,
  });
  if (error) {
    const reason = rpcReason(error);
    return reason === "stale" ? staleOf(supabase, { match: matchId }) : fail(reason);
  }

  const byId = new Map(changed.map((c) => [c.attendeeId, c]));
  const slots = current.map(toSlot).map((s) => byId.get(s.attendeeId) ?? s);
  return { ok: true, data: { slots, draftRev: await readDraftRev(supabase, cur.game_id), version: next as number } };
}

// ───────── 경기 설정 ─────────

// 시간·장소·날짜·진행 방식·경기 인원을 바꾼다. 쿼터는 더하거나 지우지 않는다(스펙 §9.4).
// 추첨 뒤 경기 인원이 바뀌면 모든 쿼터의 배치를 DB 상태에서 reflowSlots로 다시 계산해 함께 보낸다(스펙 §9.5).
// 추첨 전 팀 수가 바뀌면 추천 대진(pairs)으로 쿼터를 새로 만든다
export async function updateGameSettings(gameId: string, input: GameSetupInput): Promise<ActionResult> {
  const fail = (reason: string): ActionResult => ({ ok: false, reason });
  if (!UUID_RE.test(gameId)) return fail("invalid_input");
  const clean = checkSetup(input);
  if (!clean) return fail("invalid_input");
  const { sport, periodMode, format, teamCount, qmin, rental, brk } = input;

  const supabase = await createServerSupabase();
  const frame = await readGameFrame(supabase, gameId);
  if (!frame.ok) return frame;
  const old = frame.data;

  const { data: drawnRows, error: de } = await supabase
    .from("attendees")
    .select("id, side_id, side_order")
    .eq("game_id", gameId)
    .is("excluded_at", null)
    .not("side_id", "is", null);
  if (de || !drawnRows) return fail("unknown");
  const drawn = isDrawn(drawnRows.map((a) => ({ side_id: a.side_id, excluded_at: null })));
  if (drawn && (sport !== old.sport || teamCount !== old.teamCount)) return fail("already_drawn");

  const fields: Record<string, unknown> = {
    starts_at: clean.startsAt,
    venue: clean.venue,
    sport,
    period_mode: periodMode,
    format,
    team_count: teamCount,
    qmin,
    rental,
    brk,
  };
  if (teamCount !== old.teamCount) fields.pairs = recommendedPairs(input);

  let slots: { match_id: string; slots: ReturnType<typeof toRpcSlot>[] }[] | null = null;
  if (drawn && format !== old.format) {
    const preset = PRESETS[sport][format];
    const matchIds = old.matches.map((m) => m.id);
    const { data: rows, error: pe } = await supabase
      .from("placements")
      .select("match_id, side_id, attendee_id, role, position_label, x, d")
      .in("match_id", matchIds);
    if (pe || !rows) return fail("unknown");
    // 팀 안 순서(side_order)대로 줄 세운다. 기본 배치가 이 순서로 프리셋을 채우므로 GK가 앞에 온다
    const orderOf = new Map(drawnRows.map((a) => [a.id, a.side_order ?? 0]));
    slots = old.matches.map((m) => {
      const sides = [old.sideId.get(m.home), old.sideId.get(m.away)];
      const next = sides.flatMap((side) => {
        const team = rows
          .filter((r) => r.match_id === m.id && r.side_id === side)
          .sort((a, b) => (orderOf.get(a.attendee_id) ?? 0) - (orderOf.get(b.attendee_id) ?? 0))
          .map(toSlot);
        return reflowSlots(team, preset);
      });
      return { match_id: m.id, slots: next.map(toRpcSlot) };
    });
  }

  const { error } = await supabase.rpc("update_game_settings", { p_game: gameId, p_fields: fields, p_slots: slots });
  if (error) return fail(rpcReason(error));
  return { ok: true, data: undefined };
}

// ───────── 게시 ─────────

// 지금 초안을 게시본으로 만든다(스냅샷은 DB가 만든다). 게시 바가 바로 "게시됨"으로 바뀌도록 게시된 리비전을 함께 돌려준다
export async function publishGame(gameId: string): Promise<ActionResult<{ publishedAt: string; publishedRev: number }>> {
  if (!UUID_RE.test(gameId)) return { ok: false, reason: "invalid_input" };
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("publish_game", { p_game: gameId });
  if (error || typeof data !== "string") return { ok: false, reason: error ? rpcReason(error) : "unknown" };
  // 게시는 이미 끝났다. 리비전을 못 읽어도 실패로 돌리지 않고 화면이 서버 값으로 다시 맞추게 둔다
  const { data: game } = await supabase.from("games").select("published_rev, share_token").eq("id", gameId).maybeSingle();
  // 열려 있는 보기 링크에 "게시됨" 신호를 보낸다(리비전만). 못 보내도 게시는 성공이다: 보기 화면은 다시 보일 때 따라잡는다
  if (game?.share_token) {
    try {
      await broadcastPublished(supabase, game.share_token, game.published_rev);
    } catch (e) {
      console.error("publish broadcast failed", e);
    }
  }
  return { ok: true, data: { publishedAt: data, publishedRev: game?.published_rev ?? 0 } };
}
