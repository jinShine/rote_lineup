import { isDrawn } from "@/lib/game/drawn";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { SettingsLink } from "@/components/game/SettingsLink";
import { AttendancePicker, type AttendPlayer, type AttendeeRow } from "@/components/game/AttendancePicker";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import { formatGameDateShort } from "@/lib/game/datetime";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string; gameId: string }>;
// prev: 다음 경기 만들기(§9.9)로 왔으면 지난 경기 id
type SearchParams = Promise<{ from?: string; prev?: string }>;

export default function AttendPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Attend params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Attend({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await connection();
  const { teamId, gameId } = await params;
  // 경기를 막 만들고 왔으면 [뒤로]는 그 경기 설정으로 간다(브라우저 뒤로는 만들기 화면이라 중복 생성될 수 있다)
  const { from, prev: prevParam } = await searchParams;
  const fromNew = from === "new";
  const me = await getMembership(teamId);
  if (!me) redirect("/");
  if (!UUID_RE.test(gameId)) redirect(`/t/${teamId}`);

  const supabase = await createServerSupabase();
  const { data: game } = await supabase
    .from("games")
    .select("id, starts_at, format, team_count, draft_rev")
    .eq("id", gameId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (!game) redirect(`/t/${teamId}`);

  const [{ data: playerRows }, { data: attendeeRows }, { data: prev }, { count: quarterCount }, { count: goalCount }] = await Promise.all([
    // 보관된 선수도 읽는다: 이름 중복 검사와 이미 참석 중인 보관 선수 표시에 쓴다
    supabase
      .from("players")
      .select("id, display_name, main_pos, photo_path, archived_at")
      .eq("team_id", teamId)
      .order("display_name"),
    supabase
      .from("attendees")
      .select("id, player_id, temp_name, name_snapshot, side_id, bundle_no, excluded_at")
      .eq("game_id", gameId)
      .order("created_at"),
    // 직전 경기: 이 경기보다 먼저 시작한 같은 모임의 가장 최근 경기
    supabase
      .from("games")
      .select("id")
      .eq("team_id", teamId)
      .neq("id", gameId)
      .lt("starts_at", game.starts_at)
      .order("starts_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // 추첨 되돌리기 확인 문구("모든 쿼터(N개)")에 쓴다
    supabase.from("matches").select("id", { count: "exact", head: true }).eq("game_id", gameId),
    // 추첨을 되돌리면 지워지는 유효 골 수(확인 시트 경고)
    supabase.from("goals").select("id", { count: "exact", head: true }).eq("game_id", gameId).is("voided_at", null),
  ]);

  // "지난 경기 참석"은 이름이 아니라 player_id로 판단한다(스펙 §9.12)
  const lastIds = new Set<string>();
  if (prev) {
    const { data } = await supabase.from("attendees").select("player_id").eq("game_id", prev.id).not("player_id", "is", null);
    for (const a of data ?? []) if (a.player_id) lastIds.add(a.player_id);
  }

  const toRow = (a: NonNullable<typeof attendeeRows>[number]): AttendeeRow => ({
    id: a.id,
    playerId: a.player_id,
    tempName: a.temp_name,
    name: a.name_snapshot,
    bundle: a.bundle_no ?? null,
  });
  // 추첨 뒤 제외한 참석자는 따로 보여준다("제외됨")
  const attendees = (attendeeRows ?? []).filter((a) => a.excluded_at === null).map(toRow);
  const excluded = (attendeeRows ?? []).filter((a) => a.excluded_at !== null).map(toRow);
  const attending = new Set([...attendees, ...excluded].map((a) => a.playerId).filter(Boolean));
  const drawn = isDrawn(attendeeRows ?? []);

  // 다음 경기 만들기: 아직 아무도 고르지 않은 경기면 지난 경기 참석자(제외·게스트·보관된 팀원 빼고)를 미리 골라 둔다
  let suggested: string[] | undefined;
  if (typeof prevParam === "string" && UUID_RE.test(prevParam) && prevParam !== gameId && (attendeeRows ?? []).length === 0 && !drawn) {
    const { data: source } = await supabase.from("games").select("id").eq("id", prevParam).eq("team_id", teamId).maybeSingle();
    if (source) {
      const { data } = await supabase
        .from("attendees")
        .select("player_id")
        .eq("game_id", source.id)
        .is("excluded_at", null)
        .not("player_id", "is", null);
      const active = new Set((playerRows ?? []).filter((p) => p.archived_at === null).map((p) => p.id));
      suggested = [...new Set((data ?? []).map((a) => a.player_id).filter((id): id is string => !!id && active.has(id)))];
    }
  }

  // 화면에 보일 선수만 사진 서명 URL을 만든다(private 버킷)
  const visible = (playerRows ?? []).filter((p) => p.archived_at === null || attending.has(p.id));
  const paths = visible.map((p) => p.photo_path).filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length > 0) {
    const { data } = await supabase.storage.from("player-photos").createSignedUrls(paths, 3600);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }

  const players: AttendPlayer[] = visible.map((p) => ({
    id: p.id,
    displayName: p.display_name.normalize("NFC"),
    mainPos: p.main_pos,
    photoUrl: p.photo_path ? (signed.get(p.photo_path) ?? null) : null,
    archived: p.archived_at !== null,
    lastAttended: lastIds.has(p.id),
  }));
  const playerNames = (playerRows ?? []).map((p) => p.display_name.normalize("NFC"));

  const settingsHref = `/t/${teamId}/g/${gameId}/settings${fromNew ? "?from=new" : ""}`;

  return (
    <>
      <Header
        title="참석자"
        backHref={fromNew ? settingsHref : `/t/${teamId}`}
        right={
          <>
            {formatGameDateShort(game.starts_at)}
            <SettingsLink href={settingsHref} />
          </>
        }
      />
      <AttendancePicker
        teamId={teamId}
        gameId={gameId}
        format={game.format}
        teamCount={game.team_count}
        players={players}
        attendees={attendees}
        excluded={drawn ? excluded : []}
        drawn={drawn}
        quarterCount={quarterCount ?? 0}
        goalCount={goalCount ?? 0}
        playerNames={playerNames}
        serverRev={game.draft_rev}
        suggested={suggested}
      />
    </>
  );
}
