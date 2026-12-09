import { useSyncExternalStore } from "react";

// 라인업 끌기 안내를 한 번 끌어 본 뒤로는 다시 보이지 않게 기억한다(기기별)
export const LINEUP_HINT_KEY = "rote:lineup-hint-dismissed";
const EVENT = "rote:lineup-hint";

function read(): boolean {
  try {
    return window.localStorage.getItem(LINEUP_HINT_KEY) === "1";
  } catch {
    // 저장소를 못 쓰는 브라우저(사생활 보호 모드 등)는 안내를 그대로 보여준다
    return false;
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

// 서버 렌더·하이드레이션 중에는 "숨김"으로 그린다(이미 숨긴 사람에게 안내가 깜빡이지 않게)
export function useLineupHintDismissed(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

export function dismissLineupHint() {
  try {
    window.localStorage.setItem(LINEUP_HINT_KEY, "1");
  } catch {
    // 저장하지 못해도 이번 화면에서는 숨긴다
  }
  window.dispatchEvent(new Event(EVENT));
}
