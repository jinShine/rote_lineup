"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import type { ExcludeFill, ExcludeRow } from "@/lib/game/exclude";

type Props = {
  name: string;
  rows: ExcludeRow[];
  // 경기 단위("쿼터"·"하프")
  unit?: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (fills: ExcludeFill[]) => void;
};

// 추첨 뒤 제외 확인(스펙 §9.2). 제외자가 뛰기로 한 쿼터마다 빈자리를 채울 같은 팀 벤치 선수를 고른다.
// 기본은 첫 번째 벤치 선수, 벤치가 없거나 득점 기록이 있는 쿼터면 "비워두기". 선택은 색과 함께 ✓ 글자로 보인다
export function ExcludeSheet({ name, rows, unit = "쿼터", busy, onClose, onSubmit }: Props) {
  const [picked, setPicked] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(rows.map((r) => [r.matchId, r.recorded ? null : (r.candidates[0]?.id ?? null)])),
  );

  const submit = () => onSubmit(rows.map((r) => ({ matchId: r.matchId, attendeeId: picked[r.matchId] ?? null })));

  return (
    <Sheet open onClose={onClose} title={`${name}님을 이번 경기에서 제외할까요?`}>
      {rows.length > 0 && (
        <>
          <p className="break-keep text-[13px] text-sub">뛰기로 한 {unit}의 빈자리를 채울 사람을 골라주세요</p>
          <ul className="mt-3 flex flex-col gap-2.5">
            {rows.map((r) => {
              const title = r.pos ? `${r.label} · ${r.pos}` : r.label;
              const options = [...r.candidates, { id: null, name: "비워두기" }];
              return (
                <li key={r.matchId} className="rounded-[14px] border border-line bg-bg/40 p-3">
                  <p className="mb-2 text-sm font-extrabold">
                    {title}
                    {r.recorded && <span className="font-bold text-sub"> · 기록 있음</span>}
                  </p>
                  <div role="radiogroup" aria-label={title} className="grid grid-cols-3 gap-2">
                    {options.map((o) => {
                      const on = (picked[r.matchId] ?? null) === o.id;
                      return (
                        <button
                          key={o.id ?? "none"}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setPicked((p) => ({ ...p, [r.matchId]: o.id }))}
                          className={`min-h-11 min-w-0 rounded-xl px-1.5 py-2.5 text-center text-[13px] font-bold ${
                            on ? "bg-lime text-bg" : "bg-card2"
                          } ${o.id === null && !on ? "text-sub" : ""}`}
                        >
                          <span className="block truncate">
                            {on && <span aria-hidden="true">✓ </span>}
                            {o.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div className="mt-4 flex gap-2">
        <Button variant="secondary" className="w-2/5! shrink-0" onClick={onClose}>
          취소
        </Button>
        <Button variant="primary" className="bg-danger! text-bg!" disabled={busy} onClick={submit}>
          제외하기
        </Button>
      </div>
    </Sheet>
  );
}
