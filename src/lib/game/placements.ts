export type Slot = {
  attendeeId: string;
  role: "field" | "bench";
  pos: string | null;
  x: number;
  d: number;
};

type PresetSlot = { pos: string; x: number; d: number };

const field = (attendeeId: string, p: PresetSlot): Slot => ({
  attendeeId,
  role: "field",
  pos: p.pos,
  x: p.x,
  d: p.d,
});

const bench = (attendeeId: string): Slot => ({
  attendeeId,
  role: "bench",
  pos: null,
  x: 0,
  d: 0,
});

// 기본 배치. L > k 면 벤치 b명을 출전 회차마다 순환시킨다
export function defaultSlots(
  members: string[],
  preset: PresetSlot[],
  appearance: number,
): Slot[] {
  const L = members.length;
  const k = preset.length;
  if (L <= k) return members.map((id, i) => field(id, preset[i]));

  const b = L - k;
  // JS % 는 음수가 나올 수 있어 정규화한다
  const start = (((L - b - appearance * b) % L) + L) % L;
  const benchSet = new Set<number>();
  for (let j = 0; j < b; j++) benchSet.add((start + j) % L);

  let slot = 0;
  return members.map((id, i) => (benchSet.has(i) ? bench(id) : field(id, preset[slot++])));
}

// 경기 인원이 바뀌면 새 프리셋 길이에 맞춘다. 사라지는 사람은 없다
export function reflowSlots(slots: Slot[], preset: PresetSlot[]): Slot[] {
  const k = preset.length;
  const fields = slots.filter((s) => s.role === "field");
  const benches = slots.filter((s) => s.role === "bench");

  if (fields.length > k) {
    return [...fields.slice(0, k), ...fields.slice(k).map((s) => bench(s.attendeeId)), ...benches];
  }
  const fill = benches.slice(0, k - fields.length);
  const filled = fill.map((s, i) => field(s.attendeeId, preset[fields.length + i]));
  return [...fields, ...filled, ...benches.slice(fill.length)];
}

// 같은 attendeeId 의 배치를 복사한다. 복사할 원본이 없으면 null
export function copySlots(from: Slot[], to: Slot[]): Slot[] | null {
  if (from.length === 0) return null;
  const byId = new Map(from.map((s) => [s.attendeeId, s]));
  return to.map((s) => {
    const f = byId.get(s.attendeeId);
    return f ? { ...s, role: f.role, pos: f.pos, x: f.x, d: f.d } : s;
  });
}

// 두 선수의 role·pos·x·d 를 맞바꾼다 (필드↔벤치 포함)
export function swapSlots(slots: Slot[], a: string, b: string): Slot[] {
  const sa = slots.find((s) => s.attendeeId === a);
  const sb = slots.find((s) => s.attendeeId === b);
  if (!sa || !sb) return slots;
  return slots.map((s) => {
    if (s === sa) return { ...s, role: sb.role, pos: sb.pos, x: sb.x, d: sb.d };
    if (s === sb) return { ...s, role: sa.role, pos: sa.pos, x: sa.x, d: sa.d };
    return s;
  });
}

type Side = "top" | "bottom" | "single";

// 팀 기준 깊이 d 를 화면 위에서의 y(%)로 바꾼다
export function toTop(d: number, side: Side): number {
  if (side === "single") return 94 - d * 86;
  const y = 95 - d * 45;
  return side === "bottom" ? y : 100 - y;
}

// 화면 y(%)를 팀 기준 깊이 d 로 되돌린다
export function fromTop(y: number, side: Side): number {
  const d = side === "single" ? (94 - y) / 86 : ((side === "bottom" ? y : 100 - y) - 95) / -45;
  const max = side === "single" ? 1.02 : 1.05;
  return Math.min(max, Math.max(-0.02, d));
}
