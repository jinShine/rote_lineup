"use client";

import { useSyncExternalStore } from "react";
import { DRAFT_KEY, DRAFT_OPENED_KEY, parseDraft, type Draft } from "./draft";

const EVENT = "rote:draft";

// localStorage를 못 쓰는 경우(카톡 인앱·사생활 보호 모드)에만 이번 화면에서 쓰는 값. undefined = 메모리에 없음
let memory: { raw: string | null } | undefined;
let openedMemory = false;

function readRaw(): string | null {
  if (memory) return memory.raw;
  try {
    return window.localStorage.getItem(DRAFT_KEY);
  } catch {
    return null;
  }
}

// 원문이 같으면 같은 객체를 돌려준다(useSyncExternalStore 무한 렌더 방지)
let cache: { raw: string | null; draft: Draft | null } | undefined;
function snapshot(): Draft | null {
  const raw = readRaw();
  if (cache && cache.raw === raw) return cache.draft;
  const draft = raw === null ? null : parseDraft(raw);
  cache = { raw, draft };
  return draft;
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

// undefined = 서버 렌더·하이드레이션 전, null = 초안 없음(또는 깨진 값)
export function useDraft(): Draft | null | undefined {
  return useSyncExternalStore(subscribe, snapshot, () => undefined);
}

function write(raw: string | null) {
  try {
    if (raw === null) window.localStorage.removeItem(DRAFT_KEY);
    else window.localStorage.setItem(DRAFT_KEY, raw);
    memory = undefined;
  } catch {
    // 저장하지 못해도 이번 화면에서는 이어서 쓴다
    memory = { raw };
  }
  window.dispatchEvent(new Event(EVENT));
}

export function saveDraft(d: Draft): void {
  write(JSON.stringify(d));
}

export function clearDraft(): void {
  write(null);
}

// 처음 연 기기에서만 true. 저장하지 못하면 이번 화면에서 한 번만 true
export function claimDraftOpened(): boolean {
  try {
    if (window.localStorage.getItem(DRAFT_OPENED_KEY) !== null) return false;
    window.localStorage.setItem(DRAFT_OPENED_KEY, "1");
    return true;
  } catch {
    if (openedMemory) return false;
    openedMemory = true;
    return true;
  }
}
