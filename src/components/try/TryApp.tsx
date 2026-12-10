"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { Sheet } from "@/components/ui/Sheet";
import { logDraftOpened } from "@/lib/metrics";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { lineupEdited, newDraft, sameSetup, STEP_LABELS, withSetup, type Draft, type DraftSetup, type DraftStep } from "@/lib/try/draft";
import { claimDraftOpened, clearDraft, saveDraft, useDraft } from "@/lib/try/draftStore";
import { TryDraw } from "./TryDraw";
import { TryLineup } from "./TryLineup";
import { TryLoginSheet } from "./TryLoginSheet";
import { TryRoster } from "./TryRoster";
import { TrySetup } from "./TrySetup";

const STEPS: DraftStep[] = ["setup", "roster", "draw", "lineup"];

// 로그인 없이 라인업 짜보기(/try). 초안은 이 기기 localStorage에만 두고, 게시 전에는 서버로 보내지 않는다
export function TryApp() {
  const draft = useDraft();
  const router = useRouter();
  const [resetOpen, setResetOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  // 짜 둔 배치를 지우기 전 확인. 확인하면 next를 저장한다
  const [discard, setDiscard] = useState<{ next: Draft } | null>(null);
  // 시트가 닫히는 동안에도 마지막으로 연 종류의 문구를 유지한다(다시 추첨 문구로 바뀌지 않게)
  const [discardKind, setDiscardKind] = useState<"redraw" | "setup">("redraw");

  // 기기마다 처음 열 때 한 번만 기록한다(기다리지 않는다)
  useEffect(() => {
    if (claimDraftOpened()) void logDraftOpened();
  }, []);

  // 초안이 없거나 깨졌으면 새 초안으로 시작한다
  useEffect(() => {
    if (draft === null) saveDraft(newDraft());
  }, [draft]);

  // 추첨 결과가 없는데 추첨·배치 단계로 저장돼 있으면 명단부터 다시 한다
  const step: DraftStep | undefined =
    draft && (draft.step === "draw" || draft.step === "lineup") && (!draft.teams || draft.matches.length === 0) ? "roster" : draft?.step;

  // 단계가 바뀌면 맨 위부터 보인다(한 화면 안에서 단계가 이어진다)
  useEffect(() => {
    if (step) window.scrollTo(0, 0);
  }, [step]);

  if (!draft || !step) return <PageSkeleton />;

  const goTo = (s: DraftStep) => saveDraft({ ...draft, step: s });

  // 교체·포지션을 바꿔 둔 배치가 사라지는 변경은 확인을 받는다
  const guard = (kind: "redraw" | "setup", next: Draft) => {
    if (lineupEdited(draft)) {
      setDiscardKind(kind);
      setDiscard({ next });
    }
    else saveDraft(next);
  };
  const changeSetup = (s: DraftSetup) => {
    // 이미 고른 값을 다시 눌렀으면 아무것도 바꾸지 않는다(추첨·배치를 지우지 않는다)
    if (sameSetup(s, draft.setup)) return;
    guard("setup", withSetup(draft, s));
  };

  const publish = async () => {
    setPublishing(true);
    try {
      // 저장된 세션만 읽는다(네트워크 없음). 로그인돼 있으면 바로 게시 화면으로
      const { data } = await createBrowserSupabase().auth.getSession();
      if (data.session) {
        router.push("/try/publish");
        return;
      }
    } catch {
      // 세션을 읽지 못하면 로그인부터 받는다
    }
    setPublishing(false);
    setLoginOpen(true);
  };

  const restart = () => {
    clearDraft();
    saveDraft(newDraft());
    setResetOpen(false);
  };

  const current = STEPS.indexOf(step);

  return (
    <>
      <Header
        title="라인업 짜보기"
        right={
          <button
            type="button"
            onClick={() => setResetOpen(true)}
            className="flex min-h-11 items-center rounded-xl bg-card px-3.5 text-[13px] font-bold text-text"
          >
            처음부터
          </button>
        }
      />
      <div className="flex-1 px-[18px] pb-[130px]">
        <Chip>로그인 없이 짜는 중이에요 · 이 기기에만 저장돼요</Chip>

        <ol aria-label="단계" className="mt-3 flex gap-1 rounded-[14px] border border-line bg-card p-1">
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1">
              {i === current ? (
                <span
                  aria-current="step"
                  className="flex min-h-11 flex-1 items-center justify-center rounded-[10px] bg-card2 text-[13px] font-extrabold text-text shadow-[inset_0_0_0_1px_var(--color-lime)]"
                >
                  <span aria-hidden="true" className="mr-1 text-[9px] text-lime">
                    ●
                  </span>
                  {STEP_LABELS[s]}
                </span>
              ) : i < current ? (
                // 지난 단계: 눌러서 되돌아간다
                <button
                  type="button"
                  onClick={() => goTo(s)}
                  className="flex min-h-11 flex-1 items-center justify-center rounded-[10px] text-[13px] font-bold text-text"
                >
                  <span aria-hidden="true" className="mr-1 text-sub">
                    ✓
                  </span>
                  {STEP_LABELS[s]}
                </button>
              ) : (
                <span className="flex min-h-11 flex-1 items-center justify-center text-[13px] font-semibold text-mute">{STEP_LABELS[s]}</span>
              )}
            </li>
          ))}
        </ol>

        {step === "setup" && (
          <TrySetup setup={draft.setup} onChange={changeSetup} onNext={() => goTo("roster")} />
        )}
        {step === "roster" && <TryRoster draft={{ ...draft, step }} onChange={saveDraft} onRedraw={(d) => guard("redraw", d)} />}
        {step === "draw" && <TryDraw draft={draft} onChange={saveDraft} onRedraw={(d) => guard("redraw", d)} />}
        {step === "lineup" && <TryLineup draft={draft} onChange={saveDraft} onPublish={() => void publish()} publishing={publishing} />}
      </div>

      <Sheet open={resetOpen} onClose={() => setResetOpen(false)} title="처음부터 다시 짤까요?">
        <p className="mb-4 break-keep text-[14px] text-sub">짜 둔 명단과 배치가 지워져요</p>
        <div className="flex gap-2">
          <Button variant="secondary" className="w-2/5! shrink-0" onClick={() => setResetOpen(false)}>
            취소
          </Button>
          <Button variant="primary" onClick={restart}>
            처음부터
          </Button>
        </div>
      </Sheet>

      <Sheet
        open={discard !== null}
        onClose={() => setDiscard(null)}
        title={discardKind === "setup" ? "설정을 바꿀까요?" : "다시 추첨할까요?"}
      >
        <p className="mb-4 break-keep text-[14px] text-sub">지금 짜 둔 배치가 사라져요</p>
        <div className="flex gap-2">
          <Button variant="secondary" className="w-2/5! shrink-0" onClick={() => setDiscard(null)}>
            취소
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              if (discard) saveDraft(discard.next);
              setDiscard(null);
            }}
          >
            {discardKind === "setup" ? "바꾸기" : "다시 추첨"}
          </Button>
        </div>
      </Sheet>

      <TryLoginSheet open={loginOpen} onClose={() => setLoginOpen(false)} />
    </>
  );
}
