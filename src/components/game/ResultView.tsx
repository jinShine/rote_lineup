"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { Header } from "@/components/ui/Header";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { useToast } from "@/components/ui/Toast";
import { copyText } from "@/components/share/LinkShareSheet";
import { logResultShared } from "@/lib/metrics";
import type { PeriodMode } from "@/lib/game/formats";
import { periodLabel } from "@/lib/game/periods";
import { matchScore, scoreLine, standings, summaryText, topScorers, type ScoredMatch } from "@/lib/game/score";
import type { TeamLabel } from "@/lib/teamColors";

type Props = {
  teamId: string;
  gameId: string;
  teamName: string;
  startsAt: string;
  periodMode: PeriodMode;
  teams: TeamLabel[];
  matches: ScoredMatch[];
  // 보기 링크 토큰. 링크를 닫았으면 null(요약에서 "자세히 보기"를 뺀다)
  shareToken: string | null;
  // 서버 리비전. 이 화면은 서버 props만으로 그려서 따로 맞출 상태가 없다(페이지가 다시 그려지면 props가 바뀐다)
  serverRev: number;
};

const noop = () => () => {};

// 결과 화면: 순위표 · 쿼터별 점수 · 득점 순위 · 단톡방에 올릴 요약
export function ResultView({ teamId, gameId, teamName, startsAt, periodMode, teams, matches, shareToken }: Props) {
  const toast = useToast();
  // 주소의 호스트는 브라우저에서만 안다(서버 렌더에서는 링크 없이 그린다)
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => "");
  // navigator.share는 브라우저에서만 안다. 서버 렌더·첫 렌더는 숨긴다
  const canShare = useSyncExternalStore(noop, () => typeof navigator.share === "function", () => false);

  const rows = standings(teams, matches);
  const anyRecorded = matches.some((m) => matchScore(m));
  const scorers = topScorers(matches.flatMap((m) => m.goals), Number.MAX_SAFE_INTEGER);
  const shareUrl = shareToken && origin ? `${origin}/s/${shareToken}` : null;
  const text = summaryText({ teamName, startsAt, periodMode, teams, matches, shareUrl });

  const copy = async () => {
    const ok = await copyText(text, null);
    toast(ok ? "요약을 복사했어요" : "복사하지 못했어요. 글자를 길게 눌러 복사해 주세요");
    if (ok) void logResultShared(gameId);
  };
  const share = async () => {
    try {
      await navigator.share({ text });
    } catch {
      // 사용자가 공유를 취소한 경우도 여기로 온다. 기록하지 않는다
      return;
    }
    void logResultShared(gameId);
  };

  return (
    <>
      <Header title="오늘 결과" backHref={`/t/${teamId}/g/${gameId}/score`} />
      <div className="flex-1 px-[18px] pb-[120px]">
        <section className="rounded-[18px] border border-line bg-card px-3.5 py-1.5" aria-label="순위표">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-[11px] font-bold text-sub">
                <th className="py-2.5 text-left font-bold">팀</th>
                <th className="w-9 py-2.5 text-center font-bold">승</th>
                <th className="w-9 py-2.5 text-center font-bold">무</th>
                <th className="w-9 py-2.5 text-center font-bold">패</th>
                <th className="w-11 py-2.5 text-center font-bold">득실</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.team} className="border-t border-line">
                  <td className="py-3 text-left">
                    <span className="flex items-center gap-2 font-extrabold">
                      <TeamBadge label={r.team} />
                      {r.team}팀
                      {i === 0 && anyRecorded && (
                        <span role="img" aria-label="1위">
                          🏆
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="text-center">{r.w}</td>
                  <td className="text-center">{r.d}</td>
                  <td className="text-center">{r.l}</td>
                  <td className="text-center font-bold">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <h2 className="mb-2 mt-5 text-xs font-bold text-sub">쿼터별 점수</h2>
        <ul className="m-0 list-none rounded-[18px] border border-line bg-card px-3.5 py-1 text-sm">
          {matches.map((m, i) => (
            <li key={i} className={`py-2.5 ${i > 0 ? "border-t border-line" : ""} ${matchScore(m) ? "font-bold" : "text-sub"}`}>
              {scoreLine(periodLabel(periodMode, i, matches.length), m)}
            </li>
          ))}
        </ul>

        {scorers.length > 0 && (
          <>
            <h2 className="mb-2 mt-5 text-xs font-bold text-sub">득점 순위</h2>
            <ol className="m-0 list-none rounded-[18px] border border-line bg-card px-3.5 py-1 text-sm">
              {scorers.map((s, i) => (
                <li key={s.name} className={`flex items-center justify-between py-2.5 ${i > 0 ? "border-t border-line" : ""}`}>
                  <span className="font-bold">
                    <span className="mr-2 text-sub">{i + 1}</span>
                    {s.name}
                  </span>
                  <span className="font-extrabold">{s.goals}골</span>
                </li>
              ))}
            </ol>
          </>
        )}

        <h2 className="mb-2 mt-5 text-xs font-bold text-sub">단톡방에 올릴 요약</h2>
        <pre
          data-testid="summary"
          className="m-0 whitespace-pre-wrap break-words rounded-[14px] border border-line bg-bg2 p-3.5 font-sans text-[13px] leading-relaxed text-[#d1d5db]"
        >
          {text}
        </pre>
        <div className="mt-2.5 flex gap-2">
          <Button variant="secondary" size="sm" className="flex-1" onClick={copy}>
            텍스트 복사
          </Button>
          {canShare && (
            <Button variant="kakao" size="sm" className="flex-1" onClick={share}>
              공유
            </Button>
          )}
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-gradient-to-b from-transparent to-bg to-30% px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-3.5">
        <Link
          href={`/t/${teamId}/games/new?from=${gameId}`}
          className="flex h-[54px] w-full items-center justify-center rounded-2xl bg-lime text-base font-extrabold text-bg transition-transform active:scale-[0.98]"
        >
          ＋ 다음 경기 만들기
        </Link>
      </div>
    </>
  );
}
