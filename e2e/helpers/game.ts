import { createServerClient } from "@supabase/ssr";
import { loadEnvConfig } from "@next/env";
import { DEFAULT_FORMAT, type PeriodMode, type Sport, type TeamCount } from "../../src/lib/game/formats";
import { pairingAt, recommendPeriods, TIME_DEFAULTS } from "../../src/lib/game/periods";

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
