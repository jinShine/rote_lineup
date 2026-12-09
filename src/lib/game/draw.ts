import type { TeamLabel } from "@/lib/teamColors";
import type { TeamCount } from "./formats";
import { packChunks, teamSizes } from "./bundles";
import { defaultSlots, type Slot } from "./placements";

const LABELS: TeamLabel[] = ["A", "B", "C"];

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// 묶음(같은 번호)과 혼자인 사람을 덩어리로 만든다. 묶음 안 순서는 입력 순서를 따른다
function toChunks(ids: string[], bundles: Map<string, number>): string[][] {
  const byBundle = new Map<number, string[]>();
  const chunks: string[][] = [];
  for (const id of ids) {
    const b = bundles.get(id);
    if (b == null) {
      chunks.push([id]);
      continue;
    }
    const g = byBundle.get(b);
    if (g) g.push(id);
    else {
      const created = [id];
      byBundle.set(b, created);
      chunks.push(created);
    }
  }
  return chunks;
}

// 덩어리를 섞고 큰 것부터, 남은 용량이 충분한 팀 중 인원이 가장 적은 팀(동률은 무작위)에 넣는다. 막히면 null
function placeChunks(chunks: string[][], caps: number[], rand: () => number): string[][][] | null {
  const order = shuffle(chunks, rand).sort((a, b) => b.length - a.length);
  const filled = caps.map(() => 0);
  const placed: string[][][] = caps.map(() => []);
  for (const chunk of order) {
    const fits = caps.map((_, t) => t).filter((t) => caps[t] - filled[t] >= chunk.length);
    if (fits.length === 0) return null;
    const least = Math.min(...fits.map((t) => filled[t]));
    const pool = fits.filter((t) => filled[t] === least);
    const t = pool[Math.floor(rand() * pool.length)];
    placed[t].push(chunk);
    filled[t] += chunk.length;
  }
  return placed;
}

// 묶음이 있는 추첨. 같은 묶음은 한 팀에 연속으로 넣고 팀 간 인원 차이는 1 이하
function drawWithBundles(
  ids: string[],
  teamCount: TeamCount,
  rand: () => number,
  bundles: Map<string, number>,
): Record<TeamLabel, string[]> {
  const chunks = toChunks(ids, bundles);
  const caps = teamSizes(ids.length, teamCount);
  const fit = packChunks(chunks.map((c) => c.length), caps);
  // 고르게 나눌 수 없는 묶음(추첨 뒤 참석자 제외 등)이면 막다른 길을 만들지 않고 묶음 없이 뽑는다
  if (!fit) return legacyDraw(ids, teamCount, rand);
  let placed: string[][][] | null = null;
  for (let attempt = 0; attempt < 50 && !placed; attempt++) placed = placeChunks(chunks, caps, rand);
  if (!placed) {
    // 무작위 배치가 계속 막히면 결정적 배치를 만들고 덩어리 순서만 섞는다
    placed = caps.map(() => []);
    chunks.forEach((c, i) => placed![fit[i]].push(c));
  }
  const teams: Record<TeamLabel, string[]> = { A: [], B: [], C: [] };
  placed.forEach((teamChunks, t) => {
    teams[LABELS[t]] = shuffle(teamChunks, rand).flat();
  });
  return teams;
}

// 섞은 뒤 A, B, (C) 순서로 돌려 담는다. 팀 간 인원 차이는 1 이하
export function drawTeams(
  ids: string[],
  teamCount: TeamCount,
  rand: () => number = Math.random,
  bundles?: Map<string, number>,
): Record<TeamLabel, string[]> {
  // 팀 수의 2배 미만이면 추첨 대상이 아니므로 묶음을 무시한다(checkBundles 판정 범위와 같다)
  if (bundles && bundles.size > 0 && ids.length >= teamCount * 2) return drawWithBundles(ids, teamCount, rand, bundles);
  return legacyDraw(ids, teamCount, rand);
}

// 묶음 없는 추첨: 섞은 뒤 돌려 담는다
function legacyDraw(ids: string[], teamCount: TeamCount, rand: () => number): Record<TeamLabel, string[]> {
  const shuffled = shuffle(ids, rand);
  const teams: Record<TeamLabel, string[]> = { A: [], B: [], C: [] };
  shuffled.forEach((id, i) => teams[LABELS[i % teamCount]].push(id));
  return teams;
}

// 두 사람의 팀과 순서를 맞바꾼다
export function swapAcross(
  teams: Record<TeamLabel, string[]>,
  a: string,
  b: string,
): Record<TeamLabel, string[]> {
  const next: Record<TeamLabel, string[]> = {
    A: [...teams.A],
    B: [...teams.B],
    C: [...teams.C],
  };
  const find = (id: string) => {
    for (const t of LABELS) {
      const i = next[t].indexOf(id);
      if (i >= 0) return { t, i };
    }
    return null;
  };
  const pa = find(a);
  const pb = find(b);
  if (!pa || !pb) return next;
  next[pa.t][pa.i] = b;
  next[pb.t][pb.i] = a;
  return next;
}

// apply_draw RPC 입력. 이름은 DB 컬럼(jsonb 키)에 맞춘다
export type DrawAssign = { attendee_id: string; label: TeamLabel; order: number };
export type DrawSlot = {
  match_id: string;
  attendee_id: string;
  role: "field" | "bench";
  pos: string | null;
  x: number;
  d: number;
};
export type DrawMatch = { id: string; home: TeamLabel; away: TeamLabel };

type Pairing = { home: TeamLabel; away: TeamLabel };
type PresetSlot = { pos: string; x: number; d: number };

// 쿼터 m의 두 팀(홈 → 원정) 기본 배치. 팀의 출전 회차(appearance)는 그 팀이 앞선 쿼터(prior)에 나온 횟수다
export function matchDefaultSlots(
  teams: Record<TeamLabel, string[]>,
  prior: Pairing[],
  m: Pairing,
  preset: PresetSlot[],
): Slot[] {
  return [m.home, m.away].flatMap((label) => {
    const appearance = prior.filter((p) => p.home === label || p.away === label).length;
    return defaultSlots(teams[label], preset, appearance);
  });
}

// 팀 배정과 모든 쿼터의 기본 배치를 만든다. matches는 order_index 순서
export function buildDrawPayload(
  teams: Record<TeamLabel, string[]>,
  matches: DrawMatch[],
  preset: PresetSlot[],
): { assign: DrawAssign[]; slots: DrawSlot[] } {
  const assign = LABELS.flatMap((label) => teams[label].map((id, order) => ({ attendee_id: id, label, order })));
  const slots: DrawSlot[] = matches.flatMap((m, i) =>
    matchDefaultSlots(teams, matches.slice(0, i), m, preset).map((s) => ({
      match_id: m.id,
      attendee_id: s.attendeeId,
      role: s.role,
      pos: s.pos,
      x: s.x,
      d: s.d,
    })),
  );
  return { assign, slots };
}
