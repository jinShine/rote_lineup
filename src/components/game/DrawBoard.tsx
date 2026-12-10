"use client";

import { reasonCopy } from "@/lib/reason-copy";
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { useToast } from "@/components/ui/Toast";
import { Ladder, LADDER_END } from "@/components/game/Ladder";
import { RedrawConfirmSheet } from "@/components/game/RedrawConfirmSheet";
import { BundleBadge } from "@/components/game/BundleBadge";
import { commitDraw } from "@/features/games/actions";
import { drawTeams, swapAcross } from "@/lib/game/draw";
import type { TeamCount } from "@/lib/game/formats";
import type { TeamLabel } from "@/lib/teamColors";
import { useServerRev } from "@/lib/game/useServerRev";

type Teams = Record<TeamLabel, string[]>;

type Props = {
  teamId: string;
  gameId: string;
  teamCount: TeamCount;
  format: number;
  quarterCount: number;
  // bundle: 같은 팀으로 묶인 번호(없으면 null). [다시 추첨]이 묶음을 한 팀에 넣는다
  attendees: { id: string; name: string; bundle?: number | null }[];
  // 처음 보여줄 팀. committed면 DB에 확정된 추첨, 아니면 서버가 방금 뽑은(아직 저장 안 한) 추첨
  initial: Teams;
  committed: boolean;
  // 서버 리비전(games.draft_rev). 바뀌면(참석자·추첨·팀 수 변경) 팀을 서버 값으로 다시 맞춘다
  serverRev: number;
  // 다시 추첨·이름 교환을 막는 이유(확정된 추첨 뒤 제외로 참석자가 최소 인원보다 적어졌을 때). 없으면 null
  redrawBlock?: string | null;
  // 이 경기의 유효 골 수(다시 추첨하면 지워진다는 경고에 쓴다)
  goalCount?: number;
};

const LABELS: TeamLabel[] = ["A", "B", "C"];
const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

// 동작 줄이기 설정. 서버 렌더에서는 false(CSS 미디어 쿼리가 한 번 더 막는다)
function subscribeReduced(cb: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(REDUCE_QUERY);
  mq.addEventListener?.("change", cb);
  return () => mq.removeEventListener?.("change", cb);
}
const getReduced = () => typeof window.matchMedia === "function" && window.matchMedia(REDUCE_QUERY).matches;

// 이름 떨어짐 지연(초). 사다리가 끝난 뒤 팀 순서·이름 순서대로, 인원이 많아도 전체 3초 안에 끝나게 간격을 줄인다
function dropDelay(teamIdx: number, i: number, maxLen: number) {
  const step = Math.min(0.07, 0.9 / Math.max(1, maxLen));
  return LADDER_END + teamIdx * 0.12 + i * step;
}

function failMessage(reason: string): string {
  return reasonCopy(reason, { fallback: "저장하지 못했어요. 잠시 후 다시 시도해주세요." });
}

type Pending = { kind: "redraw" } | { kind: "select"; id: string };

export function DrawBoard({
  teamId,
  gameId,
  teamCount,
  format,
  quarterCount,
  attendees,
  initial,
  committed,
  serverRev,
  redrawBlock = null,
  goalCount = 0,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  const reduced = useSyncExternalStore(subscribeReduced, getReduced, () => false);

  const [teams, setTeams] = useState<Teams>(initial);
  const [selected, setSelected] = useState<string | null>(null);
  // 새로 뽑을 때마다 늘려 사다리·이름 애니메이션을 다시 시작한다
  const [drawKey, setDrawKey] = useState(0);
  const [animate, setAnimate] = useState(!committed);
  // 확정된 추첨을 바꾸려면 한 번 확인을 받는다. 확인 뒤(또는 새 추첨)에는 다시 묻지 않는다
  const [unlocked, setUnlocked] = useState(!committed);
  const [pending, setPending] = useState<Pending | null>(null);
  const [saving, setSaving] = useState(false);
  useServerRev(serverRev, () => {
    setTeams(initial);
    setSelected(null);
    setAnimate(!committed);
    setUnlocked(!committed);
    setPending(null);
    setSaving(false);
  });

  const labels = LABELS.slice(0, teamCount);
  const nameOf = new Map(attendees.map((a) => [a.id, a.name]));
  const bundleOf = new Map(attendees.flatMap((a) => (a.bundle != null ? [[a.id, a.bundle] as const] : [])));
  const maxLen = Math.max(...labels.map((l) => teams[l].length));
  const showAnim = animate && !reduced;
  // 확인 뒤에 바꾼 게 없더라도 저장한다(확인 = 배치 초기화에 동의)
  const changed = !committed || unlocked;

  const redraw = () => {
    setTeams(drawTeams(attendees.map((a) => a.id), teamCount, Math.random, bundleOf));
    setSelected(null);
    setDrawKey((k) => k + 1);
    setAnimate(true);
  };

  const tapName = (id: string) => {
    // 인원이 부족하면 팀을 바꿔 저장할 수 없다(서버가 not_enough로 거부한다)
    if (redrawBlock) return;
    if (!unlocked) return setPending({ kind: "select", id });
    if (selected === null) return setSelected(id);
    if (selected === id) return setSelected(null);
    setTeams((cur) => swapAcross(cur, selected, id));
    setSelected(null);
    // 바꾼 결과는 바로 보여준다(다시 떨어지지 않게)
    setAnimate(false);
  };

  const onRedraw = () => {
    if (!unlocked) return setPending({ kind: "redraw" });
    redraw();
  };

  const confirm = () => {
    const p = pending;
    setPending(null);
    setUnlocked(true);
    if (p?.kind === "redraw") redraw();
    else if (p?.kind === "select") {
      setAnimate(false);
      setSelected(p.id);
    }
  };

  const goLineup = async () => {
    const href = `/t/${teamId}/g/${gameId}/lineup?from=draw`;
    if (!changed) return router.push(href);
    setSaving(true);
    const res = await commitDraw(gameId, teams);
    if (!res.ok) {
      setSaving(false);
      toast(failMessage(res.reason));
      if (res.reason === "invalid_draw" || res.reason === "not_enough" || res.reason === "bundles_unbalanced") router.refresh();
      return;
    }
    router.push(href);
  };

  return (
    <>
      <div className="flex-1 px-[18px] pb-36">
        <Ladder key={drawKey} labels={labels} animate={showAnim} seed={drawKey} />

        {redrawBlock ? (
          <p className="mb-2 flex justify-center gap-1.5 break-keep text-center text-[13px] font-bold text-warn">
            <span aria-hidden="true">⚠</span>
            <span>{redrawBlock}</span>
          </p>
        ) : (
          <p className="mb-2 break-keep text-center text-[13px] text-sub">이름을 눌러 다른 팀 선수와 바꿀 수 있어요</p>
        )}
        <div className="grid gap-2.5">
          {labels.map((label, ti) => {
            const ids = teams[label];
            const benchN = ids.length - format;
            return (
              <section
                key={label}
                role="group"
                aria-label={`${label}팀`}
                className="rounded-2xl border border-line bg-card p-3"
              >
                <div className="mb-1 flex items-center gap-2 font-extrabold">
                  <TeamBadge label={label} size="lg" />
                  <span aria-hidden="true">{label}팀</span>
                  <span className="flex-1" />
                  <span className="text-[13px] font-semibold text-sub">{ids.length}명</span>
                </div>
                {benchN > 0 && (
                  <p className="mb-0.5 text-xs text-sub">
                    벤치 {benchN}명 · 쿼터마다 돌아가며 쉬어요
                  </p>
                )}
                <div key={drawKey} className="-mx-[3px] -mb-1 flex flex-wrap">
                  {ids.map((id, i) => {
                    const on = selected === id;
                    const name = nameOf.get(id) ?? "";
                    const bundle = bundleOf.get(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        data-name={name}
                        aria-pressed={on}
                        onClick={() => tapName(id)}
                        className={`flex min-h-11 items-center px-[3px] py-1 ${showAnim ? "drop-in" : ""}`}
                        style={showAnim ? { animationDelay: `${dropDelay(ti, i, maxLen).toFixed(2)}s` } : undefined}
                      >
                        <span
                          data-chip
                          className={`flex h-9 items-center gap-1 rounded-[10px] border-2 px-2.5 text-[13px] ${
                            on ? "border-lime bg-lime-dim font-bold text-text" : "border-transparent bg-card2"
                          }`}
                        >
                          {name}
                          {bundle != null && <BundleBadge no={bundle} />}
                          {on && <span className="text-[11px] font-extrabold text-lime">선택됨</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {!redrawBlock && <p className="mt-3 text-center text-[13px] text-sub">이름 두 개를 차례로 누르면 서로 바꿀 수 있어요</p>}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto flex w-full max-w-[430px] gap-2 bg-[linear-gradient(to_bottom,transparent,var(--color-bg)_22px)] px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-6">
        <Button variant="secondary" className="w-2/5! shrink-0" disabled={saving || !!redrawBlock} onClick={onRedraw}>
          ↻ 다시 추첨
        </Button>
        <Button variant="primary" disabled={saving} onClick={goLineup}>
          라인업 짜기
        </Button>
      </div>

      <RedrawConfirmSheet
        open={pending !== null}
        quarterCount={quarterCount}
        goalCount={goalCount}
        onCancel={() => setPending(null)}
        onConfirm={confirm}
      />
    </>
  );
}
