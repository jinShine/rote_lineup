"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { archivePlayer, clearPersonalData, updatePlayer, updatePrivate } from "@/features/roster/actions";
import { uploadPhoto } from "@/features/roster/uploadPhoto";
import type { RosterPlayer } from "./RosterManager";

const POSITIONS = {
  futsal: ["GK", "DF", "MF", "FW", "피보", "아라"],
  soccer: ["GK", "CB", "LB", "RB", "DM", "CM", "AM", "LW", "RW", "ST"],
} as const;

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

export function PlayerEditSheet({
  player,
  sport,
  isOwner,
  onClose,
}: {
  player: RosterPlayer;
  sport: "futsal" | "soccer";
  isOwner: boolean;
  onClose: () => void;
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
  const [photoUrl, setPhotoUrl] = useState(player.photoUrl);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
      const result = await updatePlayer(player.id, { displayName: name, mainPos, subPos });
      if (!result.ok) {
        setError(
          result.reason === "duplicate"
            ? "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요."
            : "이름은 1~30자로 입력해주세요.",
        );
        return false;
      }
      if (isOwner) await updatePrivate(player.id, { memo, phone });
    }, "저장했어요");

  const onPhoto = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    startTransition(async () => {
      try {
        await uploadPhoto(player.id, file);
        setPhotoUrl(URL.createObjectURL(file));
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
                () => (archive ? archivePlayer(player.id) : clearPersonalData(player.id)),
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
          className="flex-1 border-0 bg-transparent text-[15px] text-text outline-none"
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
            className="min-h-24 w-full resize-none rounded-[14px] border border-line bg-card p-3 text-[14px] text-text outline-none"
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
              className="flex-1 border-0 bg-transparent text-[15px] text-text outline-none"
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
