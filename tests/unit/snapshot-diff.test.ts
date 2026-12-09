import { describe, expect, it } from "vitest";
import { snapshotDiff } from "@/lib/game/snapshot-diff";
import type { SharedSnapshot } from "@/lib/game/snapshot";

type Match = SharedSnapshot["matches"][number];

const game: SharedSnapshot["game"] = {
  starts_at: "2026-12-13T10:00:00+00:00",
  venue: null,
  sport: "futsal",
  period_mode: "quarter",
  format: 5,
  team_count: 2,
  quarter_minutes: 15,
};

const attendees: SharedSnapshot["attendees"] = [
  { key: "A1", name: "김민수", side: "A" },
  { key: "A2", name: "이준호", side: "A" },
  { key: "B1", name: "박서진", side: "B" },
  { key: "B2", name: "최유리", side: "B" },
];

// 쿼터마다 필드·벤치가 다른 배치(i로 구분)
const q = (order: number, field: [string, string]): Match => ({
  order,
  home: "A",
  away: "B",
  slots: [
    { key: field[0], role: "field", pos: "GK", x: 50, d: 0.03 },
    { key: field[1], role: "field", pos: "GK", x: 50, d: 0.03 },
    { key: field[0] === "A1" ? "A2" : "A1", role: "bench", pos: null, x: 0, d: 0 },
    { key: field[1] === "B1" ? "B2" : "B1", role: "bench", pos: null, x: 0, d: 0 },
  ],
});

const base: Match[] = [q(0, ["A1", "B1"]), q(1, ["A2", "B1"]), q(2, ["A1", "B2"]), q(3, ["A2", "B2"])];
const snap = (matches: Match[], extra: Partial<SharedSnapshot> = {}): SharedSnapshot => ({ game, attendees, matches, ...extra });
// order만 다시 매긴다(배열 순서 = 새 대진 순서)
const reorder = (ms: Match[]) => ms.map((m, i) => ({ ...m, order: i }));

describe("snapshotDiff", () => {
  it("두 쿼터가 맞바뀌면 '{a} ↔ {b} 순서 변경'", () => {
    const next = reorder([base[2], base[1], base[0], base[3]]);
    expect(snapshotDiff(snap(base), snap(next))).toEqual({ text: "1Q ↔ 3Q 순서 변경", changed: ["1Q", "3Q"] });
  });

  it("셋 이상이 돌면 '대진 순서 변경'", () => {
    const next = reorder([base[1], base[2], base[0], base[3]]);
    expect(snapshotDiff(snap(base), snap(next))).toEqual({ text: "대진 순서 변경", changed: ["1Q", "2Q", "3Q"] });
  });

  it("배치가 바뀐 쿼터가 하나면 '{label} 배치 변경'", () => {
    const next = base.map((m, i) => (i === 1 ? q(1, ["A1", "B1"]) : m));
    expect(snapshotDiff(snap(base), snap(next))).toEqual({ text: "2Q 배치 변경", changed: ["2Q"] });
  });

  it("포지션·좌표만 바뀌어도 배치 변경", () => {
    const moved: Match = { ...base[3], slots: base[3].slots.map((s, i) => (i === 0 ? { ...s, x: 20 } : s)) };
    const next = base.map((m, i) => (i === 3 ? moved : m));
    expect(snapshotDiff(snap(base), snap(next))).toEqual({ text: "4Q 배치 변경", changed: ["4Q"] });
  });

  it("여러 쿼터 배치가 바뀌면 '{n}개 쿼터 변경'", () => {
    const next = base.map((m, i) => (i === 0 ? q(0, ["A2", "B2"]) : i === 2 ? q(2, ["A2", "B1"]) : m));
    expect(snapshotDiff(snap(base), snap(next))).toEqual({ text: "2개 쿼터 변경", changed: ["1Q", "3Q"] });
  });

  it("쿼터 수가 바뀌면 '쿼터 {n}개로 변경'", () => {
    expect(snapshotDiff(snap(base), snap(base.slice(0, 3)))).toEqual({ text: "쿼터 3개로 변경", changed: [] });
    const more = [...base, q(4, ["A1", "B1"])];
    expect(snapshotDiff(snap(base), snap(more))).toEqual({ text: "쿼터 5개로 변경", changed: ["5Q"] });
  });

  it("key가 바뀌어도(다시 추첨) 같은 사람·같은 자리면 바뀌지 않은 것", () => {
    // 같은 사람에게 다른 key를 준다
    const renamed: SharedSnapshot["attendees"] = [
      { key: "A2", name: "김민수", side: "A" },
      { key: "A1", name: "이준호", side: "A" },
      { key: "B1", name: "박서진", side: "B" },
      { key: "B2", name: "최유리", side: "B" },
    ];
    const swapKey = (k: string) => (k === "A1" ? "A2" : k === "A2" ? "A1" : k);
    const next = base.map((m) => ({ ...m, slots: m.slots.map((s) => ({ ...s, key: swapKey(s.key) })) }));
    expect(snapshotDiff(snap(base), snap(next, { attendees: renamed }))).toEqual({ text: "", changed: [] });
  });

  it("같으면 빈 글", () => {
    expect(snapshotDiff(snap(base), snap(reorder(base)))).toEqual({ text: "", changed: [] });
  });

  it("하프 경기는 periodLabel로 이름을 붙인다", () => {
    const half = { ...game, period_mode: "half" as const };
    const two = base.slice(0, 2);
    expect(snapshotDiff(snap(two, { game: half }), snap(reorder([two[1], two[0]]), { game: half }))).toEqual({
      text: "전반 ↔ 후반 순서 변경",
      changed: ["전반", "후반"],
    });
  });

  it("하프 경기는 개수도 하프로 센다: '{n}하프로 변경'·'{n}개 하프 변경'", () => {
    const half = { ...game, period_mode: "half" as const };
    expect(snapshotDiff(snap(base, { game: half }), snap(base.slice(0, 3), { game: half })).text).toBe("3하프로 변경");
    // 하프 2개는 periods.ts처럼 "전후반"
    expect(snapshotDiff(snap(base, { game: half }), snap(base.slice(0, 2), { game: half })).text).toBe("전후반으로 변경");
    const next = base.map((m, i) => (i === 0 ? q(0, ["A2", "B2"]) : i === 2 ? q(2, ["A2", "B1"]) : m));
    expect(snapshotDiff(snap(base, { game: half }), snap(next, { game: half })).text).toBe("2개 하프 변경");
  });

  it("배치는 같고 시간·장소만 바뀌면 '시간·장소 변경'", () => {
    expect(snapshotDiff(snap(base), snap(base, { game: { ...game, venue: "새 구장" } }))).toEqual({ text: "시간·장소 변경", changed: [] });
    expect(snapshotDiff(snap(base), snap(base, { game: { ...game, starts_at: "2026-12-13T11:00:00+00:00" } })).text).toBe("시간·장소 변경");
  });

  it("배치와 시간·장소가 함께 바뀌면 둘 다 알린다", () => {
    const next = base.map((m, i) => (i === 1 ? q(1, ["A1", "B1"]) : m));
    expect(snapshotDiff(snap(base), snap(next, { game: { ...game, venue: "새 구장" } }))).toEqual({
      text: "2Q 배치 변경 · 시간·장소 변경",
      changed: ["2Q"],
    });
  });

  it("게시한 사람만 다르면(같은 내용 다시 게시) 빈 글", () => {
    expect(snapshotDiff(snap(base), snap(base, { game: { ...game, published_by_name: "박서진" } }))).toEqual({ text: "", changed: [] });
  });
});
