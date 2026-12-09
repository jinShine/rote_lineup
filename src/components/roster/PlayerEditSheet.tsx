"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { archivePlayer, clearPersonalData, savePlayer } from "@/features/roster/actions";
import { POSITIONS } from "@/features/roster/positions";
import { uploadPhoto } from "@/features/roster/uploadPhoto";
import type { RosterPlayer } from "./RosterManager";

type Mode = "edit" | "confirmArchive" | "confirmClear";

// 포지션 선택. 선택 상태는 색뿐 아니라 ✓ 표시와 aria-pressed로도 알린다
function PosPicker({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly string[];
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  return (
    <div>
      <div className="mb-2 mt-[18px] text-xs font-bold text-sub">{label}</div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((pos) => {
          const on = value === pos;
          return (
            <button
              key={pos}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? null : pos)}
              className={`flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-xl border px-3.5 text-sm font-bold ${
                on ? "border-lime bg-card2 text-text" : "border-line bg-card text-sub"
              }`}
            >
              {on && <span aria-hidden="true">✓</span>}
              {pos}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// 운영자 전용 작업 실패 문구
function ownerError(reason: "forbidden" | "failed") {
  return reason === "forbidden" ? "운영자만 할 수 있어요." : "저장하지 못했어요. 잠시 후 다시 시도해주세요.";
}

export function PlayerEditSheet({
  player,
  sport,
  isOwner,
  onClose,
  onPendingChange,
}: {
  player: RosterPlayer;
  sport: "futsal" | "soccer";
  isOwner: boolean;
  onClose: () => void;
  // 저장 중인지 목록에 알린다(저장 중에는 목록 행 버튼을 막는다)
  onPendingChange?: (pending: boolean) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<Mode>("edit");
  const [name, setName] = useState(player.displayName);
  const [mainPos, setMainPos] = useState(player.mainPos);
  const [subPos, setSubPos] = useState(player.subPos);
  const [memo, setMemo] = useState(player.memo ?? "");
  const [phone, setPhone] = useState(player.phone ?? "");
  // 업로드 직후 줄인 사진 미리보기. 서버 새로고침으로 photoUrl이 바뀌면 서버 값을 쓴다
  const [preview, setPreview] = useState<{ url: string; base: string | null } | null>(null);
  const photoUrl = preview && preview.base === player.photoUrl ? preview.url : player.photoUrl;
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // 시트가 닫히면(저장 성공 후 포함) 저장 중 표시를 풀어준다
  useEffect(() => {
    onPendingChange?.(pending);
    return () => onPendingChange?.(false);
  }, [pending, onPendingChange]);

  // 미리보기 object URL은 바뀌거나 시트가 닫힐 때 해제한다
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  // 실패해도 시트를 닫지 않고 문구를 보여준다
  const run = (task: () => Promise<boolean | void>, done?: string) => {
    setError(null);
    startTransition(async () => {
      try {
        const keepOpen = await task();
        if (keepOpen === false) return;
        if (done) toast(done);
        router.refresh();
        onClose();
      } catch {
        setError("저장하지 못했어요. 잠시 후 다시 시도해주세요.");
        setMode("edit");
      }
    });
  };

  const save = () =>
    run(async () => {
      // 선수 정보와 운영 정보를 한 번에 저장한다(멤버는 운영 정보를 보내지 않는다)
      const result = await savePlayer(
        player.id,
        { displayName: name, mainPos, subPos },
        isOwner ? { memo, phone } : null,
      );
      if (!result.ok) {
        setError(
          result.reason === "duplicate"
            ? "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요."
            : result.reason === "invalid"
              ? "이름은 1~30자로 입력해주세요."
              : result.reason === "not_owner"
                ? "운영자만 할 수 있어요."
                : "저장하지 못했어요. 잠시 후 다시 시도해주세요.",
        );
        return false;
      }
    }, "저장했어요");

  const onPhoto = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    startTransition(async () => {
      try {
        const resized = await uploadPhoto(player.id, file);
        setPreview({ url: URL.createObjectURL(resized), base: player.photoUrl });
        toast("사진을 바꿨어요");
        router.refresh();
      } catch {
        setError("사진을 올리지 못했어요. 잠시 후 다시 시도해주세요.");
      }
    });
  };

  if (mode !== "edit") {
    const archive = mode === "confirmArchive";
    return (
      <Sheet open onClose={onClose} title={archive ? `${player.displayName}님을 삭제할까요?` : "사진·연락처를 지울까요?"}>
        <p className="mt-2 text-[13px] leading-relaxed text-sub">
          {archive
            ? "새 경기에서 불러올 수 없게 돼요. 지난 기록은 유지돼요"
            : "사진, 운영 메모, 전화번호가 지워져요. 표시 이름은 지난 기록을 위해 남아요."}
        </p>
        {error && <p role="alert" className="mt-3 text-[13px] font-bold text-danger">⚠ {error}</p>}
        <div className="mt-5 flex flex-col gap-2.5">
          <Button
            variant="secondary"
            disabled={pending}
            className="border-danger/40 text-danger"
            onClick={() =>
              run(
                async () => {
                  const result = await (archive ? archivePlayer(player.id) : clearPersonalData(player.id));
                  if (result.ok) return;
                  setError(ownerError(result.reason));
                  return false;
                },
                archive ? "삭제했어요" : "지웠어요",
              )
            }
          >
            {archive ? "삭제" : "지우기"}
          </Button>
          <Button variant="secondary" disabled={pending} onClick={() => setMode("edit")}>
            취소
          </Button>
        </div>
      </Sheet>
    );
  }

  const options = POSITIONS[sport];
  return (
    <Sheet open onClose={onClose} title="팀원 정보">
      <div className="mt-3 flex items-center gap-3">
        <Avatar src={photoUrl} />
        <button
          type="button"
          disabled={pending}
          onClick={() => fileRef.current?.click()}
          className="flex min-h-11 items-center rounded-xl border border-line bg-card2 px-3.5 text-[13px] font-bold"
        >
          사진 바꾸기
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          aria-label="사진 파일"
          className="hidden"
          onChange={(e) => {
            onPhoto(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      <label htmlFor="player-name" className="mb-2 mt-[18px] block text-xs font-bold text-sub">
        표시 이름
      </label>
      <div className="flex min-h-[46px] items-center rounded-[14px] border border-line bg-card px-3.5 py-3">
        <input
          id="player-name"
          value={name}
          maxLength={30}
          onChange={(e) => setName(e.target.value)}
          className="flex-1 border-0 bg-transparent text-base text-text outline-none"
        />
      </div>

      <PosPicker label="주 포지션" options={options} value={mainPos} onChange={setMainPos} />
      <PosPicker label="보조 포지션" options={options} value={subPos} onChange={setSubPos} />

      {/* 운영자 전용: 멤버에게는 렌더링하지 않는다 */}
      {isOwner && (
        <>
          <label htmlFor="player-memo" className="mb-2 mt-[18px] block text-xs font-bold text-sub">
            운영 메모
          </label>
          <textarea
            id="player-memo"
            value={memo}
            maxLength={500}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="운영자에게만 보여요"
            className="min-h-24 w-full resize-none rounded-[14px] border border-line bg-card p-3 text-base text-text outline-none"
          />
          <label htmlFor="player-phone" className="mb-2 mt-[18px] block text-xs font-bold text-sub">
            전화번호
          </label>
          <div className="flex min-h-[46px] items-center rounded-[14px] border border-line bg-card px-3.5 py-3">
            <input
              id="player-phone"
              type="tel"
              value={phone}
              maxLength={30}
              onChange={(e) => setPhone(e.target.value)}
              className="flex-1 border-0 bg-transparent text-base text-text outline-none"
            />
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="mt-3 text-[13px] font-bold text-danger">
          ⚠ {error}
        </p>
      )}

      <div className="mt-5">
        <Button variant="primary" disabled={pending} onClick={save}>
          저장
        </Button>
      </div>
      {isOwner && (
        <div className="mt-2.5 flex flex-col gap-2.5">
          <Button variant="secondary" disabled={pending} onClick={() => setMode("confirmClear")}>
            사진·연락처 지우기
          </Button>
          <Button
            variant="secondary"
            disabled={pending}
            className="border-danger/40 text-danger"
            onClick={() => setMode("confirmArchive")}
          >
            삭제
          </Button>
        </div>
      )}
    </Sheet>
  );
}
