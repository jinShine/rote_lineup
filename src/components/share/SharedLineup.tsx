"use client";

import { useState } from "react";
import { Pitch, type PitchToken } from "@/components/game/Pitch";
import { QuarterBar, type QuarterMatch } from "@/components/game/QuarterBar";
import { TeamViewToggle } from "@/components/game/TeamViewToggle";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { isBigFormat } from "@/lib/game/formats";
import { formatGameDate } from "@/lib/game/datetime";
import { periodLabel } from "@/lib/game/periods";
import type { SharedSnapshot } from "@/lib/game/snapshot";
import type { TeamLabel } from "@/lib/teamColors";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;

// 보기 링크(/s/{token}) 본문. 게시본 스냅샷만 받아 읽기 전용으로 그린다(데이터를 직접 읽지 않는다)
export function SharedLineup({ teamName, snapshot }: { teamName: string; snapshot: SharedSnapshot }) {
  const { game } = snapshot;
  const matches = [...snapshot.matches].sort((a, b) => a.order - b.order);
  const [cur, setCur] = useState(0);
  // 9인 이상 보기 선택. null이면 홈 팀
  const [viewPref, setViewPref] = useState<"all" | TeamLabel | null>(null);

  const quarters: QuarterMatch[] = matches.map((m, i) => ({ id: `q${i}`, home: m.home, away: m.away }));
  const match = matches[cur];
  const big = isBigFormat(game.format);
  const view: "all" | TeamLabel =
    !big || !match ? "all" : viewPref && (viewPref === "all" || viewPref === match.home || viewPref === match.away) ? viewPref : match.home;

  const people = new Map(snapshot.attendees.map((a) => [a.key, a]));
  const tokens: PitchToken[] = (match?.slots ?? []).flatMap((s) => {
    const a = people.get(s.key);
    return a ? [{ attendeeId: s.key, name: a.name, label: a.side, role: s.role, pos: s.pos, x: s.x, d: s.d }] : [];
  });

  const summary = [game.venue, `${SPORT_LABEL[game.sport]} ${game.format}대${game.format} · ${game.team_count}팀`]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <header className="sticky top-0 z-[5] flex min-h-[52px] items-center bg-bg px-[18px] pb-2.5 pt-2">
        <p className="m-0 flex-1 truncate text-[13px] font-bold text-sub">{teamName}</p>
      </header>
      <div className="flex-1 px-[18px] pb-[calc(30px+env(safe-area-inset-bottom))]">
        <h1 className="m-0 text-[22px] font-extrabold tracking-[-0.5px]">{formatGameDate(game.starts_at)}</h1>
        <p className="mb-3.5 mt-1 text-[13px] text-sub">{summary}</p>

        <QuarterBar
          matches={quarters}
          current={cur}
          periodMode={game.period_mode}
          onSelect={(i) => {
            setCur(i);
            setViewPref(null);
          }}
        />

        {match && (
          <>
            <div className="mx-0.5 mb-2 mt-1 flex items-center justify-between text-sm font-extrabold">
              <span className="flex items-center gap-1.5">
                <TeamBadge label={match.home} />
                {match.home}팀
              </span>
              <span className="text-[13px] font-semibold text-sub">
                {periodLabel(game.period_mode, cur, matches.length)} · {game.quarter_minutes}분
              </span>
              <span className="flex items-center gap-1.5">
                {match.away}팀
                <TeamBadge label={match.away} />
              </span>
            </div>

            {big && <TeamViewToggle home={match.home} away={match.away} value={view} onChange={setViewPref} />}

            <Pitch sport={game.sport} view={view} home={match.home} away={match.away} tokens={tokens} editable={false} />
          </>
        )}

        <p className="mt-6 text-center text-xs text-sub">광고 없음</p>
      </div>
    </>
  );
}
