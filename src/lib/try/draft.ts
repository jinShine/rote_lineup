import { drawTeams, matchDefaultSlots } from "@/lib/game/draw";
import { DEFAULT_FORMAT, FORMATS, PRESETS, canUseHalf, type PeriodMode, type Sport, type TeamCount } from "@/lib/game/formats";
import { pairingAt, qminDefault, recommendPeriods, TIME_DEFAULTS } from "@/lib/game/periods";
import { swapSlots, type Slot } from "@/lib/game/placements";
import { splitNames } from "@/lib/names";
import { reasonCopy } from "@/lib/reason-copy";
import type { TeamLabel } from "@/lib/teamColors";
import { NAME_MAX, normalizeName, UUID_RE } from "@/lib/validate";

export const DRAFT_KEY = "rote:draft:v1";
export const DRAFT_OPENED_KEY = "rote:draft:opened";
export const DRAFT_PLAYERS_MAX = 60;

export type DraftStep = "setup" | "roster" | "draw" | "lineup";
export const STEP_LABELS: Record<DraftStep, string> = { setup: "설정", roster: "명단", draw: "추첨", lineup: "배치" };

export type DraftSetup = {
  sport: Sport;
  format: number;
  teamCount: TeamCount;
  periodMode: PeriodMode;
  qmin: number;
  rental: number;
  brk: number;
};
export type DraftPlayer = { key: string; name: string };
export type DraftMatch = { home: TeamLabel; away: TeamLabel; slots: Slot[] };
export type Draft = {
  v: 1;
  step: DraftStep;
  setup: DraftSetup;
  rosterText: string;
  players: DraftPlayer[];
  teams: Record<TeamLabel, string[]> | null;
  matches: DraftMatch[];
  current: number;
  // 게시(import_draft) 재전송 식별자. 처음 보내기 전에 만들어 저장하고 다시 보낼 때도 같은 값을 쓴다
  importId?: string;
};

const LABELS: TeamLabel[] = ["A", "B", "C"];
const STEPS: DraftStep[] = ["setup", "roster", "draw", "lineup"];

export function newDraft(): Draft {
  return {
    v: 1,
    step: "setup",
    setup: {
      sport: "futsal",
      format: DEFAULT_FORMAT.futsal,
      teamCount: 2,
      periodMode: "quarter",
      qmin: TIME_DEFAULTS.quarter.futsal,
      rental: TIME_DEFAULTS.rental,
      brk: TIME_DEFAULTS.brk,
    },
    rosterText: "",
    players: [],
    teams: null,
    matches: [],
    current: 0,
  };
}

// 저장값 모양 검사. 틀리면 null(호출한 쪽이 새 초안으로 시작한다)
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isStrArr = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");

function parseSetup(x: unknown): DraftSetup | null {
  if (!isObj(x)) return null;
  const { sport, format, teamCount, periodMode, qmin, rental, brk } = x;
  if (sport !== "futsal" && sport !== "soccer") return null;
  if (typeof format !== "number" || !FORMATS[sport].includes(format)) return null;
  if (teamCount !== 2 && teamCount !== 3) return null;
  if (periodMode !== "quarter" && periodMode !== "half") return null;
  if (!isNum(qmin) || !isNum(rental) || !isNum(brk)) return null;
  return { sport, format, teamCount, periodMode, qmin, rental, brk };
}

function parseSlot(x: unknown): Slot | null {
  if (!isObj(x)) return null;
  const { attendeeId, role, pos, x: px, d } = x;
  if (typeof attendeeId !== "string" || (role !== "field" && role !== "bench")) return null;
  if (pos !== null && typeof pos !== "string") return null;
  if (!isNum(px) || !isNum(d)) return null;
  return { attendeeId, role, pos, x: px, d };
}

export function parseDraft(raw: unknown): Draft | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isObj(value) || value.v !== 1) return null;
  if (!STEPS.includes(value.step as DraftStep)) return null;
  const setup = parseSetup(value.setup);
  if (!setup || typeof value.rosterText !== "string") return null;
  if (!Array.isArray(value.players)) return null;
  const players: DraftPlayer[] = [];
  for (const p of value.players) {
    if (!isObj(p) || typeof p.key !== "string" || typeof p.name !== "string") return null;
    players.push({ key: p.key, name: p.name });
  }
  let teams: Record<TeamLabel, string[]> | null = null;
  if (value.teams !== null) {
    if (!isObj(value.teams)) return null;
    if (Object.keys(value.teams).some((k) => !LABELS.includes(k as TeamLabel))) return null;
    teams = { A: [], B: [], C: [] };
    for (const l of LABELS) {
      const t = value.teams[l];
      if (t === undefined) continue;
      if (!isStrArr(t)) return null;
      teams[l] = t;
    }
  }
  if (!Array.isArray(value.matches)) return null;
  const matches: DraftMatch[] = [];
  for (const m of value.matches) {
    if (!isObj(m) || !LABELS.includes(m.home as TeamLabel) || !LABELS.includes(m.away as TeamLabel) || !Array.isArray(m.slots)) return null;
    const slots: Slot[] = [];
    for (const s of m.slots) {
      const slot = parseSlot(s);
      if (!slot) return null;
      slots.push(slot);
    }
    matches.push({ home: m.home as TeamLabel, away: m.away as TeamLabel, slots });
  }
  if (!isNum(value.current)) return null;
  const current = Math.min(Math.max(0, Math.trunc(value.current)), Math.max(0, matches.length - 1));
  const draft: Draft = { v: 1, step: value.step as DraftStep, setup, rosterText: value.rosterText, players, teams, matches, current };
  // 예전 초안에는 없다. uuid가 아니면 버린다(초안은 살린다)
  if (typeof value.importId === "string" && UUID_RE.test(value.importId)) draft.importId = value.importId;
  return draft;
}

// GameSetupForm.changeSport와 같은 규칙
export function setSport(s: DraftSetup, sport: Sport): DraftSetup {
  return { ...s, sport, format: DEFAULT_FORMAT[sport], periodMode: "quarter", qmin: TIME_DEFAULTS.quarter[sport] };
}

// 전후반은 2팀 축구에서만 쓴다
export function setTeamCount(s: DraftSetup, n: TeamCount): DraftSetup {
  if (s.periodMode === "half" && !canUseHalf(s.sport, n)) {
    return { ...s, teamCount: n, periodMode: "quarter", qmin: qminDefault("quarter", s.sport) };
  }
  return { ...s, teamCount: n };
}

export function setPeriodMode(s: DraftSetup, m: PeriodMode): DraftSetup {
  return { ...s, periodMode: m, qmin: qminDefault(m, s.sport) };
}

export function withSetup(d: Draft, setup: DraftSetup): Draft {
  return { ...d, setup, teams: null, matches: [], current: 0 };
}

export type RosterCheck = { ok: true; players: DraftPlayer[] } | { ok: false; message: string };

export function readRoster(text: string, teamCount: TeamCount): RosterCheck {
  const names = splitNames(text).map(normalizeName);
  if (names.some((n) => n.length < 1 || n.length > NAME_MAX)) {
    return { ok: false, message: reasonCopy("invalid_name", { max: NAME_MAX }) };
  }
  if (new Set(names).size !== names.length) {
    return { ok: false, message: "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요" };
  }
  if (names.length > DRAFT_PLAYERS_MAX) return { ok: false, message: `참석자는 ${DRAFT_PLAYERS_MAX}명까지 넣을 수 있어요` };
  if (names.length < teamCount * 2) return { ok: false, message: `참석자가 ${teamCount * 2}명 이상이어야 추첨할 수 있어요` };
  return { ok: true, players: names.map((name, i) => ({ key: `p${i + 1}`, name })) };
}

export function withRoster(d: Draft, text: string, players: DraftPlayer[]): Draft {
  return { ...d, rosterText: text, players, teams: null, matches: [], current: 0 };
}

export function drawDraft(d: Draft, rand: () => number = Math.random): Draft {
  const { setup } = d;
  const teams = drawTeams(
    d.players.map((p) => p.key),
    setup.teamCount,
    rand,
  );
  return { ...d, step: "draw", teams, matches: defaultMatches(setup, teams), current: 0 };
}

// 팀이 정해지면 쿼터·대진·기본 배치는 늘 같게 나온다(난수 없음)
function defaultMatches(setup: DraftSetup, teams: Record<TeamLabel, string[]>): DraftMatch[] {
  const n = recommendPeriods(setup).n;
  const preset = PRESETS[setup.sport][setup.format];
  const pairs = Array.from({ length: n }, (_, i) => {
    const [home, away] = pairingAt(setup.teamCount, i);
    return { home, away };
  });
  return pairs.map((pair, i) => ({ ...pair, slots: matchDefaultSlots(teams, pairs.slice(0, i), pair, preset) }));
}

// 사용자가 배치를 바꿨는지(교체·포지션). 기본 배치 그대로면 다시 추첨해도 잃는 것이 없다
export function lineupEdited(d: Draft): boolean {
  if (!d.teams || d.matches.length === 0) return false;
  return JSON.stringify(d.matches) !== JSON.stringify(defaultMatches(d.setup, d.teams));
}

// 이미 추첨한 명단과 같은 이름들인지(순서 무관)
export function sameRoster(d: Draft, players: DraftPlayer[]): boolean {
  if (!d.teams || players.length !== d.players.length) return false;
  const a = players.map((p) => p.name).sort();
  const b = d.players.map((p) => p.name).sort();
  return a.every((n, i) => n === b[i]);
}

export function sameSetup(a: DraftSetup, b: DraftSetup): boolean {
  return (Object.keys(a) as (keyof DraftSetup)[]).every((k) => a[k] === b[k]);
}

function mapMatch(d: Draft, index: number, fn: (slots: Slot[]) => Slot[]): Draft {
  if (!d.matches[index]) return d;
  return { ...d, matches: d.matches.map((m, i) => (i === index ? { ...m, slots: fn(m.slots) } : m)) };
}

export function swapInMatch(d: Draft, index: number, a: string, b: string): Draft {
  return mapMatch(d, index, (slots) => swapSlots(slots, a, b));
}

export function setPosInMatch(d: Draft, index: number, key: string, pos: string): Draft {
  return mapMatch(d, index, (slots) => slots.map((s) => (s.attendeeId === key ? { ...s, pos } : s)));
}

export type ImportDraftPayload = {
  v: 1;
  setup: { sport: Sport; period_mode: PeriodMode; format: number; team_count: TeamCount; qmin: number; rental: number; brk: number };
  players: { key: string; name: string }[];
  teams: Partial<Record<TeamLabel, string[]>>;
  matches: { home: TeamLabel; away: TeamLabel; slots: { key: string; role: "field" | "bench"; pos: string | null; x: number; d: number }[] }[];
};

export function toImportPayload(d: Draft): ImportDraftPayload | null {
  const { teams } = d;
  if (!teams || d.matches.length === 0) return null;
  const used: Partial<Record<TeamLabel, string[]>> = {};
  for (const l of LABELS.slice(0, d.setup.teamCount)) used[l] = teams[l];
  const s = d.setup;
  return {
    v: 1,
    setup: { sport: s.sport, period_mode: s.periodMode, format: s.format, team_count: s.teamCount, qmin: s.qmin, rental: s.rental, brk: s.brk },
    players: d.players.map((p) => ({ key: p.key, name: p.name })),
    teams: used,
    matches: d.matches.map((m) => ({
      home: m.home,
      away: m.away,
      slots: m.slots.map((x) => ({ key: x.attendeeId, role: x.role, pos: x.pos, x: x.x, d: x.d })),
    })),
  };
}
