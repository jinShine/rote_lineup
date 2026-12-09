import { useSyncExternalStore } from "react";
import type { SharedSnapshot } from "@/lib/game/snapshot";
import type { TeamLabel } from "@/lib/teamColors";

// 보기 링크의 "나는 누구?"(스펙 §9.7). 기기별로 링크마다 기억한다.
// 계약: 저장하는 값은 스냅샷 key("A3")가 아니라 **이름**이다. key는 다시 추첨하면 다른 사람을 가리키므로
// key를 저장하면 재추첨 뒤 남의 쿼터를 "내 쿼터"로 보여주게 된다. 이름은 경기 안에서 유일하다(게스트 이름도 검증)
export const meStorageKey = (token: string) => `rote:me:${token}`;
const EVENT = "rote:me";

export type Me = {
  key: string;
  name: string;
  side: TeamLabel;
  // 필드로 뛰는 쿼터(order 순 인덱스). 벤치는 출전으로 세지 않는다
  periods: { index: number; pos: string | null }[];
};

// 이름으로 나를 찾는다. 같은 이름이 둘이면(정상이라면 없다) 앞사람
export function findMe(snapshot: SharedSnapshot, name: string | null): Me | null {
  if (!name) return null;
  const a = snapshot.attendees.find((x) => x.name === name);
  if (!a) return null;
  const matches = [...snapshot.matches].sort((x, y) => x.order - y.order);
  const periods = matches.flatMap((m, index) => {
    const s = m.slots.find((x) => x.key === a.key && x.role === "field");
    return s ? [{ index, pos: s.pos }] : [];
  });
  return { key: a.key, name: a.name, side: a.side, periods };
}

// 저장에 실패한 경우(카톡 인앱·사생활 보호 모드 등)에만 이번 화면에서 쓰는 값
const memory = new Map<string, string | null>();

function read(token: string): string | null {
  const k = meStorageKey(token);
  if (memory.has(k)) return memory.get(k) ?? null;
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

// 서버 렌더·하이드레이션 중에는 "고르지 않음"으로 그리고, 하이드레이션 뒤 저장값으로 바꾼다
export function useStoredMe(token: string): string | null {
  return useSyncExternalStore(subscribe, () => read(token), () => null);
}

export function saveMe(token: string, name: string | null) {
  const k = meStorageKey(token);
  try {
    if (name === null) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, name);
    memory.delete(k);
  } catch {
    // 저장하지 못해도 이번 화면에서는 고른 사람을 쓴다
    memory.set(k, name);
  }
  window.dispatchEvent(new Event(EVENT));
}
