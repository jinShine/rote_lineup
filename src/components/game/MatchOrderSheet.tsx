"use client";

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { TeamBadge } from "@/components/ui/TeamBadge";
import type { QuarterMatch } from "@/components/game/QuarterBar";
import type { PeriodMode } from "@/lib/game/formats";
import { periodLabel } from "@/lib/game/periods";
import type { TeamLabel } from "@/lib/teamColors";

// 이만큼(px) 움직여야 끌기로 본다(그 전에는 아무것도 옮기지 않는다)
const DRAG_SLOP = 5;
// 카드 사이 간격(px). 목록의 gap-2와 같다
const GAP = 8;

type DragStart = { id: string; from: number; pointerId: number; sy: number; rects: DOMRect[]; moved: boolean; to: number };

// "대진 순서 바꾸기" 시트. 부모가 열 때만 렌더해서, 닫았다 열면 옮기던 순서가 남지 않는다
export function MatchOrderSheet({
  matches,
  periodMode,
  teams,
  busy = false,
  onClose,
  onSubmit,
}: {
  matches: QuarterMatch[];
  periodMode: PeriodMode;
  // 이 경기의 팀 라벨. 세 팀이면 카드마다 쉬는 팀을 보여준다
  teams: TeamLabel[];
  // 다른 라인업 작업이 저장 중이면 [저장]을 막는다(눌러도 아무 일 없는 버튼을 두지 않는다)
  busy?: boolean;
  onClose: () => void;
  // 실패하면 시트에 보여줄 문구, 성공하면 null(시트는 부모가 닫는다)
  onSubmit: (ids: string[]) => Promise<string | null>;
}) {
  const [order, setOrder] = useState(() => matches.map((m) => m.id));
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; dy: number; from: number; to: number; step: number } | null>(null);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const start = useRef<DragStart | null>(null);

  const byId = new Map(matches.map((m) => [m.id, m]));
  const originalIndex = new Map(matches.map((m, i) => [m.id, i]));
  const total = matches.length;
  const label = (i: number) => periodLabel(periodMode, i, total);
  const changed = order.some((id, i) => id !== matches[i]?.id);

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= order.length) return;
    setServerError(null);
    setOrder((cur) => {
      const next = [...cur];
      const [id] = next.splice(from, 1);
      next.splice(to, 0, id);
      return next;
    });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>, id: string, from: number) => {
    if (saving) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // 끌기 시작 때 카드 위치를 한 번 재고, 끄는 동안은 이 값으로 놓을 자리를 정한다
    const rects = order.map((oid) => itemRefs.current.get(oid)?.getBoundingClientRect() ?? new DOMRect());
    start.current = { id, from, pointerId: e.pointerId, sy: e.clientY, rects, moved: false, to: from };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.pointerId !== e.pointerId) return;
    const dy = e.clientY - s.sy;
    if (!s.moved && Math.abs(dy) <= DRAG_SLOP) return;
    s.moved = true;
    // 끄는 카드의 가운데가 다른 카드의 가운데를 넘으면 그 자리로 간다
    const mid = (r: DOMRect) => r.top + r.height / 2;
    const center = mid(s.rects[s.from]) + dy;
    let to = s.from;
    while (to + 1 < s.rects.length && center > mid(s.rects[to + 1])) to += 1;
    while (to - 1 >= 0 && center < mid(s.rects[to - 1])) to -= 1;
    s.to = to;
    setDrag({ id: s.id, dy, from: s.from, to, step: s.rects[s.from].height + GAP });
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.pointerId !== e.pointerId) return;
    start.current = null;
    setDrag(null);
    if (s.moved) move(s.from, s.to);
  };

  const onPointerCancel = () => {
    start.current = null;
    setDrag(null);
  };

  // 끄는 동안 다른 카드는 비켜 선다
  const shift = (i: number, id: string): number => {
    if (!drag) return 0;
    if (id === drag.id) return drag.dy;
    if (drag.from < i && i <= drag.to) return -drag.step;
    if (drag.to <= i && i < drag.from) return drag.step;
    return 0;
  };

  const submit = async () => {
    if (!changed || saving || busy) return;
    setSaving(true);
    setServerError(null);
    const message = await onSubmit(order);
    setSaving(false);
    if (message) setServerError(message);
  };

  return (
    <Sheet open onClose={onClose} title="대진 순서 바꾸기">
      <p className="mb-3 break-keep text-[13px] text-sub">≡를 끌거나 ↑↓를 눌러 순서를 바꿔요 · 배치도 함께 옮겨져요</p>
      <ol aria-label="대진 순서" className="mb-3 flex flex-col gap-2">
        {order.map((id, i) => {
          const m = byId.get(id);
          if (!m) return null;
          const rest = teams.length === 3 ? teams.find((t) => t !== m.home && t !== m.away) : undefined;
          const was = originalIndex.get(id) ?? i;
          const dragging = drag?.id === id;
          const dy = shift(i, id);
          return (
            <li
              key={id}
              ref={(el) => {
                if (el) itemRefs.current.set(id, el);
                else itemRefs.current.delete(id);
              }}
              style={{ transform: dy ? `translateY(${dy}px)` : undefined }}
              className={`relative flex min-h-[52px] items-center gap-1 rounded-2xl border bg-card2 pr-1 ${
                dragging ? "z-10 border-text shadow-lg shadow-black/50" : "border-line"
              } ${drag && !dragging ? "transition-transform duration-150" : ""}`}
            >
              {/* 끌기 손잡이: 여기서만 스크롤 대신 끌기(touch-action: none). 키보드·스크린리더는 ↑↓ 버튼을 쓴다 */}
              <div
                data-testid="order-handle"
                aria-hidden="true"
                onPointerDown={(e) => onPointerDown(e, id, i)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                style={{ touchAction: "none" }}
                className={`flex h-11 w-11 shrink-0 select-none items-center justify-center text-xl text-sub [-webkit-touch-callout:none] ${
                  dragging ? "cursor-grabbing" : "cursor-grab"
                }`}
              >
                ≡
              </div>
              <div className="min-w-0 flex-1 py-1.5">
                {/* "{라벨} · A vs B": 팀은 색 배지 안의 글자로도 읽힌다 */}
                <p className="m-0 text-[15px] font-extrabold leading-6 [&>[role=img]]:align-[-3px]">
                  {label(i)}
                  <span className="text-sub">{" · "}</span>
                  <TeamBadge label={m.home} />
                  <span className="text-[13px] font-semibold text-sub">{" vs "}</span>
                  <TeamBadge label={m.away} />
                </p>
                {(rest || was !== i) && (
                  <p className="m-0 mt-0.5 text-xs text-sub">
                    {rest && <span>{rest}팀 쉬어요</span>}
                    {rest && was !== i && <span aria-hidden="true"> · </span>}
                    {was !== i && <span>원래 {label(was)}</span>}
                  </p>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="w-11 px-0! text-base"
                aria-label={`${label(i)} 위로`}
                disabled={i === 0 || saving}
                onClick={() => move(i, i - 1)}
              >
                ↑
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-11 px-0! text-base"
                aria-label={`${label(i)} 아래로`}
                disabled={i === order.length - 1 || saving}
                onClick={() => move(i, i + 1)}
              >
                ↓
              </Button>
            </li>
          );
        })}
      </ol>
      {serverError && (
        <p role="alert" className="mb-2 text-xs font-bold text-danger">
          <span aria-hidden="true">⚠ </span>
          {serverError}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="secondary" className="w-2/5! shrink-0" onClick={onClose}>
          취소
        </Button>
        <Button variant="primary" disabled={!changed || saving || busy} onClick={submit}>
          저장
        </Button>
      </div>
    </Sheet>
  );
}
