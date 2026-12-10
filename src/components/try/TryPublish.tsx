"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { importDraft } from "@/features/try/actions";
import { periodCount } from "@/lib/game/periods";
import { newClientOpId } from "@/lib/offline/queue";
import { reasonCopy } from "@/lib/reason-copy";
import { toImportPayload } from "@/lib/try/draft";
import { clearDraft, saveDraft, useDraft } from "@/lib/try/draftStore";
import { normalizeName } from "@/lib/validate";
import { BottomBar } from "./BottomBar";

// 로그인 뒤 짜보기 초안으로 모임을 만들고 바로 게시한다(/try/publish)
export function TryPublish() {
  const draft = useDraft();
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // 게시를 마치고 라인업으로 가는 중. 초안을 지운 뒤 "짜 둔 라인업이 없어요"가 잠깐 보이지 않게 한다
  const [done, setDone] = useState(false);
  // 다시 렌더되기 전의 빠른 두 번째 탭도 막는다(모임이 둘 생기지 않게)
  const sending = useRef(false);

  if (draft === undefined || done) return <PageSkeleton />;

  const payload = draft && toImportPayload(draft);
  if (!draft || !payload) {
    return (
      <>
        <Header title="모임 만들기" />
        <div className="flex-1 px-[18px] pt-2">
          <section className="rounded-[18px] border border-line bg-card p-4 text-center">
            <div className="text-[17px] font-extrabold">짜 둔 라인업이 없어요</div>
            <Link
              href="/try"
              className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-lime px-4 text-[15px] font-extrabold text-bg"
            >
              새로 짜보기
            </Link>
          </section>
        </div>
      </>
    );
  }

  const summary = `${payload.players.length}명 · ${payload.setup.team_count}팀 · ${periodCount(payload.setup.period_mode, payload.matches.length)}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending.current) return;
    if (!normalizeName(name)) {
      setError("모임 이름을 입력해주세요.");
      return;
    }
    sending.current = true;
    setPending(true);
    setError(null);
    // 응답을 잃고 다시 눌러도 같은 모임을 돌려받도록 보내기 전에 id를 초안에 저장한다
    const sent = draft.importId ? draft : { ...draft, importId: newClientOpId() };
    if (sent !== draft) saveDraft(sent);
    try {
      const res = await importDraft(name, sent);
      if (res.ok) {
        setDone(true);
        clearDraft();
        router.replace(`/t/${res.data.teamId}/g/${res.data.gameId}/lineup?from=try`);
        return;
      }
      setError(reasonCopy(res.reason));
    } catch {
      setError(reasonCopy("unknown"));
    }
    sending.current = false;
    setPending(false);
  };

  return (
    <form onSubmit={submit} className="flex flex-1 flex-col">
      <Header title="모임 만들기" backHref="/try" />
      <div className="flex-1 px-[18px] pb-[130px] pt-1.5">
        <p className="text-[14px] font-bold text-sub">{summary}</p>
        <Field
          label="모임 이름"
          name="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="FC 수요일"
          maxLength={30}
          autoComplete="off"
        />
        {error && (
          <p role="alert" className="mt-4 text-[13px] font-bold text-danger">
            {error}
          </p>
        )}
      </div>
      <BottomBar>
        <Button variant="primary" type="submit" disabled={pending}>
          모임 만들고 게시하기
        </Button>
      </BottomBar>
    </form>
  );
}
