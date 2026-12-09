"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { PasteResolver } from "@/components/roster/PasteResolver";
import { RedrawConfirmSheet } from "@/components/game/RedrawConfirmSheet";
import { addAttendees, clearDraw, removeAttendee, removeAttendees, renameTemp, type AttendeeRow } from "@/features/games/actions";
import type { PasteItem, RosterEntry } from "@/lib/names";
import { NAME_MAX, normalizeName } from "@/lib/validate";
import { useServerRev } from "@/lib/game/useServerRev";

export type { AttendeeRow };

export type AttendPlayer = {
  id: string;
  displayName: string;
  mainPos: string | null;
  photoUrl: string | null;
  // 보관된 선수는 이미 참석자일 때만 목록에 남는다(체크 해제만 가능)
  archived: boolean;
  // 직전 경기 attendees.player_id에 있었는지(이름이 아니라 id로 판단)
  lastAttended: boolean;
};

type Props = {
  teamId: string;
  gameId: string;
  format: number;
  teamCount: number;
  players: AttendPlayer[];
  attendees: AttendeeRow[];
  // 추첨이 끝났으면 읽기 전용
  drawn: boolean;
  // 추첨 되돌리기 확인 문구에 쓰는 쿼터 수
  quarterCount?: number;
  // 게스트 이름 중복 검사용 팀원 이름(보관 포함). 생략하면 players 이름
  playerNames?: string[];
  // 서버 리비전(games.draft_rev). 바뀌면 참석자 목록을 서버 값으로 다시 맞춘다
  serverRev: number;
};

const DUP_MSG = "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.";
const DRAWN_MSG = "추첨 후에는 참석자를 바꾸려면 다시 추첨해야 해요";

function reasonMessage(reason: string): string {
  if (reason === "duplicate_name") return DUP_MSG;
  if (reason === "already_drawn") return DRAWN_MSG;
  if (reason === "invalid_name") return `이름은 1~${NAME_MAX}자로 적어주세요.`;
  return "저장하지 못했어요. 잠시 후 다시 시도해주세요.";
}

// 낙관적 추가 중인 행의 임시 id
const pendingId = (playerId: string) => `pending:${playerId}`;

export function AttendancePicker({
  teamId,
  gameId,
  format,
  teamCount,
  players,
  attendees,
  drawn,
  quarterCount = 0,
  playerNames,
  serverRev,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  // 숨겨진(Activity) 화면도 DOM에 남으므로 고정 id 대신 useId
  const guestTitleId = useId();
  // 투표 명단 붙여넣기 · 게스트 추가 시트. 시트는 닫히면 내용을 지우므로 다시 열면 빈 칸이다
  const [pasteOpen, setPasteOpen] = useState(false);
  const [guestOpen, setGuestOpen] = useState(false);
  const [rows, setRows] = useState<AttendeeRow[]>(attendees);
  // 서버 리비전이 바뀌면(router.refresh로 다른 사람의 변경을 받거나 다른 화면에서 돌아옴) 서버 목록으로 다시 맞춘다
  useServerRev(serverRev, () => setRows(attendees));
  // 저장 중인 선수 id(같은 행을 연달아 누르지 못하게)
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<AttendeeRow | null>(null);
  // 추첨 되돌리기 확인 시트
  const [undoOpen, setUndoOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);

  // 다른 화면으로 가서 이 화면이 숨겨지면(Activity) 열려 있던 시트를 닫는다. 돌아왔을 때 시트가 떠 있지 않게
  useLayoutEffect(
    () => () => {
      setPasteOpen(false);
      setGuestOpen(false);
      setRenaming(null);
      setUndoOpen(false);
    },
    [],
  );

  const byPlayer = useMemo(() => {
    const m = new Map<string, AttendeeRow>();
    rows.forEach((r) => r.playerId && m.set(r.playerId, r));
    return m;
  }, [rows]);
  const tempRows = rows.filter((r) => r.tempName !== null);
  const count = rows.length;
  const canDraw = count >= teamCount * 2;

  const allPlayerNames = useMemo(() => playerNames ?? players.map((p) => p.displayName), [playerNames, players]);
  const takenNames = useMemo(() => new Set([...allPlayerNames, ...rows.map((r) => r.name)]), [allPlayerNames, rows]);
  const lastIds = useMemo(() => players.filter((p) => p.lastAttended && !p.archived).map((p) => p.id), [players]);
  const anyBusy = busy.size > 0;

  const setBusyFor = (ids: string[], on: boolean) =>
    setBusy((cur) => {
      const next = new Set(cur);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const failed = (reason: string) => {
    toast(reasonMessage(reason));
    // 다른 사람이 먼저 추첨했으면 새 상태(읽기 전용)를 받아온다
    if (reason === "already_drawn") router.refresh();
  };

  // 팀원 여러 명을 한 번에 추가(낙관적). 실패하면 넣었던 임시 행을 뺀다
  const addPlayers = async (list: AttendPlayer[]) => {
    if (list.length === 0) return;
    const ids = list.map((p) => p.id);
    setRows((cur) => [...cur, ...list.map((p) => ({ id: pendingId(p.id), playerId: p.id, tempName: null, name: p.displayName }))]);
    setBusyFor(ids, true);
    const res = await addAttendees(gameId, ids, []);
    setBusyFor(ids, false);
    setRows((cur) => {
      const rest = cur.filter((r) => !ids.some((id) => r.id === pendingId(id)));
      if (!res.ok) return rest;
      // 이미 참석 중이라 서버가 무시한 선수는 다시 불러와 실제 행으로 맞춘다
      return [...rest, ...res.data.added];
    });
    if (!res.ok) failed(res.reason);
    else if (res.data.added.length < ids.length) router.refresh();
  };

  // 참석자 빼기(낙관적). 실패하면 되돌린다. 이미 없는 행(not_found)은 성공으로 본다
  const removeRows = async (targets: AttendeeRow[]) => {
    if (targets.length === 0) return;
    const keys = targets.map((r) => r.playerId ?? r.id);
    setRows((cur) => cur.filter((r) => !targets.some((t) => t.id === r.id)));
    setBusyFor(keys, true);
    const results = await Promise.all(targets.map((t) => removeAttendee(t.id)));
    setBusyFor(keys, false);
    const back = targets.filter((_, i) => {
      const r = results[i];
      return !r.ok && r.reason !== "not_found";
    });
    if (back.length > 0) {
      setRows((cur) => [...cur, ...back]);
      const first = results.find((r) => !r.ok);
      failed(first && !first.ok ? first.reason : "unknown");
    }
  };

  // [전체 해제]: 팀원 참석자를 한 번의 호출로 뺀다(게스트는 남긴다). 실패하면 되돌린다
  const removeAllMembers = async () => {
    const targets = rows.filter((r) => r.playerId !== null && !r.id.startsWith("pending:"));
    if (targets.length === 0) return;
    const keys = targets.map((r) => r.playerId ?? r.id);
    setRows((cur) => cur.filter((r) => !targets.some((t) => t.id === r.id)));
    setBusyFor(keys, true);
    const res = await removeAttendees(gameId, targets.map((t) => t.id));
    setBusyFor(keys, false);
    if (!res.ok) {
      setRows((cur) => [...cur, ...targets.filter((t) => !cur.some((r) => r.id === t.id))]);
      failed(res.reason);
    }
  };

  const toggle = (p: AttendPlayer) => {
    if (busy.has(p.id)) return;
    const row = byPlayer.get(p.id);
    if (row) void removeRows([row]);
    else void addPlayers([p]);
  };

  // 지난 경기 참석자와 정확히 같게 맞춘다(게스트는 그대로 둔다)
  const pickLast = () => {
    const want = new Set(lastIds);
    void addPlayers(players.filter((p) => want.has(p.id) && !byPlayer.has(p.id)));
    void removeRows(rows.filter((r) => r.playerId !== null && !want.has(r.playerId) && !r.id.startsWith("pending:")));
  };

  const onPaste = async (items: PasteItem[]) => {
    const ids = [...new Set(items.flatMap((i) => (i.choice?.kind === "member" ? [i.choice.playerId] : [])))];
    const temps = items.filter((i) => i.choice?.kind === "new").map((i) => normalizeName(i.name));
    const res = await addAttendees(gameId, ids, temps);
    if (!res.ok) {
      // 추첨됐거나(읽기 전용으로) 화면이 오래돼 서버에만 있는 이름과 겹쳤으면 새 목록을 받아온다.
      // 새 참석자 이름이 takenNames에 들어오면 겹친 카드만 충돌로 표시된다
      if (res.reason === "already_drawn" || res.reason === "duplicate_name") router.refresh();
      throw new Error(reasonMessage(res.reason));
    }
    const added = res.data.added;
    setRows((cur) => [...cur.filter((r) => !added.some((a) => a.id === r.id)), ...added]);
    toast(added.length > 0 ? `${added.length}명을 참석자로 추가했어요` : "이미 모두 참석자예요");
    setPasteOpen(false);
  };

  // 게스트 한 명 추가(같은 addAttendees의 temps). 오류 문구는 시트가 보여준다
  const addGuest = async (name: string): Promise<string | null> => {
    const res = await addAttendees(gameId, [], [name]);
    if (!res.ok) {
      if (res.reason === "already_drawn") {
        setGuestOpen(false);
        failed(res.reason);
        return null;
      }
      if (res.reason === "duplicate_name") router.refresh();
      return reasonMessage(res.reason);
    }
    const added = res.data.added;
    setRows((cur) => [...cur.filter((r) => !added.some((a) => a.id === r.id)), ...added]);
    setGuestOpen(false);
    toast(`${added[0]?.name ?? name}님을 게스트로 추가했어요`);
    return null;
  };

  // 추첨을 되돌리고(팀 배정·배치 삭제) 이 화면을 새로 불러와 편집 상태로 돌아온다
  const undoDraw = async () => {
    setUndoing(true);
    const res = await clearDraw(gameId);
    setUndoing(false);
    setUndoOpen(false);
    if (!res.ok) return toast("되돌리지 못했어요. 잠시 후 다시 시도해주세요.");
    toast("추첨을 되돌렸어요. 참석자를 바꿀 수 있어요");
    router.refresh();
  };

  // 명단에 보일 팀원: 보관 안 된 팀원 + 보관됐지만 이미 참석 중인 팀원
  const visiblePlayers = players.filter((p) => !p.archived || byPlayer.has(p.id));
  const activePlayers = players.filter((p) => !p.archived);
  const roster: RosterEntry[] = activePlayers.map((p) => ({ id: p.id, displayName: p.displayName }));
  const unpicked = activePlayers.filter((p) => !byPlayer.has(p.id));
  const memberCount = rows.filter((r) => r.playerId !== null).length;

  // "참석 N명 / 팀원 M명" + [전체 선택] [전체 해제]. 추첨 뒤·저장 중에는 비활성
  const bulkRow = (
    <div className="mb-1 mt-1 flex min-h-11 items-center gap-2">
      <span data-testid="attend-counts" className="text-[13px] text-sub">
        참석 <b className="text-text">{count}명</b> / 팀원 {activePlayers.length}명
      </span>
      <span className="flex-1" />
      <TextAction disabled={drawn || anyBusy || unpicked.length === 0} onClick={() => void addPlayers(unpicked)}>
        전체 선택
      </TextAction>
      <TextAction disabled={drawn || anyBusy || memberCount === 0} onClick={() => void removeAllMembers()}>
        전체 해제
      </TextAction>
    </div>
  );

  // [📋 투표 명단 붙여넣기] [＋ 게스트 추가]. 추첨 뒤에는 다른 참석자 편집처럼 비활성
  const addRow = (
    <div className="mb-3 grid grid-cols-2 gap-2">
      <AddButton icon="📋" disabled={drawn} onClick={() => setPasteOpen(true)}>
        투표 명단 붙여넣기
      </AddButton>
      <AddButton icon="＋" disabled={drawn} onClick={() => setGuestOpen(true)}>
        게스트 추가
      </AddButton>
    </div>
  );

  return (
    <>
      <div className="flex-1 px-[18px] pb-44">
        {drawn ? (
          <>
            <div className="mb-3 mt-1 rounded-[14px] border border-line bg-card px-3.5 py-3 text-[13px] text-sub">
              <p className="flex gap-2">
                <span aria-hidden="true">ⓘ</span>
                <span className="break-keep">{DRAWN_MSG}</span>
              </p>
              <button
                type="button"
                onClick={() => setUndoOpen(true)}
                className="mt-1.5 inline-flex min-h-11 items-center"
              >
                <span className="rounded-full border border-line bg-card2 px-3 py-[7px] text-xs font-bold text-text">
                  추첨 되돌리고 참석자 바꾸기
                </span>
              </button>
            </div>
            {bulkRow}
            {addRow}
            <ul className="divide-y divide-line">
              {rows.map((r) => {
                const p = r.playerId ? players.find((x) => x.id === r.playerId) : undefined;
                return (
                  <li key={r.id} className="flex min-h-14 items-center gap-3 px-1 py-2.5">
                    <Avatar src={p?.photoUrl} alt={p?.photoUrl ? `${r.name} 사진` : ""} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[15px] font-semibold">
                        <span className="truncate">{r.name}</span>
                        {r.tempName !== null && <Chip>게스트</Chip>}
                      </span>
                      {p && <span className="block text-xs text-sub">{p.mainPos ?? "포지션 미정"}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            {bulkRow}
            {addRow}
            <div className="mb-1 flex min-h-11 items-center gap-2">
              <span className="text-[13px] text-sub">팀원 명단 · 다음 경기에도 그대로</span>
              <span className="flex-1" />
              {lastIds.length > 0 && (
                <TextAction disabled={anyBusy} onClick={pickLast}>
                  지난 참석자로
                </TextAction>
              )}
            </div>

            {visiblePlayers.length === 0 ? (
              <p className="mt-2 rounded-[18px] border border-line bg-card p-4 text-center text-[13px] text-sub">
                아직 등록된 팀원이 없어요. 투표 명단을 붙여넣거나 게스트를 추가하세요.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {visiblePlayers.map((p) => {
                  const on = byPlayer.has(p.id);
                  const pending = busy.has(p.id);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        aria-busy={pending}
                        onClick={() => toggle(p)}
                        className="flex min-h-14 w-full items-center gap-3 px-1 py-2.5 text-left"
                      >
                        <Avatar src={p.photoUrl} alt={p.photoUrl ? `${p.displayName} 사진` : ""} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold">{p.displayName}</span>
                          <span className="block text-xs text-sub">
                            {p.mainPos ?? "포지션 미정"}
                            {p.lastAttended ? " · 지난 경기 참석" : ""}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-[1.5px] text-sm font-black ${
                            on ? "border-lime bg-lime text-bg" : "border-line"
                          } ${pending ? "opacity-60" : ""}`}
                        >
                          {on ? "✓" : ""}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* 팀원이 아닌 참석자(이번 경기에만 오는 게스트) */}
            {tempRows.length > 0 && (
              <section aria-labelledby={guestTitleId} className="mt-5">
                <h2 id={guestTitleId} className="mb-1 flex min-h-11 items-center text-[13px] font-bold text-sub">
                  게스트
                  <span className="ml-1.5 font-semibold">{tempRows.length}명</span>
                </h2>
                <ul className="divide-y divide-line">
                  {tempRows.map((r) => (
                    <li key={r.id} className="flex min-h-14 items-center gap-3 px-1 py-2">
                      <Avatar />
                      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[15px] font-semibold">
                        <span className="truncate">{r.name}</span>
                        <Chip>게스트</Chip>
                      </span>
                      <TextAction label={`${r.name} 이름 수정`} onClick={() => setRenaming(r)}>
                        이름 수정
                      </TextAction>
                      <TextAction label={`${r.name} 빼기`} onClick={() => void removeRows([r])}>
                        빼기
                      </TextAction>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      {/* 카운터 줄부터는 불투명 배경: 스크롤된 목록 위에 글자가 겹치지 않게 */}
      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-[linear-gradient(to_bottom,transparent,var(--color-bg)_22px)] px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-6">
        <Summary count={count} teamCount={teamCount} format={format} />
        {canDraw ? (
          <Link
            href={`/t/${teamId}/g/${gameId}/draw`}
            className="flex h-[54px] w-full items-center justify-center rounded-2xl bg-lime text-base font-extrabold text-bg transition-transform active:scale-[0.98]"
          >
            팀 추첨하기
          </Link>
        ) : (
          <Button variant="secondary" disabled>
            팀 추첨하기
          </Button>
        )}
      </div>

      <RedrawConfirmSheet
        open={undoOpen}
        quarterCount={quarterCount}
        title="추첨을 되돌릴까요?"
        confirmLabel="추첨 되돌리기"
        busy={undoing}
        onCancel={() => setUndoOpen(false)}
        onConfirm={undoDraw}
      />

      <Sheet open={pasteOpen} onClose={() => setPasteOpen(false)} title="투표 명단 붙여넣기">
        <p className="break-keep text-[13px] text-sub">카톡·밴드 투표 명단을 그대로 붙여넣으세요</p>
        <PasteResolver
          roster={roster}
          takenNames={takenNames}
          matchRoster
          variant="attend"
          submitPlacement="inline"
          submitLabel={(n) => `${n}명 참석 처리`}
          onSubmit={onPaste}
        />
      </Sheet>

      {guestOpen && (
        <GuestSheet taken={takenNames} onClose={() => setGuestOpen(false)} onAdd={addGuest} />
      )}

      {renaming && (
        <RenameSheet
          key={renaming.id}
          row={renaming}
          taken={new Set([...allPlayerNames, ...rows.filter((r) => r.id !== renaming.id).map((r) => r.name)])}
          onClose={() => setRenaming(null)}
          onSaved={(name) => {
            setRows((cur) => cur.map((r) => (r.id === renaming.id ? { ...r, name, tempName: name } : r)));
            setRenaming(null);
            toast("이름을 바꿨어요");
          }}
          onDrawn={() => {
            setRenaming(null);
            failed("already_drawn");
          }}
        />
      )}
    </>
  );
}

// "18명 · 3팀이면 팀당 6명 · 벤치 1명" / "6명 · 2팀이면 팀당 3명 · ⚠ 5대5에 2명 부족"
function Summary({ count, teamCount, format }: { count: number; teamCount: number; format: number }) {
  const per = Math.floor(count / teamCount);
  const extra = count % teamCount;
  return (
    <p data-testid="attend-summary" aria-live="polite" className="mb-2 text-center text-[13px] text-sub">
      <b className="text-text">{count}명</b>
      {count > 0 && ` · ${teamCount}팀이면 팀당 ${per}${extra ? `~${per + 1}` : ""}명`}
      {count > 0 && per > format && ` · 벤치 ${per - format}명`}
      {count > 0 && per < format && (
        <>
          {" · "}
          <span className="font-bold text-warn">
            <span aria-hidden="true">⚠</span> {format}대{format}에 {format - per}명 부족
          </span>
        </>
      )}
    </p>
  );
}

// 행 오른쪽의 작은 글자 버튼. 터치 대상 44px
function TextAction({
  label,
  onClick,
  disabled,
  children,
}: {
  label?: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-11 shrink-0 items-center px-1 disabled:opacity-40"
    >
      <span className="rounded-full border border-line bg-card2 px-2.5 py-[5px] text-[11px] font-bold text-sub">{children}</span>
    </button>
  );
}

// 참석자 추가 버튼(아이콘 + 글자). 터치 대상 44px 이상
function AddButton({
  icon,
  disabled,
  onClick,
  children,
}: {
  icon: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-12 items-center justify-center gap-1.5 rounded-[14px] border border-line bg-card px-2 text-[13px] font-extrabold text-text transition-transform active:scale-[0.98] disabled:opacity-40"
    >
      <span aria-hidden="true" className="text-base leading-none">
        {icon}
      </span>
      <span className="break-keep">{children}</span>
    </button>
  );
}

// 게스트 한 명 추가. 이름 규칙(길이·팀원/다른 참석자와 중복)은 이름 수정과 같다.
// 나중에 "누구랑 같이 왔나요?" 칸이 이름 칸 아래에 들어온다
function GuestSheet({
  taken,
  onClose,
  onAdd,
}: {
  taken: Set<string>;
  onClose: () => void;
  // 실패하면 시트에 보여줄 문구, 성공하면 null(시트는 부모가 닫는다)
  onAdd: (name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputId = useId();
  const clean = normalizeName(name);
  const dup = taken.has(clean);
  const invalid = clean.length === 0 || clean.length > NAME_MAX;
  const error = dup ? DUP_MSG : serverError;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dup || invalid || saving) return;
    setSaving(true);
    setServerError(null);
    const message = await onAdd(clean);
    setSaving(false);
    if (message) setServerError(message);
  };

  return (
    <Sheet open onClose={onClose} title="게스트 추가">
      <form onSubmit={submit}>
        <p className="mb-3 text-[13px] text-sub">이번 경기에만 오는 게스트예요</p>
        <label htmlFor={inputId} className="mb-1.5 block text-xs font-bold text-sub">
          이름
        </label>
        <input
          id={inputId}
          value={name}
          maxLength={NAME_MAX}
          autoComplete="off"
          enterKeyHint="done"
          aria-invalid={dup}
          onChange={(e) => {
            setName(e.target.value.normalize("NFC"));
            setServerError(null);
          }}
          className="h-12 w-full rounded-xl border border-line bg-bg2 px-3 text-base text-text outline-none focus:border-lime/60"
        />
        {error && (
          <p role="alert" className="mt-1.5 text-xs font-bold text-danger">
            <span aria-hidden="true">⚠ </span>
            {error}
          </p>
        )}
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" className="w-2/5! shrink-0" onClick={onClose}>
            취소
          </Button>
          <Button type="submit" variant="primary" disabled={dup || invalid || saving}>
            추가
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function RenameSheet({
  row,
  taken,
  onClose,
  onSaved,
  onDrawn,
}: {
  row: AttendeeRow;
  taken: Set<string>;
  onClose: () => void;
  onSaved: (name: string) => void;
  onDrawn: () => void;
}) {
  const [name, setName] = useState(row.name);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // 숨겨진(Activity) 화면도 DOM에 남아서 고정 id를 쓰면 겹친다
  const inputId = useId();
  const clean = normalizeName(name);
  const dup = clean !== row.name && taken.has(clean);
  const invalid = clean.length === 0 || clean.length > NAME_MAX;
  const error = dup ? DUP_MSG : serverError;

  const save = async () => {
    setSaving(true);
    setServerError(null);
    const res = await renameTemp(row.id, clean);
    setSaving(false);
    if (res.ok) return onSaved(res.data.name);
    if (res.reason === "already_drawn") return onDrawn();
    setServerError(reasonMessage(res.reason));
  };

  return (
    <Sheet open onClose={onClose} title="이름 수정">
      <p className="mb-3 text-[13px] text-sub">이번 경기에만 오는 게스트 이름이에요.</p>
      <label htmlFor={inputId} className="mb-1.5 block text-xs font-bold text-sub">
        이름
      </label>
      <input
        id={inputId}
        value={name}
        maxLength={NAME_MAX}
        aria-invalid={dup || invalid}
        onChange={(e) => {
          setName(e.target.value.normalize("NFC"));
          setServerError(null);
        }}
        className="h-12 w-full rounded-xl border border-line bg-bg2 px-3 text-base text-text outline-none focus:border-lime/60"
      />
      {error && (
        <p role="alert" className="mt-1.5 text-xs font-bold text-danger">
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <Button variant="secondary" className="w-2/5! shrink-0" onClick={onClose}>
          취소
        </Button>
        <Button variant="primary" disabled={dup || invalid || clean === row.name || saving} onClick={save}>
          저장
        </Button>
      </div>
    </Sheet>
  );
}
