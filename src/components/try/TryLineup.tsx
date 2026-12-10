"use client";

import { useState } from "react";
import { Pitch, type PitchToken } from "@/components/game/Pitch";
import { PlayerActionSheet, type SheetPlayer } from "@/components/game/PlayerActionSheet";
import { QuarterBar } from "@/components/game/QuarterBar";
import { TeamViewToggle } from "@/components/game/TeamViewToggle";
import { Button } from "@/components/ui/Button";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { useToast } from "@/components/ui/Toast";
import { isBigFormat } from "@/lib/game/formats";
import { periodLabel } from "@/lib/game/periods";
import { setPosInMatch, swapInMatch, type Draft } from "@/lib/try/draft";
import type { TeamLabel } from "@/lib/teamColors";
import { BottomBar } from "./BottomBar";

type Props = { draft: Draft; onChange: (d: Draft) => void; onPublish: () => void; publishing: boolean };

// 짜보기 4단계: 쿼터별 배치. 끌기는 없고, 선수를 눌러 교체·포지션만 바꾼다
export function TryLineup({ draft, onChange, onPublish, publishing }: Props) {
  const toast = useToast();
  const [viewPref, setViewPref] = useState<"all" | TeamLabel | null>(null);
  const [sheetFor, setSheetFor] = useState<string | null>(null);

  const { setup, matches, current } = draft;
  const match = matches[current];
  const nameOf = new Map(draft.players.map((p) => [p.key, p.name]));
  const labelOf = new Map<string, TeamLabel>();
  for (const [label, ids] of Object.entries(draft.teams ?? {}) as [TeamLabel, string[]][]) for (const id of ids) labelOf.set(id, label);

  const big = isBigFormat(setup.format);
  const view: "all" | TeamLabel =
    !big || !match ? "all" : viewPref && (viewPref === "all" || viewPref === match.home || viewPref === match.away) ? viewPref : match.home;
  const period = (i: number) => periodLabel(setup.periodMode, i, matches.length);
  const slots = match?.slots ?? [];

  const tokens: PitchToken[] = slots.flatMap((s) => {
    const label = labelOf.get(s.attendeeId);
    return label ? [{ attendeeId: s.attendeeId, name: nameOf.get(s.attendeeId) ?? "", label, role: s.role, pos: s.pos, x: s.x, d: s.d }] : [];
  });
  const toSheet = (t: PitchToken): SheetPlayer => ({ attendeeId: t.attendeeId, name: t.name, label: t.label, role: t.role, pos: t.pos });
  const sheetToken = tokens.find((t) => t.attendeeId === sheetFor);
  const sheetPlayer = sheetToken ? toSheet(sheetToken) : null;
  const teammates = sheetToken ? tokens.filter((t) => t.label === sheetToken.label && t.attendeeId !== sheetToken.attendeeId).map(toSheet) : [];

  return (
    <>
      <div className="mt-3">
        <QuarterBar
          matches={matches.map((m, i) => ({ id: `m${i}`, home: m.home, away: m.away }))}
          current={current}
          periodMode={setup.periodMode}
          onSelect={(i) => {
            onChange({ ...draft, current: i });
            setViewPref(null);
          }}
        />
      </div>

      {match && (
        <>
          <div className="mx-0.5 mb-2 mt-1 flex items-center justify-between text-sm font-extrabold">
            <span className="flex items-center gap-1.5">
              <TeamBadge label={match.home} />
              {match.home}팀
            </span>
            <span className="text-[13px] font-semibold text-sub">
              {period(current)} · {setup.qmin}분
            </span>
            <span className="flex items-center gap-1.5">
              {match.away}팀
              <TeamBadge label={match.away} />
            </span>
          </div>

          <p className="mb-2 flex gap-1.5 break-keep rounded-xl border border-line bg-card px-3 py-2 text-xs text-sub">
            <span aria-hidden="true">ⓘ</span>
            <span>선수를 눌러 교체·포지션을 바꿔요</span>
          </p>

          {big && <TeamViewToggle home={match.home} away={match.away} value={view} onChange={setViewPref} />}

          <Pitch sport={setup.sport} view={view} home={match.home} away={match.away} tokens={tokens} editable={false} onTap={setSheetFor} />
        </>
      )}

      <BottomBar>
        <Button variant="primary" disabled={publishing} onClick={onPublish}>
          게시하기
        </Button>
      </BottomBar>

      <PlayerActionSheet
        player={sheetPlayer}
        teammates={teammates}
        periodText={match ? period(current) : ""}
        periodMode={setup.periodMode}
        sport={setup.sport}
        onClose={() => setSheetFor(null)}
        onSwap={(other) => {
          if (!sheetPlayer) return;
          setSheetFor(null);
          toast(`${sheetPlayer.name} ↔ ${nameOf.get(other) ?? ""}`);
          onChange(swapInMatch(draft, current, sheetPlayer.attendeeId, other));
        }}
        onPos={(pos) => {
          if (!sheetPlayer) return;
          setSheetFor(null);
          toast(`${sheetPlayer.name} · 이번만 ${pos}`);
          onChange(setPosInMatch(draft, current, sheetPlayer.attendeeId, pos));
        }}
      />
    </>
  );
}
