import { createServerClient } from "@supabase/ssr";
import { loadEnvConfig } from "@next/env";
import { DEFAULT_FORMAT, PRESETS, type PeriodMode, type Sport, type TeamCount } from "../../src/lib/game/formats";
import { buildDrawPayload, drawTeams, type DrawMatch } from "../../src/lib/game/draw";
import type { TeamLabel } from "../../src/lib/teamColors";
import { pairingAt, recommendPeriods, TIME_DEFAULTS } from "../../src/lib/game/periods";
import { backdateGoal } from "./db";

// Playwright 프로세스에는 .env.local이 로드되지 않으므로 직접 읽는다
loadEnvConfig(process.cwd());

const USERS = {
  owner: "owner@rote.test",
  member: "member@rote.test",
  fresh: "fresh@rote.test",
} as const;

type Who = keyof typeof USERS;

// loginAs와 같은 방식(메모리 쿠키 저장소 + seed 사용자 로그인)으로 그 사용자의 Supabase 클라이언트를 만든다
async function clientAs(who: Who) {
  const jar = new Map<string, string>();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)),
      },
    },
  );
  const { error } = await supabase.auth.signInWithPassword({
    email: USERS[who],
    password: "rote-local-1",
  });
  if (error) throw error;
  return supabase;
}

// 테스트 전용: seed 사용자가 owner인 모임을 만든다
export async function createTeamAs(who: Who, name: string, sport: Sport = "futsal"): Promise<string> {
  const supabase = await clientAs(who);
  const { data, error } = await supabase.rpc("create_team", { p_name: name, p_sport: sport, p_venue: null });
  if (error) throw error;
  return data as string;
}

export type GameOverrides = {
  startsAt?: string;
  venue?: string | null;
  sport?: Sport;
  periodMode?: PeriodMode;
  format?: number;
  teamCount?: TeamCount;
  qmin?: number;
  rental?: number;
  brk?: number;
  // 쿼터 수. 생략하면 recommendPeriods 추천값
  periods?: number;
};

// 테스트 전용: seed 사용자로 create_game을 부른다. 기본값은 화면의 기본값(src/lib/game)과 같다
export async function createGameAs(who: Who, teamId: string, overrides: GameOverrides = {}): Promise<string> {
  const sport = overrides.sport ?? "futsal";
  const periodMode = overrides.periodMode ?? "quarter";
  const teamCount = overrides.teamCount ?? 2;
  const qmin =
    overrides.qmin ?? (periodMode === "half" ? TIME_DEFAULTS.half.soccer : TIME_DEFAULTS.quarter[sport]);
  const rental = overrides.rental ?? TIME_DEFAULTS.rental;
  const brk = overrides.brk ?? TIME_DEFAULTS.brk;
  const n = overrides.periods ?? recommendPeriods({ teamCount, periodMode, qmin, rental, brk }).n;
  const pairs = Array.from({ length: n }, (_, i) => pairingAt(teamCount, i));

  const supabase = await clientAs(who);
  const { data, error } = await supabase.rpc("create_game", {
    p_team: teamId,
    p_starts_at: overrides.startsAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    p_venue: overrides.venue === undefined ? "테스트 구장" : overrides.venue,
    p_sport: sport,
    p_period_mode: periodMode,
    p_format: overrides.format ?? DEFAULT_FORMAT[sport],
    p_team_count: teamCount,
    p_qmin: qmin,
    p_rental: rental,
    p_break: brk,
    p_pairs: pairs,
  });
  if (error) throw error;
  return data as string;
}

// 테스트 전용: commitDraw와 같은 계산(drawTeams → buildDrawPayload)으로 그 사용자가 apply_draw를 부른다.
// 확정된 팀(attendee id 목록)을 돌려준다
export async function drawGameAs(who: Who, gameId: string): Promise<Record<TeamLabel, string[]>> {
  const supabase = await clientAs(who);
  const { data: game, error } = await supabase.from("games").select("sport, format, team_count").eq("id", gameId).single();
  if (error) throw error;
  const [{ data: attendees, error: ae }, { data: sides, error: se }, { data: matches, error: me }] = await Promise.all([
    supabase.from("attendees").select("id").eq("game_id", gameId).is("excluded_at", null).order("created_at"),
    supabase.from("sides").select("id, label").eq("game_id", gameId),
    supabase.from("matches").select("id, home_side_id, away_side_id").eq("game_id", gameId).order("order_index"),
  ]);
  if (ae || se || me) throw ae ?? se ?? me;
  const label = new Map((sides ?? []).map((s) => [s.id, s.label as TeamLabel]));
  const drawMatches: DrawMatch[] = (matches ?? []).map((m) => ({
    id: m.id,
    home: label.get(m.home_side_id)!,
    away: label.get(m.away_side_id)!,
  }));
  const teams = drawTeams(
    (attendees ?? []).map((a) => a.id),
    game.team_count as TeamCount,
  );
  const { assign, slots } = buildDrawPayload(teams, drawMatches, PRESETS[game.sport as Sport][game.format]);
  const { error: re } = await supabase.rpc("apply_draw", { p_game: gameId, p_assign: assign, p_slots: slots });
  if (re) throw re;
  return teams;
}

// 테스트 전용: 참석자 이름으로 bundle_attendees RPC를 부른다. 새 묶음 번호를 돌려준다
export async function bundleAs(who: Who, gameId: string, names: string[]): Promise<number> {
  const supabase = await clientAs(who);
  const { data: rows, error } = await supabase
    .from("attendees")
    .select("id, name_snapshot")
    .eq("game_id", gameId)
    .in("name_snapshot", names);
  if (error) throw error;
  const { data, error: re } = await supabase.rpc("bundle_attendees", {
    p_game: gameId,
    p_attendee_ids: (rows ?? []).map((r) => r.id),
  });
  if (re) throw re;
  return data as number;
}

// 테스트 전용: 그 사용자가 publish_game RPC로 지금 초안을 게시한다
export async function publishAs(who: Who, gameId: string) {
  const supabase = await clientAs(who);
  const { error } = await supabase.rpc("publish_game", { p_game: gameId });
  if (error) throw error;
}

// 테스트 전용: 그 사용자가 add_goal RPC로 골을 기록한다. order: 쿼터 순서, scorer: 참석자 이름(모름이면 null).
// agoSeconds를 주면 기록 시각만 그만큼 앞으로 당긴다. 골 id를 돌려준다
export async function addGoalAs(
  who: Who,
  gameId: string,
  g: { order: number; side: TeamLabel; scorer: string | null; agoSeconds?: number },
): Promise<string> {
  const supabase = await clientAs(who);
  const [{ data: match, error: me }, { data: side, error: se }] = await Promise.all([
    supabase.from("matches").select("id").eq("game_id", gameId).eq("order_index", g.order).single(),
    supabase.from("sides").select("id").eq("game_id", gameId).eq("label", g.side).single(),
  ]);
  if (me || se) throw me ?? se;
  let scorerId: string | null = null;
  if (g.scorer !== null) {
    const { data: a, error: ae } = await supabase
      .from("attendees")
      .select("id")
      .eq("game_id", gameId)
      .eq("name_snapshot", g.scorer)
      .single();
    if (ae) throw ae;
    scorerId = a.id;
  }
  const { data, error } = await supabase.rpc("add_goal", {
    p_match: match.id,
    p_side: side.id,
    p_scorer: scorerId,
    p_client_op_id: crypto.randomUUID(),
  });
  if (error) throw error;
  const goalId = data as string;
  if (g.agoSeconds) await backdateGoal(goalId, g.agoSeconds);
  return goalId;
}
