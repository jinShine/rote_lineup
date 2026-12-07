"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { kickMember, regenerateInvite, relinkMember, setMemberRole, type MemberActionResult } from "@/features/teams/actions";

export type MemberRow = {
  userId: string;
  role: "owner" | "member";
  playerId: string | null;
  playerName: string | null;
  isMe: boolean;
};
// 운영자에게만 전달된다
export type PlayerOption = { id: string; name: string; linkedUserId: string | null };

type Dialog =
  | { kind: "kick"; member: MemberRow }
  | { kind: "relink"; member: MemberRow }
  | { kind: "regenerate" }
  | null;

const FAIL_TEXT: Record<string, string> = {
  forbidden: "운영자만 할 수 있어요.",
  last_owner: "마지막 운영자는 바꿀 수 없어요. 먼저 다른 운영자를 지정해주세요.",
  player_taken: "이미 다른 분과 연결된 이름이에요.",
  failed: "처리하지 못했어요. 잠시 후 다시 시도해주세요.",
};

const actionBtn = "flex min-h-11 items-center rounded-xl border border-line bg-card2 px-3.5 text-[13px] font-bold";

export function MemberList({
  teamId,
  members,
  players,
  isOwner,
}: {
  teamId: string;
  members: MemberRow[];
  players: PlayerOption[];
  isOwner: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string | null>(null);

  const label = (m: MemberRow) => m.playerName ?? "연결 안 됨";

  // 결과를 토스트로 알리고 목록을 새로 불러온다. 실패하면 시트를 닫지 않고 문구를 보여준다
  const run = (task: () => Promise<MemberActionResult>, done: string) => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await task();
        if (!result.ok) {
          setError(FAIL_TEXT[result.reason]);
          return;
        }
        toast(done);
        setDialog(null);
        router.refresh();
      } catch {
        setError(FAIL_TEXT.failed);
      }
    });
  };

  const regenerate = () => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await regenerateInvite(teamId);
        if (!result.ok) {
          setError(FAIL_TEXT[result.reason]);
          return;
        }
        let copied = false;
        try {
          await navigator.clipboard.writeText(`${window.location.origin}/join/${result.token}`);
          copied = true;
        } catch {
          // 복사 권한이 없으면 홈의 "초대 링크 복사"로 복사한다
        }
        toast(copied ? "새 초대 링크를 만들었어요. 복사해뒀어요" : "새 초대 링크를 만들었어요");
        setDialog(null);
        router.refresh();
      } catch {
        setError(FAIL_TEXT.failed);
      }
    });
  };

  const close = () => {
    setDialog(null);
    setError(null);
  };

  return (
    <>
      <div className="mb-2 text-xs font-bold text-sub">가입 멤버 {members.length}명</div>
      <ul className="divide-y divide-line rounded-[18px] border border-line bg-card px-3.5 py-1">
        {members.map((m) => (
          <li key={m.userId} className="py-2.5">
            <div className="flex min-h-11 items-center gap-3 px-1">
              <Avatar />
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[15px] font-semibold ${m.playerName ? "" : "text-sub"}`}>
                  {label(m)}
                  {m.isMe && <span className="ml-1.5 text-xs font-bold text-lime">· 나</span>}
                </span>
                <span className="block text-xs text-sub">{m.playerName ? "선수 연결됨" : "선수와 연결되지 않았어요"}</span>
              </span>
              <Chip tone={m.role === "owner" ? "lime" : "default"}>{m.role === "owner" ? "운영자" : "멤버"}</Chip>
            </div>
            {isOwner && !m.isMe && (
              <div className="mt-2 flex flex-wrap gap-2 px-1">
                <button type="button" className={actionBtn} onClick={() => setDialog({ kind: "relink", member: m })}>
                  연결 수정
                </button>
                <button
                  type="button"
                  className={actionBtn}
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => setMemberRole(teamId, m.userId, m.role === "owner" ? "member" : "owner"),
                      m.role === "owner" ? `${label(m)}님을 멤버로 바꿨어요` : `${label(m)}님을 운영자로 지정했어요`,
                    )
                  }
                >
                  {m.role === "owner" ? "운영자 해제" : "운영자로 지정"}
                </button>
                <button
                  type="button"
                  className={`${actionBtn} border-danger/40 text-danger`}
                  onClick={() => setDialog({ kind: "kick", member: m })}
                >
                  내보내기
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {isOwner && (
        <section className="mt-[18px]">
          <button
            type="button"
            onClick={() => setDialog({ kind: "regenerate" })}
            className="flex min-h-14 w-full items-center gap-3 rounded-[18px] border border-line bg-card px-4 py-2.5 text-left"
          >
            <span className="flex-1">
              <span className="block text-[15px] font-semibold">초대 링크 새로 만들기</span>
              <span className="block text-xs text-sub">옛 링크는 바로 쓸 수 없게 돼요</span>
            </span>
            <span className="text-sub" aria-hidden="true">
              ›
            </span>
          </button>
        </section>
      )}

      {dialog?.kind === "kick" && (
        <Sheet open onClose={close} title={`${label(dialog.member)}님을 내보낼까요?`}>
          <p className="mt-2 text-[13px] leading-relaxed text-sub">
            이 모임에서 나가게 되고, 초대 링크로도 다시 들어올 수 없어요. 선수 명단과 지난 기록은 그대로 남아요.
          </p>
          {error && <p role="alert" className="mt-3 text-[13px] font-bold text-danger">⚠ {error}</p>}
          <div className="mt-5 flex flex-col gap-2.5">
            <Button
              variant="secondary"
              disabled={pending}
              className="border-danger/40 text-danger"
              onClick={() => run(() => kickMember(teamId, dialog.member.userId), `${label(dialog.member)}님을 내보냈어요`)}
            >
              내보내기
            </Button>
            <Button variant="secondary" disabled={pending} onClick={close}>
              취소
            </Button>
          </div>
        </Sheet>
      )}

      {dialog?.kind === "regenerate" && (
        <Sheet open onClose={close} title="초대 링크를 새로 만들까요?">
          <p className="mt-2 text-[13px] leading-relaxed text-sub">
            지금까지 공유한 링크로는 더 이상 가입할 수 없어요. 이미 가입한 멤버는 그대로예요.
          </p>
          {error && <p role="alert" className="mt-3 text-[13px] font-bold text-danger">⚠ {error}</p>}
          <div className="mt-5 flex flex-col gap-2.5">
            <Button variant="primary" disabled={pending} onClick={regenerate}>
              새로 만들기
            </Button>
            <Button variant="secondary" disabled={pending} onClick={close}>
              취소
            </Button>
          </div>
        </Sheet>
      )}

      {dialog?.kind === "relink" && (
        <Sheet open onClose={close} title="어느 선수와 연결할까요?">
          <p className="mt-1 text-[13px] text-sub">
            지금은 {dialog.member.playerName ? `${dialog.member.playerName}님과 연결돼 있어요.` : "연결된 선수가 없어요."}
          </p>
          {error && <p role="alert" className="mt-3 text-[13px] font-bold text-danger">⚠ {error}</p>}
          <div className="mt-3 grid grid-cols-3 gap-2">
            {players.map((p) => {
              const mine = p.linkedUserId === dialog.member.userId;
              const taken = p.linkedUserId !== null && !mine;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={taken || mine || pending}
                  onClick={() => run(() => relinkMember(teamId, dialog.member.userId, p.id), `${p.name}님으로 연결했어요`)}
                  className={`min-h-14 rounded-xl px-1.5 py-3 text-center text-[13px] font-bold ${
                    taken || mine ? "border border-line bg-card text-mute" : "bg-card2"
                  }`}
                >
                  <span className="block break-words">{p.name}</span>
                  {(taken || mine) && (
                    <small className="mt-0.5 block text-[10px] font-semibold text-sub">{mine ? "현재 연결" : "연결됨"}</small>
                  )}
                </button>
              );
            })}
          </div>
          {dialog.member.playerId && (
            <Button
              variant="secondary"
              className="mt-3.5 !h-[46px] !text-sm"
              disabled={pending}
              onClick={() => run(() => relinkMember(teamId, dialog.member.userId, null), "연결을 끊었어요")}
            >
              연결 끊기
            </Button>
          )}
        </Sheet>
      )}
    </>
  );
}
