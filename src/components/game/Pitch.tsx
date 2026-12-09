"use client";

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { isBigFormat, type Sport } from "@/lib/game/formats";
import { fromTop, toTop } from "@/lib/game/placements";
import { TEAM_COLORS, textOn, type TeamLabel } from "@/lib/teamColors";

export type PitchToken = {
  attendeeId: string;
  name: string;
  label: TeamLabel;
  role: "field" | "bench";
  pos: string | null;
  x: number;
  d: number;
};

type Side = "top" | "bottom" | "single";

type Props = {
  sport: Sport;
  // "all"이면 두 팀(홈 위, 원정 아래), 팀 라벨이면 그 팀만 반쪽 경기장에
  view: "all" | TeamLabel;
  home: TeamLabel;
  away: TeamLabel;
  tokens: PitchToken[];
  editable: boolean;
  onMove?: (attendeeId: string, x: number, d: number) => void;
  onTap?: (attendeeId: string) => void;
  // 보기 화면에서 고른 "나". 그 선수에 "나" 글자 배지와 굵은 테두리를 붙인다(색만으로 구분하지 않는다)
  meId?: string;
};

// 이 거리(px)보다 많이 움직여야 드래그로 본다. 그 이하는 탭
const TAP_SLOP = 5;
// 빽빽한 경기장에서 이름을 줄일 때 남기는 글자 수
const SHORT_NAME = 4;

// 이름을 줄이는 경기장 폭: 9인 이상은 380px 미만(360·390px 휴대폰 모두),
// 그보다 적으면 340px 이하(360px급 휴대폰)에서만. 390px 휴대폰(경기장 354px)의 5대5는 전체 이름
const SHORT_SWAP = {
  dense: { full: "@max-[380px]:hidden", short: "hidden @max-[380px]:inline" },
  normal: { full: "@max-[341px]:hidden", short: "hidden @max-[341px]:inline" },
} as const;

// "황보세종대왕" → "황보세종…" (글자 단위, 4글자 이하는 그대로)
function shortName(name: string): string {
  const chars = Array.from(name);
  return chars.length > SHORT_NAME ? `${chars.slice(0, SHORT_NAME).join("")}…` : name;
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// 끄는 동안 y(%) 범위: 경기장 안이면서 그 팀이 저장할 수 있는 깊이(d) 안. 놓은 뒤 튀지 않게 미리 막는다
function yRange(side: Side): [number, number] {
  const a = toTop(-0.02, side);
  const b = toTop(side === "single" ? 1.02 : 1.05, side);
  return [Math.max(3, Math.min(a, b)), Math.min(97, Math.max(a, b))];
}

type DragStart = { id: string; side: Side; pointerId: number; sx: number; sy: number; rect: DOMRect; moved: boolean; x: number; y: number };

// 라인업 경기장. 데이터는 props로만 받는다(보기 화면이 editable=false로 재사용한다)
export function Pitch({ sport, view, home, away, tokens, editable, onMove, onTap, meId }: Props) {
  const pitchRef = useRef<HTMLDivElement>(null);
  const start = useRef<DragStart | null>(null);
  // 드래그 직후 브라우저가 보내는 click을 탭으로 처리하지 않기 위한 표시
  const justDragged = useRef(false);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);

  // 끌 수도 누를 수도 없으면(보기 화면) 선수를 버튼이 아닌 요소로 그린다(눌러도 아무 일 없는 버튼을 두지 않는다)
  const interactive = editable || onTap !== undefined;
  const single = view !== "all";
  const sides: [TeamLabel, Side][] = single ? [[view, "single"]] : [[home, "top"], [away, "bottom"]];
  const shown = tokens.filter((t) => sides.some(([l]) => l === t.label));
  const field = shown.filter((t) => t.role === "field");
  const bench = shown.filter((t) => t.role === "bench");
  const sideOf = new Map(sides);
  // 9인 이상 전체 보기는 선수 원을 작게
  const perTeam = Math.max(0, ...sides.map(([l]) => field.filter((t) => t.label === l).length));
  const small = !single && isBigFormat(perTeam);
  // 9인 이상은 한 팀 보기라도 선수 간격이 좁아 더 넓은 경기장에서부터 이름을 줄인다(전체 이름은 접근 이름과 선수 시트에 있다)
  const dense = isBigFormat(perTeam);

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, t: PitchToken) => {
    justDragged.current = false;
    // 읽기 전용이면 끌기를 시작하지 않는다(포인터를 잡지 않아 페이지 스크롤을 막지 않는다)
    if (!editable) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const rect = pitchRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    start.current = {
      id: t.attendeeId,
      side: sideOf.get(t.label) ?? "single",
      pointerId: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      rect,
      moved: false,
      x: 0,
      y: 0,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const s = start.current;
    if (!s || s.pointerId !== e.pointerId || !editable) return;
    if (!s.moved && Math.hypot(e.clientX - s.sx, e.clientY - s.sy) <= TAP_SLOP) return;
    s.moved = true;
    const x = clamp(((e.clientX - s.rect.left) / s.rect.width) * 100, 4, 96);
    const [lo, hi] = yRange(s.side);
    const y = clamp(((e.clientY - s.rect.top) / s.rect.height) * 100, lo, hi);
    s.x = x;
    s.y = y;
    setDrag({ id: s.id, x, y });
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const s = start.current;
    if (!s || s.pointerId !== e.pointerId) return;
    start.current = null;
    setDrag(null);
    if (!s.moved) return;
    justDragged.current = true;
    const x = Math.round(s.x * 10) / 10;
    const d = Math.round(fromTop(s.y, s.side) * 1000) / 1000;
    onMove?.(s.id, x, d);
  };

  const onPointerCancel = () => {
    start.current = null;
    setDrag(null);
  };

  const onClick = (id: string) => {
    if (justDragged.current) {
      justDragged.current = false;
      return;
    }
    onTap?.(id);
  };

  const marks = single ? (
    <>
      <div className="ln cc" />
      <div className="ln bxB" />
      {sport === "soccer" && <div className="ln gaB" />}
    </>
  ) : (
    <>
      <div className="ln mid" />
      <div className="ln cc" />
      <div className="ln bxT" />
      <div className="ln bxB" />
      {sport === "soccer" && (
        <>
          <div className="ln gaT" />
          <div className="ln gaB" />
        </>
      )}
    </>
  );

  return (
    <>
      <div ref={pitchRef} data-testid="pitch" className={`pitch @container ${sport} ${single ? "half" : ""}`}>
        {marks}
        {field.map((t) => {
          const side = sideOf.get(t.label) ?? "single";
          const dragging = drag?.id === t.attendeeId;
          const left = dragging ? drag.x : t.x;
          const top = dragging ? drag.y : toTop(t.d, side);
          const bg = TEAM_COLORS[t.label];
          const me = t.attendeeId === meId;
          const name = `${t.name}${me ? "(나)" : ""}, ${t.label}팀${t.pos ? `, ${t.pos}` : ""}`;
          const body = (
            <>
              <span
                className={`relative flex items-center justify-center rounded-full font-black shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition-transform ${
                  me ? "border-[3px] border-lime outline-2 outline-offset-1 outline-bg" : "border-2 border-white/35"
                } ${
                  small ? "h-[26px] w-[26px] text-[8px]" : "h-[34px] w-[34px] text-[10px]"
                } ${dragging ? "scale-[1.15]" : ""}`}
                style={{ backgroundColor: bg, color: textOn(bg) }}
              >
                {t.pos ?? ""}
                <span
                  className={`absolute flex items-center justify-center rounded-full border border-white/50 bg-bg font-black text-white ${
                    small ? "-right-[5px] -top-[5px] h-[13px] w-[13px] text-[8px]" : "-right-[5px] -top-[5px] h-4 w-4 text-[9px]"
                  }`}
                >
                  {t.label}
                </span>
                {me && (
                  <span className="absolute -left-[9px] -top-[7px] flex h-4 items-center justify-center rounded-full border border-bg bg-lime px-[5px] text-[9px] font-black leading-none text-bg">
                    나
                  </span>
                )}
              </span>
              <span
                className={`max-w-[76px] truncate text-text [text-shadow:0_1px_3px_#000] ${me ? "font-black" : "font-bold"} ${
                  small ? "text-[9px]" : dense ? "text-[10px]" : "text-[11px]"
                }`}
              >
                {shortName(t.name) === t.name ? (
                  t.name
                ) : (
                  // 좁은 경기장에서만 줄인 이름으로 바꿔 보인다(컨테이너 쿼리, 클래스는 글자 그대로 써야 생성된다)
                  <>
                    <span className={dense ? SHORT_SWAP.dense.full : SHORT_SWAP.normal.full}>{t.name}</span>
                    <span className={dense ? SHORT_SWAP.dense.short : SHORT_SWAP.normal.short}>{shortName(t.name)}</span>
                  </>
                )}
              </span>
            </>
          );
          const place = "absolute flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 select-none flex-col items-center gap-[3px] px-1 py-0.5";
          if (!interactive) {
            // 읽기 전용: 누를 수 없는 요소. 화면 읽기에는 "이름, A팀, 포지션"을 글로 준다
            return (
              <div
                key={t.attendeeId}
                data-attendee={t.attendeeId}
                data-me={me ? "true" : undefined}
                className={`${place} ${me ? "z-[4]" : "z-[3]"}`}
                style={{ left: `${left}%`, top: `${top}%` }}
              >
                <span className="sr-only">{name}</span>
                <span aria-hidden="true" className="contents">
                  {body}
                </span>
              </div>
            );
          }
          return (
            <button
              key={t.attendeeId}
              type="button"
              data-attendee={t.attendeeId}
              aria-label={name}
              onPointerDown={(e) => onPointerDown(e, t)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onClick={() => onClick(t.attendeeId)}
              className={`${place} [-webkit-touch-callout:none] ${
                dragging ? "z-10 cursor-grabbing" : `z-[3] ${editable ? "cursor-grab" : ""}`
              }`}
              // 끌 수 있는 선수 원에서만 터치 스크롤을 막는다. 경기장 나머지 영역에서는 페이지가 스크롤된다
              style={{ left: `${left}%`, top: `${top}%`, touchAction: editable ? "none" : undefined }}
            >
              {body}
            </button>
          );
        })}
      </div>
      {bench.length > 0 && (
        <div role="group" aria-label="벤치" className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs text-sub">
          <span className="mr-0.5 font-bold">벤치</span>
          {bench.map((t) => {
            const me = t.attendeeId === meId;
            const chip = (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full bg-card2 py-[5px] pl-1.5 pr-2.5 text-[12px] font-bold text-text ${
                  me ? "border-[3px] border-lime py-[3px]" : "border border-line"
                }`}
              >
                <TeamBadge label={t.label} />
                {t.name}
                {me && <span className="rounded-full bg-lime px-1.5 text-[10px] font-black text-bg">나</span>}
              </span>
            );
            const name = `${t.name}${me ? "(나)" : ""}, ${t.label}팀, 벤치`;
            if (!interactive) {
              return (
                <div key={t.attendeeId} data-attendee={t.attendeeId} className="flex min-h-11 items-center">
                  <span className="sr-only">{name}</span>
                  <span aria-hidden="true" className="contents">
                    {chip}
                  </span>
                </div>
              );
            }
            return (
              <button
                key={t.attendeeId}
                type="button"
                data-attendee={t.attendeeId}
                aria-label={name}
                onClick={() => onTap?.(t.attendeeId)}
                className="flex min-h-11 items-center"
              >
                {chip}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
