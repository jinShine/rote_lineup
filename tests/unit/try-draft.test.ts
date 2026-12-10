import { describe, expect, it } from "vitest";
import {
  newDraft,
  parseDraft,
  readRoster,
  setPeriodMode,
  setSport,
  setTeamCount,
  withRoster,
  withSetup,
  drawDraft,
  swapInMatch,
  setPosInMatch,
  toImportPayload,
  type Draft,
} from "@/lib/try/draft";
import { buildDrawPayload, drawTeams } from "@/lib/game/draw";
import { PRESETS } from "@/lib/game/formats";
import { pairingAt, recommendPeriods } from "@/lib/game/periods";

// 고정 난수열
function seeded(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function rostered(n: number, teamCount: 2 | 3 = 2): Draft {
  const text = Array.from({ length: n }, (_, i) => `선수${i + 1}`).join(",");
  const d = withSetup(newDraft(), { ...newDraft().setup, teamCount });
  const r = readRoster(text, teamCount);
  if (!r.ok) throw new Error(r.message);
  return withRoster(d, text, r.players);
}

describe("newDraft", () => {
  it("defaults to futsal 5v5 two teams quarter 15/120/15", () => {
    const d = newDraft();
    expect(d.v).toBe(1);
    expect(d.step).toBe("setup");
    expect(d.setup).toEqual({ sport: "futsal", format: 5, teamCount: 2, periodMode: "quarter", qmin: 15, rental: 120, brk: 15 });
    expect(d.teams).toBeNull();
    expect(d.matches).toEqual([]);
  });
});

describe("parseDraft", () => {
  it("round-trips JSON", () => {
    const d = drawDraft(rostered(10), seeded());
    expect(parseDraft(JSON.stringify(d))).toEqual(d);
    expect(parseDraft(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
  it("rejects other versions and malformed values", () => {
    expect(parseDraft('{"v":2}')).toBeNull();
    expect(parseDraft("{")).toBeNull();
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft(42)).toBeNull();
    const bad = { ...newDraft(), teams: { A: ["p1"], D: ["p2"] } };
    expect(parseDraft(JSON.stringify(bad))).toBeNull();
  });
  it("parseDraft keeps a uuid importId and accepts older drafts without one", () => {
    const id = "33333333-3333-4333-8333-333333333333";
    expect(parseDraft(JSON.stringify({ ...newDraft(), importId: id }))?.importId).toBe(id);
    const old = parseDraft(JSON.stringify(newDraft()));
    expect(old).not.toBeNull();
    expect(old).not.toHaveProperty("importId");
    // uuid가 아니면 버리고 초안은 살린다
    const bad = parseDraft(JSON.stringify({ ...newDraft(), importId: "x" }));
    expect(bad).not.toBeNull();
    expect(bad).not.toHaveProperty("importId");
  });
});

describe("setup helpers", () => {
  it("setSport resets format, mode and quarter minutes", () => {
    const s = setSport(newDraft().setup, "soccer");
    expect(s).toMatchObject({ sport: "soccer", format: 11, periodMode: "quarter", qmin: 25 });
  });
  it("setTeamCount to 3 drops half mode", () => {
    const soccer = setPeriodMode(setSport(newDraft().setup, "soccer"), "half");
    expect(soccer).toMatchObject({ periodMode: "half", qmin: 40 });
    expect(setTeamCount(soccer, 3)).toMatchObject({ teamCount: 3, periodMode: "quarter", qmin: 25 });
    expect(setTeamCount(soccer, 2).periodMode).toBe("half");
  });
  it("withSetup and withRoster clear teams and matches", () => {
    const drawn = drawDraft(rostered(10), seeded());
    expect(drawn.teams).not.toBeNull();
    const a = withSetup(drawn, { ...drawn.setup, format: 6 });
    expect(a.teams).toBeNull();
    expect(a.matches).toEqual([]);
    const b = withRoster(drawn, "가,나,다,라", [{ key: "p1", name: "가" }]);
    expect(b.teams).toBeNull();
    expect(b.matches).toEqual([]);
    expect(b.rosterText).toBe("가,나,다,라");
  });
});

describe("readRoster", () => {
  it("splits commas and newlines and trims", () => {
    const r = readRoster("김민수, 이준호\n박서진\n\n최강", 2);
    expect(r).toEqual({
      ok: true,
      players: [
        { key: "p1", name: "김민수" },
        { key: "p2", name: "이준호" },
        { key: "p3", name: "박서진" },
        { key: "p4", name: "최강" },
      ],
    });
  });
  it("blocks duplicates", () => {
    const msg = "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요";
    expect(readRoster("김민수,김민수,a,b", 2)).toEqual({ ok: false, message: msg });
    // NFC와 NFD 표기도 같은 이름
    expect(readRoster(`${"김".normalize("NFC")}민수,${"김".normalize("NFD")}민수,a,b`, 2)).toEqual({ ok: false, message: msg });
  });
  it("requires teamCount*2", () => {
    expect(readRoster("a,b,c,d,e", 3)).toEqual({ ok: false, message: "참석자가 6명 이상이어야 추첨할 수 있어요" });
  });
  it("rejects names over 30 chars", () => {
    expect(readRoster(`${"가".repeat(31)},b,c,d`, 2)).toEqual({ ok: false, message: "이름은 1~30자로 적어주세요." });
  });
  it("rejects more than 60 players", () => {
    const text = Array.from({ length: 61 }, (_, i) => `n${i}`).join(",");
    expect(readRoster(text, 2)).toEqual({ ok: false, message: "참석자는 60명까지 넣을 수 있어요" });
  });
});

describe("drawDraft", () => {
  it("matches login draw for same rand", () => {
    const d = rostered(11);
    const out = drawDraft(d, seeded(3));
    const keys = d.players.map((p) => p.key);
    const teams = drawTeams(keys, 2, seeded(3));
    const n = recommendPeriods(d.setup).n;
    const matches = Array.from({ length: n }, (_, i) => {
      const [home, away] = pairingAt(2, i);
      return { id: String(i), home, away };
    });
    const expected = buildDrawPayload(teams, matches, PRESETS.futsal[5]).slots;
    expect(out.step).toBe("draw");
    expect(out.current).toBe(0);
    expect(out.teams).toEqual(teams);
    expect(out.matches).toHaveLength(n);
    out.matches.forEach((m, i) => {
      const got = m.slots.map((s) => ({ match_id: String(i), attendee_id: s.attendeeId, role: s.role, pos: s.pos, x: s.x, d: s.d }));
      expect(got).toEqual(expected.filter((s) => s.match_id === String(i)));
    });
  });
  it("3 teams 6 players creates A-B, B-C, A-C cycle", () => {
    const out = drawDraft(rostered(6, 3), seeded());
    expect(out.matches.slice(0, 3).map((m) => [m.home, m.away])).toEqual([["A", "B"], ["B", "C"], ["A", "C"]]);
  });
  it("swapInMatch swaps field and bench only in that quarter", () => {
    const out = drawDraft(rostered(13), seeded());
    const m0 = out.matches[0];
    const field = m0.slots.find((s) => s.role === "field" && s.pos === "DF")!;
    const bench = m0.slots.find((s) => s.role === "bench")!;
    const swapped = swapInMatch(out, 0, field.attendeeId, bench.attendeeId);
    const after = (i: number, key: string) => swapped.matches[i].slots.find((s) => s.attendeeId === key)!;
    expect(after(0, bench.attendeeId)).toMatchObject({ role: "field", pos: "DF" });
    expect(after(0, field.attendeeId).role).toBe("bench");
    expect(swapped.matches[1]).toEqual(out.matches[1]);
  });
  it("setPosInMatch changes one player's pos in one quarter", () => {
    const out = drawDraft(rostered(10), seeded());
    const key = out.matches[0].slots.find((s) => s.role === "field")!.attendeeId;
    const next = setPosInMatch(out, 0, key, "MF");
    expect(next.matches[0].slots.find((s) => s.attendeeId === key)!.pos).toBe("MF");
    expect(next.matches[1]).toEqual(out.matches[1]);
  });
});

describe("toImportPayload", () => {
  it("maps keys and omits unused team C", () => {
    const out = drawDraft(rostered(10), seeded());
    const p = toImportPayload(out)!;
    expect(p.v).toBe(1);
    expect(p.setup).toEqual({ sport: "futsal", period_mode: "quarter", format: 5, team_count: 2, qmin: 15, rental: 120, brk: 15 });
    expect(Object.keys(p.teams)).toEqual(["A", "B"]);
    expect(p.players).toHaveLength(10);
    expect(p.matches).toHaveLength(out.matches.length);
    expect(p.matches[0].slots[0]).toEqual({
      key: out.matches[0].slots[0].attendeeId,
      role: out.matches[0].slots[0].role,
      pos: out.matches[0].slots[0].pos,
      x: out.matches[0].slots[0].x,
      d: out.matches[0].slots[0].d,
    });
  });
  it("toImportPayload null before draw", () => {
    expect(toImportPayload(rostered(10))).toBeNull();
  });
});
