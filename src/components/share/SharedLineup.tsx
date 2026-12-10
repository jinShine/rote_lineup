"use client";

import { useEffect, useState } from "react";
import { Pitch, type PitchToken } from "@/components/game/Pitch";
import { QuarterBar, type QuarterMatch } from "@/components/game/QuarterBar";
import { TeamViewToggle } from "@/components/game/TeamViewToggle";
import { WhoAmISheet } from "@/components/share/WhoAmISheet";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { isBigFormat } from "@/lib/game/formats";
import { formatGameDate } from "@/lib/game/datetime";
import { periodLabel } from "@/lib/game/periods";
import { chipScore, matchScore, scorerList, standings, topScorers } from "@/lib/game/score";
import { toScoredMatches, type SharedGoals } from "@/lib/game/sharedGoals";
import type { SharedSnapshot } from "@/lib/game/snapshot";
import { findMe, saveMe, useStoredMe } from "@/lib/game/whoAmI";
import type { TeamLabel } from "@/lib/teamColors";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;
// 바뀐 쿼터 칩의 "새로" 배지를 보여주는 시간
const FRESH_MS = 3000;

// 방금 받은 게시(배너·"새로" 배지). id는 게시 리비전
export type LineupNews = { id: number; text: string; changed: string[]; by: string | null };
// 방금 바뀐 점수("새로" 배지만, 배너 없음). keys는 바뀐 쿼터 key
export type ScoreNews = { id: number; keys: string[] };
const TEAMS: TeamLabel[] = ["A", "B", "C"];

// 보기 링크(/s/{token}) 본문. 게시본 스냅샷만 받아 읽기 전용으로 그린다(데이터를 직접 읽지 않는다)
export function SharedLineup({
  token,
  teamName,
  snapshot,
  news = null,
  onDismissNews,
  goals = {},
  scoreNews = null,
}: {
  token: string;
  teamName: string;
  snapshot: SharedSnapshot;
  news?: LineupNews | null;
  onDismissNews?: () => void;
  goals?: SharedGoals;
  scoreNews?: ScoreNews | null;
}) {
  const { game } = snapshot;
  const matches = [...snapshot.matches].sort((a, b) => a.order - b.order);
  // 저장된 "나"(이름). 새 스냅샷에 그 이름이 없으면 없는 것으로 본다
  const stored = useStoredMe(token);
  const me = findMe(snapshot, stored);
  const [picking, setPicking] = useState(false);
  // 직접 고른 쿼터. null이면 내 첫 출전 쿼터(없으면 첫 쿼터)
  const [picked, setPicked] = useState<number | null>(null);
  // 9인 이상 보기 선택. null이면 내 팀(그 쿼터에 뛰면) 또는 홈 팀
  const [viewPref, setViewPref] = useState<"all" | TeamLabel | null>(null);

  // 다시 추첨 등으로 저장된 이름이 사라졌으면 조용히 해제한다
  useEffect(() => {
    if (stored !== null && me === null) saveMe(token, null);
  }, [stored, me, token]);

  // "새로" 배지는 게시마다 3초. 배너는 [닫기]까지 남는다
  const [fadedId, setFadedId] = useState<number | null>(null);
  useEffect(() => {
    if (!news) return;
    const t = setTimeout(() => setFadedId(news.id), FRESH_MS);
    return () => clearTimeout(t);
  }, [news]);
  // 점수 "새로" 배지도 3초
  const [fadedScoreId, setFadedScoreId] = useState<number | null>(null);
  useEffect(() => {
    if (!scoreNews) return;
    const t = setTimeout(() => setFadedScoreId(scoreNews.id), FRESH_MS);
    return () => clearTimeout(t);
  }, [scoreNews]);

  const cur = Math.min(picked ?? me?.periods[0]?.index ?? 0, Math.max(0, matches.length - 1));
  const quarters: QuarterMatch[] = matches.map((m, i) => ({ id: `q${i}`, home: m.home, away: m.away }));
  const fresh = matches.flatMap((m, i) =>
    (news && fadedId !== news.id && news.changed.includes(periodLabel(game.period_mode, i, matches.length))) ||
    (scoreNews && fadedScoreId !== scoreNews.id && m.key !== undefined && scoreNews.keys.includes(m.key))
      ? [i]
      : [],
  );
  // 점수(쿼터 순서는 matches와 같다)
  const scored = toScoredMatches(snapshot, goals);
  const hasRecord = scored.some((m) => matchScore(m));
  const rows = hasRecord ? standings(TEAMS.slice(0, game.team_count), scored) : [];
  const scorers = topScorers(scored.flatMap((m) => m.goals), Number.MAX_SAFE_INTEGER);
  const kings = scorers.filter((s) => s.goals === scorers[0]?.goals);
  const curScored = scored[cur];
  const curScore = curScored ? matchScore(curScored) : null;
  const curScorers = curScored?.goals.flatMap((g) => (g.scorerName ? [g.scorerName] : [])) ?? [];
  const match = matches[cur];
  const big = isBigFormat(game.format);
  const mine = me && match && (me.side === match.home || me.side === match.away) ? me.side : null;
  const view: "all" | TeamLabel =
    !big || !match
      ? "all"
      : viewPref && (viewPref === "all" || viewPref === match.home || viewPref === match.away)
        ? viewPref
        : (mine ?? match.home);

  const goTo = (i: number) => {
    setPicked(i);
    setViewPref(null);
  };

  const pick = (name: string) => {
    saveMe(token, name);
    setPicking(false);
    // 고르면 내가 처음 뛰는 쿼터로 이동한다(뛰는 쿼터가 없으면 그대로)
    const first = findMe(snapshot, name)?.periods[0]?.index;
    if (first !== undefined) goTo(first);
  };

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
      <header className="sticky top-0 z-[5] bg-bg px-[18px] pb-2.5 pt-2">
        <div className="flex min-h-[34px] items-center">
          <p className="m-0 flex-1 truncate text-[13px] font-bold text-sub">{teamName}</p>
          {!me && (
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="-mr-1 flex min-h-11 shrink-0 items-center rounded-full border border-lime/50 bg-lime-dim px-4 text-[13px] font-extrabold text-lime"
            >
              나는 누구?
            </button>
          )}
        </div>
        {/* 게시 즉시 반영 배너: 스크롤해도 보이도록 머리글 안에 둔다 */}
        {news && (
          <div role="status" className="mt-2 flex items-start gap-1 rounded-2xl border border-lime/40 bg-lime-dim py-1 pl-3.5 pr-1">
            <p className="m-0 flex-1 py-2.5 text-[13px] leading-[1.45] text-text">
              <strong className="font-extrabold text-lime">방금 라인업이 바뀌었어요</strong>
              {news.text && ` · ${news.text}`}
              {news.by && ` (${news.by}님)`}
            </p>
            <button
              type="button"
              onClick={onDismissNews}
              className="flex min-h-11 shrink-0 items-center rounded-xl px-3 text-[13px] font-bold text-sub underline underline-offset-4"
            >
              닫기
            </button>
          </div>
        )}
      </header>
      <div className="flex-1 px-[18px] pb-[calc(30px+env(safe-area-inset-bottom))]">
        <h1 className="m-0 text-[22px] font-extrabold tracking-[-0.5px]">{formatGameDate(game.starts_at)}</h1>
        <p className="mb-3.5 mt-1 text-[13px] text-sub">{summary}</p>

        {hasRecord && (
          <section aria-label="결과 요약" className="mb-3.5 rounded-2xl border border-line bg-card px-3.5 py-2.5 text-[13px] leading-[1.6]">
            <p className="m-0 font-bold">🏆 {rows.map((r, i) => `${i + 1}위 ${r.team}팀 ${r.w}승 ${r.d}무 ${r.l}패`).join(" / ")}</p>
            {kings.length > 0 && (
              <p className="m-0 text-sub">
                ⚽ 득점왕 {kings.map((k) => k.name).join("·")} {kings[0].goals}골
              </p>
            )}
          </section>
        )}

        {me && (
          <section aria-label="내 출전" className="mb-3.5 rounded-2xl border border-line bg-card px-3.5 pb-3 pt-2.5">
            <div className="flex items-center gap-2">
              <TeamBadge label={me.side} />
              <span className="min-w-0 truncate text-[15px] font-extrabold">{me.name}</span>
              <span className="shrink-0 rounded-full bg-lime px-1.5 py-px text-[11px] font-black text-bg">나</span>
              <span className="flex-1" />
              <button
                type="button"
                onClick={() => setPicking(true)}
                className="-mr-2 flex min-h-11 shrink-0 items-center px-2 text-[13px] font-bold text-sub underline underline-offset-4"
              >
                바꾸기
              </button>
            </div>
            {/* 하프 경기는 하프 단위로 센다(periodCount의 "N하프"와 같은 말) */}
            <p className="m-0 text-[13px] font-bold">
              내 출전 {me.periods.length}
              {game.period_mode === "half" ? "하프" : "쿼터"}
            </p>
            {me.periods.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {me.periods.map((p) => {
                  const on = p.index === cur;
                  return (
                    <button
                      key={p.index}
                      type="button"
                      aria-current={on ? "true" : undefined}
                      onClick={() => goTo(p.index)}
                      // 6쿼터도 한 줄에 들어가게 쿼터 위·포지션 아래 두 줄로 좁게 그린다
                      className={`flex min-h-11 min-w-12 flex-col items-center justify-center rounded-xl border px-2 py-1 text-[13px] font-extrabold leading-tight ${
                        on ? "border-text bg-text text-bg" : "border-line bg-card2 text-text"
                      }`}
                    >
                      {periodLabel(game.period_mode, p.index, matches.length)}
                      {p.pos && <span className={`text-[10px] font-bold ${on ? "text-bg/70" : "text-sub"}`}>{p.pos}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}

        <QuarterBar
          matches={quarters}
          current={cur}
          periodMode={game.period_mode}
          onSelect={goTo}
          fresh={fresh}
          scores={scored.map(chipScore)}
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

            {curScore && (
              <p className="mx-0.5 mb-2 mt-0 text-center text-sm font-extrabold tabular-nums">
                {`${match.home}팀 ${curScore.home} : ${curScore.away} ${match.away}팀${curScorers.length > 0 ? ` · 득점 ${scorerList(curScorers)}` : ""}`}
              </p>
            )}

            {big && <TeamViewToggle home={match.home} away={match.away} value={view} onChange={setViewPref} />}

            <Pitch sport={game.sport} view={view} home={match.home} away={match.away} tokens={tokens} editable={false} meId={me?.key} />
          </>
        )}

        <p className="mt-6 text-center text-xs text-sub">광고 없음</p>
      </div>
      {picking && <WhoAmISheet attendees={snapshot.attendees} current={me?.name ?? null} onPick={pick} onClose={() => setPicking(false)} />}
    </>
  );
}
