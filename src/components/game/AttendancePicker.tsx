"use client";

import { reasonCopy } from "@/lib/reason-copy";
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
import { BundleBadge } from "@/components/game/BundleBadge";
import { BundleSheet, type BundlePerson } from "@/components/game/BundleSheet";
import {
  addAttendees,
  bundleAttendees,
  clearDraw,
  removeAttendee,
  removeAttendees,
  renameTemp,
  unbundleAttendees,
  type AttendeeRow,
  type BundleUnbalanced,
} from "@/features/games/actions";
import type { PasteItem, RosterEntry } from "@/lib/names";
import { NAME_MAX, normalizeName } from "@/lib/validate";
import { useServerRev } from "@/lib/game/useServerRev";
import { bundleFailCopy, checkBundles, dropLonelyBundles, previewBundle } from "@/lib/game/bundles";
import type { TeamCount } from "@/lib/game/formats";
import { withObject } from "@/lib/game/periods";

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
  // 추첨 뒤 제외한 참석자(읽기 전용 목록에 "제외됨"으로만 보인다. 인원에 세지 않는다)
  excluded?: AttendeeRow[];
  // 추첨이 끝났으면 읽기 전용
  drawn: boolean;
  // 추첨 되돌리기 확인 문구에 쓰는 쿼터 수
  quarterCount?: number;
  // 이 경기의 유효 골 수(추첨을 되돌리면 지워진다는 경고에 쓴다)
  goalCount?: number;
  // 게스트 이름 중복 검사용 팀원 이름(보관 포함). 생략하면 players 이름
  playerNames?: string[];
  // 서버 리비전(games.draft_rev). 바뀌면 참석자 목록을 서버 값으로 다시 맞춘다
  serverRev: number;
  // 다음 경기 만들기(§9.9): 지난 경기 참석자 player id. 저장하지 않고 체크해 보여주고 [N명 참석 확정]으로 한 번에 저장한다
  suggested?: string[];
};

const DUP_MSG = reasonCopy("duplicate_name");
const DRAWN_MSG = reasonCopy("already_drawn");
const UNBALANCED_MSG = reasonCopy("bundles_unbalanced");

// 묶음 안내(5.2) 한 줄: "이렇게 묶으면 2팀을 … · 한 팀은 최대 3명이에요"
const unbalancedText = (f: BundleUnbalanced) => {
  const c = bundleFailCopy(f.teamCount, { reason: f.why, maxTeam: f.maxTeam });
  return `${c.title} · ${c.reason}`;
};

// 묶은 뒤 그 묶음의 인원
const bundleSize = (rows: AttendeeRow[], no: number) => rows.filter((r) => r.bundle === no).length;

function reasonMessage(reason: string): string {
  return reasonCopy(reason, { max: NAME_MAX, fallback: "저장하지 못했어요. 잠시 후 다시 시도해주세요." });
}

// 참석자 빼기가 실패했을 때 묶음 번호를 되돌리려고 빼기 전 값을 기억한다
const snapshotBundles = (rows: AttendeeRow[]) => new Map(rows.map((r) => [r.id, r.bundle ?? null]));
const restoreBundles = (rows: AttendeeRow[], before: Map<string, number | null>) =>
  dropLonelyBundles(rows.map((r) => (before.has(r.id) ? { ...r, bundle: before.get(r.id) ?? null } : r)));

// 낙관적 추가 중인 행의 임시 id
const pendingId = (playerId: string) => `pending:${playerId}`;

export function AttendancePicker({
  teamId,
  gameId,
  format,
  teamCount,
  players,
  attendees,
  excluded = [],
  drawn,
  quarterCount = 0,
  goalCount = 0,
  playerNames,
  serverRev,
  suggested,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  // 숨겨진(Activity) 화면도 DOM에 남으므로 고정 id 대신 useId
  const guestTitleId = useId();
  // 투표 명단 붙여넣기 · 게스트 추가 시트. 시트는 닫히면 내용을 지우므로 다시 열면 빈 칸이다
  const [pasteOpen, setPasteOpen] = useState(false);
  const [guestOpen, setGuestOpen] = useState(false);
  const [rows, setRows] = useState<AttendeeRow[]>(attendees);
  // 미리 고른 팀원(저장 전). 이미 참석자가 있는 경기면 미리 고르지 않는다
  const [pre, setPre] = useState<string[]>(() => (attendees.length === 0 && !drawn ? (suggested ?? []) : []));
  // 서버 리비전이 바뀌면(router.refresh로 다른 사람의 변경을 받거나 다른 화면에서 돌아옴) 서버 목록으로 다시 맞추고 미리 고름은 버린다
  useServerRev(serverRev, () => {
    setRows(attendees);
    setPre([]);
  });
  // 저장 중인 선수 id(같은 행을 연달아 누르지 못하게)
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<AttendeeRow | null>(null);
  // 추첨 되돌리기 확인 시트
  const [undoOpen, setUndoOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  // 같은 팀으로 묶기 시트 · 묶기/풀기 저장 중
  const [bundleOpen, setBundleOpen] = useState(false);
  const [bundleBusy, setBundleBusy] = useState(false);

  // 다른 화면으로 가서 이 화면이 숨겨지면(Activity) 열려 있던 시트를 닫는다. 돌아왔을 때 시트가 떠 있지 않게
  useLayoutEffect(
    () => () => {
      setPasteOpen(false);
      setGuestOpen(false);
      setRenaming(null);
      setUndoOpen(false);
      setBundleOpen(false);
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
  const tc = teamCount as TeamCount;
  // 묶음 때문에 고르게 나눌 수 없으면 추첨을 막는다(추첨 뒤에는 판정하지 않는다)
  const unbalanced = !drawn && !checkBundles(rows.map((r) => ({ id: r.id, bundle: r.bundle ?? null })), tc).ok;
  const canDraw = count >= teamCount * 2 && !unbalanced;
  // 묶음 번호 → 이름(가나다순). 요약 줄에 쓴다
  const bundleGroups = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const r of rows) if (r.bundle != null) m.set(r.bundle, [...(m.get(r.bundle) ?? []), r.name]);
    return [...m.entries()].sort(([a], [b]) => a - b).map(([no, names]) => ({ no, names: names.sort((a, b) => a.localeCompare(b, "ko")) }));
  }, [rows]);
  // 묶기 시트에 보일 참석자(저장 중인 임시 행 제외)
  const bundlePeople: BundlePerson[] = rows
    .filter((r) => !r.id.startsWith("pending:"))
    .map((r) => ({ id: r.id, name: r.name, bundle: r.bundle ?? null, guest: r.tempName !== null }));

  const allPlayerNames = useMemo(() => playerNames ?? players.map((p) => p.displayName), [playerNames, players]);
  const takenNames = useMemo(() => new Set([...allPlayerNames, ...rows.map((r) => r.name)]), [allPlayerNames, rows]);
  // 화면에 보일 미리 고름: 보관 안 된 팀원 중 아직 참석자가 아닌 사람(저장 중·저장된 사람은 실제 행으로 보인다)
  const preSet = useMemo(
    () => new Set(pre.filter((id) => !byPlayer.has(id) && players.some((p) => p.id === id && !p.archived))),
    [pre, byPlayer, players],
  );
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

  // 팀원 여러 명을 한 번에 추가(낙관적). 실패하면 넣었던 임시 행을 빼고 false
  const addPlayers = async (list: AttendPlayer[]): Promise<boolean> => {
    if (list.length === 0) return true;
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
    return res.ok;
  };

  // 참석자 빼기(낙관적). 실패하면 되돌린다. 이미 없는 행(not_found)은 성공으로 본다
  const removeRows = async (targets: AttendeeRow[]) => {
    if (targets.length === 0) return;
    const keys = targets.map((r) => r.playerId ?? r.id);
    const bundleOf = snapshotBundles(rows);
    // 서버처럼 한 명만 남은 묶음은 화면에서도 바로 푼다
    setRows((cur) => dropLonelyBundles(cur.filter((r) => !targets.some((t) => t.id === r.id))));
    setBusyFor(keys, true);
    const results = await Promise.all(targets.map((t) => removeAttendee(t.id)));
    setBusyFor(keys, false);
    const back = targets.filter((_, i) => {
      const r = results[i];
      return !r.ok && r.reason !== "not_found";
    });
    if (back.length > 0) {
      setRows((cur) => restoreBundles([...cur, ...back], bundleOf));
      const first = results.find((r) => !r.ok);
      failed(first && !first.ok ? first.reason : "unknown");
    }
  };

  // [전체 해제]: 팀원 참석자를 한 번의 호출로 뺀다(게스트는 남긴다). 실패하면 되돌린다
  const removeAllMembers = async () => {
    const targets = rows.filter((r) => r.playerId !== null && !r.id.startsWith("pending:"));
    if (targets.length === 0) return;
    const keys = targets.map((r) => r.playerId ?? r.id);
    const bundleOf = snapshotBundles(rows);
    setRows((cur) => dropLonelyBundles(cur.filter((r) => !targets.some((t) => t.id === r.id))));
    setBusyFor(keys, true);
    const res = await removeAttendees(gameId, targets.map((t) => t.id));
    setBusyFor(keys, false);
    if (!res.ok) {
      setRows((cur) => restoreBundles([...cur, ...targets.filter((t) => !cur.some((r) => r.id === t.id))], bundleOf));
      failed(res.reason);
    }
  };

  const toggle = (p: AttendPlayer) => {
    if (busy.has(p.id)) return;
    // 미리 고른 팀원은 미리 고름에서만 뺀다(저장하지 않는다)
    if (preSet.has(p.id)) return setPre((cur) => cur.filter((id) => id !== p.id));
    const row = byPlayer.get(p.id);
    // 미리 고르는 중에는 안 고른 팀원도 미리 고름에 더해 [N명 참석 확정]으로 함께 저장한다(확인 중인 체크가 섞이지 않게)
    if (!row && preSet.size > 0) return setPre((cur) => [...cur, p.id]);
    if (row) void removeRows([row]);
    else void addPlayers([p]);
  };

  // [N명 참석 확정]: 미리 고른 팀원을 한 번에 저장한다. 성공하면 저장한 사람만 미리 고름에서 뺀다
  const confirmPre = async () => {
    const ids = [...preSet];
    const ok = await addPlayers(players.filter((p) => preSet.has(p.id)));
    if (ok) setPre((cur) => cur.filter((id) => !ids.includes(id)));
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

  // 게스트 한 명 추가(같은 addAttendees의 temps). 오류 문구는 시트가 보여준다.
  // "같이 온 사람"을 골랐으면 이어서 둘을 묶는다. 묶으면 고르게 나눌 수 없으면 게스트만 남기고 안내한다
  const addGuest = async (name: string, companionId: string | null): Promise<string | null> => {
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
    const guestMsg = `${added[0]?.name ?? name}님을 게스트로 추가했어요`;
    const guestId = added[0]?.id;
    if (!companionId || !guestId) {
      toast(guestMsg);
      return null;
    }
    const ids = [guestId, companionId];
    const b = await bundleAttendees(gameId, ids);
    if (b.ok) {
      const no = b.data.bundleNo;
      // 기다리는 동안 다른 변경(참석자 추가 등)이 끝났을 수 있으므로 상태는 최신 값에 묶음만 덧입힌다.
      // 인원(알림 문구)은 묶음 구성만 보면 되므로 이 화면이 아는 값으로 센다
      setRows((cur) => previewBundle(cur, ids, no));
      toast(`${guestMsg} · ${bundleSize(previewBundle([...rows, ...added], ids, no), no)}명을 같은 팀으로 묶었어요`);
    } else if (b.reason === "bundles_unbalanced") {
      toast(`${guestMsg} · ${unbalancedText(b as BundleUnbalanced)}`);
    } else {
      toast(`${guestMsg} · 묶지는 못했어요. 다시 묶어주세요`);
      if (b.reason === "already_drawn" || b.reason === "invalid_attendee") router.refresh();
    }
    return null;
  };

  // 묶기 시트 제출. 실패 문구는 시트가 보여준다
  const submitBundle = async (ids: string[]): Promise<string | null> => {
    setBundleBusy(true);
    const res = await bundleAttendees(gameId, ids);
    setBundleBusy(false);
    if (!res.ok) {
      if (res.reason === "already_drawn") {
        setBundleOpen(false);
        failed(res.reason);
        return null;
      }
      // 화면이 오래돼 서버와 판정이 달랐거나 참석자가 바뀌었으면 새 상태를 받아온다
      if (res.reason === "bundles_unbalanced" || res.reason === "invalid_attendee") router.refresh();
      return res.reason === "bundles_unbalanced" ? unbalancedText(res as BundleUnbalanced) : reasonMessage(res.reason);
    }
    const no = res.data.bundleNo;
    // 기다리는 동안 끝난 다른 변경(참석자 추가 등)을 덮어쓰지 않게 최신 상태에 묶음만 덧입힌다.
    // 인원(알림 문구)은 묶음 구성만 보면 되므로 이 화면이 아는 값으로 센다
    setRows((cur) => previewBundle(cur, ids, no));
    setBundleOpen(false);
    toast(`${bundleSize(previewBundle(rows, ids, no), no)}명을 같은 팀으로 묶었어요`);
    return null;
  };

  // 묶음 하나를 통째로 푼다(낙관적). 실패하면 되돌린다
  const unbundle = async (no: number) => {
    const ids = rows.filter((r) => r.bundle === no).map((r) => r.id);
    setRows((cur) => cur.map((r) => (r.bundle === no ? { ...r, bundle: null } : r)));
    setBundleBusy(true);
    const res = await unbundleAttendees(gameId, no);
    setBundleBusy(false);
    if (!res.ok && res.reason !== "not_found") {
      setRows((cur) => cur.map((r) => (ids.includes(r.id) ? { ...r, bundle: no } : r)));
      return failed(res.reason);
    }
    toast(`${withObject(`묶음 ${no}`)} 풀었어요`);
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

  // [🔗 같은 팀으로 묶기] + 묶음 요약 줄("묶음 1 · 김민수, 홍길동" [풀기]). 추첨 뒤에는 비활성
  const bundleSection = (
    <section aria-label="같은 팀 묶음" className="mt-5">
      <button
        type="button"
        onClick={() => setBundleOpen(true)}
        disabled={drawn || bundleBusy || bundlePeople.length < 2}
        className="flex min-h-12 w-full items-center justify-center rounded-[14px] border border-line bg-card px-2 text-[13px] font-extrabold text-text transition-transform active:scale-[0.98] disabled:opacity-40"
      >
        🔗 같은 팀으로 묶기
      </button>
      {bundleGroups.length > 0 && (
        <ul className="mt-1.5 divide-y divide-line">
          {bundleGroups.map((g) => (
            <li key={g.no} className="flex min-h-12 items-center gap-2 px-1">
              <span aria-hidden="true" className="shrink-0 text-[13px]">
                🔗
              </span>
              <span className="min-w-0 flex-1 break-keep text-[13px] font-semibold">
                묶음 {g.no} · {g.names.join(", ")}
              </span>
              <TextAction label={`묶음 ${g.no} 풀기`} disabled={drawn || bundleBusy} onClick={() => void unbundle(g.no)}>
                풀기
              </TextAction>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <>
      <div className={`flex-1 px-[18px] ${unbalanced ? "pb-52" : "pb-44"}`}>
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
                        {r.bundle != null && <BundleBadge no={r.bundle} />}
                      </span>
                      {p && <span className="block text-xs text-sub">{p.mainPos ?? "포지션 미정"}</span>}
                    </span>
                  </li>
                );
              })}
              {/* 추첨 뒤 제외한 사람: 흐리게 + "제외됨" 글자(색만으로 구분하지 않는다) */}
              {excluded.map((r) => {
                const p = r.playerId ? players.find((x) => x.id === r.playerId) : undefined;
                return (
                  <li key={r.id} className="flex min-h-14 items-center gap-3 px-1 py-2.5">
                    <span className="opacity-50">
                      <Avatar src={p?.photoUrl} alt={p?.photoUrl ? `${r.name} 사진` : ""} />
                    </span>
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[15px] font-semibold">
                      <span className="truncate text-sub line-through decoration-1">{r.name}</span>
                      {r.tempName !== null && <Chip>게스트</Chip>}
                    </span>
                    <Chip>
                      <span aria-hidden="true">⊘</span>
                      제외됨
                    </Chip>
                  </li>
                );
              })}
            </ul>
            {bundleSection}
          </>
        ) : (
          <>
            {preSet.size > 0 && (
              <div className="mb-2 mt-1 rounded-2xl border border-lime/30 bg-gradient-to-br from-lime/[0.12] to-lime/[0.03] p-3.5">
                <p className="flex gap-2 text-[13px] font-bold">
                  <span aria-hidden="true">ⓘ</span>
                  <span className="break-keep">지난 경기 참석자를 미리 골라 뒀어요 · 확인해 주세요</span>
                </p>
                <button
                  type="button"
                  disabled={anyBusy}
                  onClick={() => void confirmPre()}
                  className="mt-2.5 flex h-11 w-full items-center justify-center rounded-xl bg-lime text-[15px] font-extrabold text-bg transition-transform active:scale-[0.98] disabled:opacity-40"
                >
                  {preSet.size}명 참석 확정
                </button>
              </div>
            )}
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
                  const suggestedRow = preSet.has(p.id);
                  const on = byPlayer.has(p.id) || suggestedRow;
                  const pending = busy.has(p.id);
                  const bundle = byPlayer.get(p.id)?.bundle;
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
                          <span className="flex items-center gap-1.5 text-[15px] font-semibold">
                            <span className="truncate">{p.displayName}</span>
                            {bundle != null && <BundleBadge no={bundle} />}
                            {suggestedRow && <Chip tone="lime">미리 고름</Chip>}
                          </span>
                          <span className="block text-xs text-sub">
                            {p.mainPos ?? "포지션 미정"}
                            {p.lastAttended ? " · 지난 경기 참석" : ""}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-[1.5px] text-sm font-black ${
                            suggestedRow ? "border-dashed border-lime text-lime" : on ? "border-lime bg-lime text-bg" : "border-line"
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
                      {/* 이름이 길어도 칩이 이름을 밀어내지 않게 이름 줄과 칩 줄을 나눈다 */}
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="truncate text-[15px] font-semibold">{r.name}</span>
                        <span className="flex items-center gap-1.5">
                          <Chip>게스트</Chip>
                          {r.bundle != null && <BundleBadge no={r.bundle} />}
                        </span>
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
            {bundleSection}
          </>
        )}
      </div>

      {/* 카운터 줄부터는 불투명 배경: 스크롤된 목록 위에 글자가 겹치지 않게 */}
      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-[linear-gradient(to_bottom,transparent,var(--color-bg)_22px)] px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-6">
        {unbalanced && (
          <p className="mb-1.5 flex justify-center gap-1.5 break-keep text-center text-[13px] font-bold text-warn">
            <span aria-hidden="true">⚠</span>
            <span>{UNBALANCED_MSG}</span>
          </p>
        )}
        <Summary count={count} teamCount={teamCount} format={format} />
        {drawn || canDraw ? (
          <Link
            href={`/t/${teamId}/g/${gameId}/draw`}
            className="flex h-[54px] w-full items-center justify-center rounded-2xl bg-lime text-base font-extrabold text-bg transition-transform active:scale-[0.98]"
          >
            {/* 이미 추첨했으면 새로 뽑는 게 아니라 확정된 팀을 보러 간다 */}
            {drawn ? "추첨 결과 보기 →" : "팀 추첨하기"}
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
        goalCount={goalCount}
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
          submitPlacement="sticky"
          submitLabel={(n) => `${n}명 참석 처리`}
          onSubmit={onPaste}
        />
      </Sheet>

      {guestOpen && (
        <GuestSheet
          taken={takenNames}
          companions={bundlePeople}
          onClose={() => setGuestOpen(false)}
          onAdd={addGuest}
        />
      )}

      {bundleOpen && (
        <BundleSheet people={bundlePeople} teamCount={tc} onClose={() => setBundleOpen(false)} onSubmit={submitBundle} />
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
// "같이 온 사람 (선택)"을 고르면 추가하면서 그 사람과 같은 팀으로 묶는다
function GuestSheet({
  taken,
  companions,
  onClose,
  onAdd,
}: {
  taken: Set<string>;
  // "같이 온 사람"으로 고를 수 있는 현재 참석자
  companions: { id: string; name: string }[];
  onClose: () => void;
  // 실패하면 시트에 보여줄 문구, 성공하면 null(시트는 부모가 닫는다)
  onAdd: (name: string, companionId: string | null) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [companion, setCompanion] = useState("");
  const companionId = useId();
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
    const message = await onAdd(clean, companion || null);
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
        {companions.length > 0 && (
          <>
            <label htmlFor={companionId} className="mb-1.5 mt-4 block text-xs font-bold text-sub">
              같이 온 사람 (선택)
            </label>
            <select
              id={companionId}
              value={companion}
              onChange={(e) => setCompanion(e.target.value)}
              className="h-12 w-full rounded-xl border border-line bg-bg2 px-3 text-base text-text outline-none focus:border-lime/60"
            >
              <option value="">없음</option>
              {companions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <p className="mt-1.5 break-keep text-xs text-sub">고르면 추첨할 때 같은 팀이 돼요</p>
          </>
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
