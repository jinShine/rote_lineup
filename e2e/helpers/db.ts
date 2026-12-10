import { createClient } from "@supabase/supabase-js";
import { loadEnvConfig } from "@next/env";

// 테스트 전용: 서비스 롤 키로 RLS를 우회해 DB 상태를 검증한다. 앱 코드에서 쓰지 않는다
loadEnvConfig(process.cwd());

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

// 모임의 팀원 이름(보관 포함)을 이름순으로 돌려준다
export async function listPlayerNames(teamId: string): Promise<string[]> {
  const { data, error } = await admin().from("players").select("display_name").eq("team_id", teamId);
  if (error) throw error;
  return (data ?? []).map((p) => p.display_name).sort();
}

// 테스트 전용: seed 사용자를 모임 멤버로 넣는다. 표시 이름은 join_team처럼 user_metadata.name에서 가져온다
export async function addMember(teamId: string, email: string, role: "owner" | "member") {
  const db = admin();
  const { data, error } = await db.auth.admin.listUsers({ perPage: 200 });
  if (error) throw error;
  const user = data.users.find((u) => u.email === email);
  if (!user) throw new Error(`seed user not found: ${email}`);
  const { error: insertError } = await db
    .from("team_members")
    .upsert(
      { team_id: teamId, user_id: user.id, role, display_name: user.user_metadata?.name ?? null },
      { onConflict: "team_id,user_id" },
    );
  if (insertError) throw insertError;
}

// 테스트 전용: 팀원을 직접 만든다
export async function seedPlayers(teamId: string, names: string[]) {
  const { error } = await admin()
    .from("players")
    .insert(names.map((display_name) => ({ team_id: teamId, display_name })));
  if (error) throw error;
}

// 테스트 전용: 운영자 전용 정보와 보관 상태를 읽는다
export async function readPlayer(teamId: string, name: string) {
  const db = admin();
  const { data: p, error } = await db
    .from("players")
    .select("id, archived_at, photo_path, main_pos")
    .eq("team_id", teamId)
    .eq("display_name", name)
    .single();
  if (error) throw error;
  const { data: priv } = await db.from("player_private").select("memo, phone").eq("player_id", p.id).maybeSingle();
  return { ...p, memo: priv?.memo ?? null, phone: priv?.phone ?? null };
}

// 테스트 전용: 모임 폴더의 사진 파일 이름들
export async function listPhotoFiles(teamId: string): Promise<string[]> {
  const { data, error } = await admin().storage.from("player-photos").list(teamId);
  if (error) throw error;
  return (data ?? []).map((f) => f.name);
}

// 테스트 전용: player_private 행이 있는지
export async function hasPrivateRow(playerId: string): Promise<boolean> {
  const { data, error } = await admin().from("player_private").select("player_id").eq("player_id", playerId).maybeSingle();
  if (error) throw error;
  return data !== null;
}

// 테스트 전용: 모임의 현재 초대 토큰
export async function readInviteToken(teamId: string): Promise<string> {
  const { data, error } = await admin().from("teams").select("invite_token").eq("id", teamId).single();
  if (error) throw error;
  return data.invite_token;
}

// 테스트 전용: 선수를 seed 사용자에 연결한다
export async function linkPlayer(teamId: string, email: string, playerName: string) {
  const db = admin();
  const { data: users, error } = await db.auth.admin.listUsers({ perPage: 200 });
  if (error) throw error;
  const user = users.users.find((u) => u.email === email);
  if (!user) throw new Error(`seed user not found: ${email}`);
  const { data: player, error: pe } = await db
    .from("players")
    .select("id")
    .eq("team_id", teamId)
    .eq("display_name", playerName)
    .single();
  if (pe) throw pe;
  const { error: ue } = await db
    .from("team_members")
    .update({ player_id: player.id })
    .eq("team_id", teamId)
    .eq("user_id", user.id);
  if (ue) throw ue;
}

// 테스트 전용: 경기와 sides 라벨, 쿼터 대진(order_index 순)을 읽는다
export async function readGame(gameId: string) {
  const db = admin();
  const { data: game, error } = await db
    .from("games")
    .select("team_id, venue, sport, period_mode, format, team_count, status, draft_rev")
    .eq("id", gameId)
    .single();
  if (error) throw error;
  const { data: sides, error: se } = await db.from("sides").select("id, label").eq("game_id", gameId);
  if (se) throw se;
  const label = new Map((sides ?? []).map((s) => [s.id, s.label as string]));
  const { data: matches, error: me } = await db
    .from("matches")
    .select("order_index, home_side_id, away_side_id")
    .eq("game_id", gameId)
    .order("order_index");
  if (me) throw me;
  return {
    ...game,
    sides: [...label.values()].sort(),
    pairs: (matches ?? []).map((m) => [label.get(m.home_side_id), label.get(m.away_side_id)]),
  };
}

// 테스트 전용: 팀원 이름으로 경기 참석자를 넣는다(add_attendees를 거치지 않는다)
export async function seedAttendees(gameId: string, teamId: string, names: string[]) {
  const db = admin();
  const { data: players, error } = await db
    .from("players")
    .select("id, display_name")
    .eq("team_id", teamId)
    .in("display_name", names);
  if (error) throw error;
  const { error: ie } = await db
    .from("attendees")
    .insert((players ?? []).map((p) => ({ game_id: gameId, team_id: teamId, player_id: p.id, name_snapshot: p.display_name })));
  if (ie) throw ie;
}

// 테스트 전용: 추첨이 끝난 것처럼 참석자 한 명을 A팀에 넣는다
export async function markDrawn(gameId: string) {
  const db = admin();
  const { data: side, error } = await db.from("sides").select("id").eq("game_id", gameId).eq("label", "A").single();
  if (error) throw error;
  const { data: one, error: ae } = await db.from("attendees").select("id").eq("game_id", gameId).limit(1).single();
  if (ae) throw ae;
  const { error: ue } = await db.from("attendees").update({ side_id: side.id }).eq("id", one.id);
  if (ue) throw ue;
}

// 테스트 전용: 경기 참석자 이름(이름순)
export async function listAttendeeNames(gameId: string): Promise<string[]> {
  const { data, error } = await admin().from("attendees").select("name_snapshot").eq("game_id", gameId);
  if (error) throw error;
  return (data ?? []).map((a) => a.name_snapshot).sort();
}

// 테스트 전용: 추첨 상태. 참석자 이름 → 팀 라벨(없으면 null), 쿼터 수, placements 행 수
export async function readDraw(gameId: string) {
  const db = admin();
  const [{ data: sides, error: se }, { data: attendees, error: ae }, { data: matches, error: me }] = await Promise.all([
    db.from("sides").select("id, label").eq("game_id", gameId),
    db.from("attendees").select("name_snapshot, side_id, side_order").eq("game_id", gameId),
    db.from("matches").select("id").eq("game_id", gameId),
  ]);
  if (se || ae || me) throw se ?? ae ?? me;
  const label = new Map((sides ?? []).map((s) => [s.id, s.label as string]));
  const matchIds = (matches ?? []).map((m) => m.id);
  const { count, error: pe } = await db
    .from("placements")
    .select("id", { count: "exact", head: true })
    .in("match_id", matchIds);
  if (pe) throw pe;
  const teamOf: Record<string, string | null> = {};
  for (const a of attendees ?? []) teamOf[a.name_snapshot] = a.side_id ? (label.get(a.side_id) ?? null) : null;
  return { teamOf, matchCount: matchIds.length, placementCount: count ?? 0 };
}

export type PlacementRow = { order: number; name: string; label: string; role: string; pos: string | null; x: number | null; d: number | null };

// 테스트 전용: 경기의 모든 배치(쿼터 순서·이름 포함)
export async function readPlacements(gameId: string): Promise<PlacementRow[]> {
  const db = admin();
  const [{ data: matches, error: me }, { data: attendees, error: ae }, { data: sides, error: se }] = await Promise.all([
    db.from("matches").select("id, order_index").eq("game_id", gameId),
    db.from("attendees").select("id, name_snapshot").eq("game_id", gameId),
    db.from("sides").select("id, label").eq("game_id", gameId),
  ]);
  if (me || ae || se) throw me ?? ae ?? se;
  const orderOf = new Map((matches ?? []).map((m) => [m.id, m.order_index as number]));
  const nameOf = new Map((attendees ?? []).map((a) => [a.id, a.name_snapshot as string]));
  const labelOf = new Map((sides ?? []).map((s) => [s.id, s.label as string]));
  const { data, error } = await db
    .from("placements")
    .select("match_id, side_id, attendee_id, role, position_label, x, d")
    .in("match_id", [...orderOf.keys()]);
  if (error) throw error;
  // ORDER BY 없는 읽기는 행 순서가 보장되지 않는다(행이 다시 쓰이거나 실행 계획이 바뀌면 달라진다).
  // 두 번 읽은 결과를 toEqual로 비교하므로 쿼터 → 팀 → 이름 순으로 정렬해 돌려준다
  return (data ?? [])
    .map((p) => ({
      order: orderOf.get(p.match_id)!,
      name: nameOf.get(p.attendee_id)!,
      label: labelOf.get(p.side_id)!,
      role: p.role,
      pos: p.position_label,
      x: p.x,
      d: p.d,
    }))
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
}

// 테스트 전용: 한 쿼터의 한 선수 배치를 직접 바꾼다
export async function updatePlacement(
  gameId: string,
  order: number,
  name: string,
  patch: { role?: "field" | "bench"; position_label?: string | null; x?: number; d?: number },
) {
  const db = admin();
  const { data: m, error: me } = await db.from("matches").select("id").eq("game_id", gameId).eq("order_index", order).single();
  if (me) throw me;
  const { data: a, error: ae } = await db.from("attendees").select("id").eq("game_id", gameId).eq("name_snapshot", name).single();
  if (ae) throw ae;
  const { error } = await db.from("placements").update(patch).eq("match_id", m.id).eq("attendee_id", a.id);
  if (error) throw error;
}

// 테스트 전용: 스냅샷 없이 게시 상태만 흉내 낸다(published_rev = draft_rev). 게시 바 상태 테스트에만 쓴다.
// 보기 링크(get_shared_game)는 스냅샷이 없어 "게시 전"으로 보이므로, 실제 게시가 필요하면 화면의 [게시하기]를 쓴다
export async function markPublished(gameId: string) {
  const db = admin();
  const { data: g, error } = await db.from("games").select("draft_rev").eq("id", gameId).single();
  if (error) throw error;
  const { error: ue } = await db
    .from("games")
    .update({ published_rev: g.draft_rev, published_at: new Date().toISOString(), status: "published" })
    .eq("id", gameId);
  if (ue) throw ue;
}

// 테스트 전용: 경기의 보기 링크 토큰
export async function readShareToken(gameId: string): Promise<string> {
  const { data, error } = await admin().from("games").select("share_token").eq("id", gameId).single();
  if (error) throw error;
  return data.share_token;
}

// 테스트 전용: 보기 링크 닫기(닫기 UI는 Plan 3)
export async function setShareClosed(gameId: string, closed: boolean) {
  const { error } = await admin().from("games").update({ share_closed: closed }).eq("id", gameId);
  if (error) throw error;
}

// 테스트 전용: 경기 참석자 이름 → 묶음 번호(없으면 null)
export async function readBundles(gameId: string): Promise<Record<string, number | null>> {
  const { data, error } = await admin().from("attendees").select("name_snapshot, bundle_no").eq("game_id", gameId);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((a) => [a.name_snapshot, a.bundle_no]));
}

// 테스트 전용: 참석자를 제외 상태로 만든다(추첨 뒤 제외를 흉내)
export async function excludeAttendees(gameId: string, names: string[]) {
  const { error } = await admin()
    .from("attendees")
    .update({ excluded_at: new Date().toISOString() })
    .eq("game_id", gameId)
    .in("name_snapshot", names);
  if (error) throw error;
}

// 테스트 전용: 경기의 쿼터 version(순서대로)과 저장 큐가 남긴 client_ops 수
export async function readSaveLog(gameId: string): Promise<{ versions: number[]; clientOps: number }> {
  const db = admin();
  const [{ data: matches, error: me }, { count, error: ce }] = await Promise.all([
    db.from("matches").select("version, order_index").eq("game_id", gameId).order("order_index"),
    db.from("client_ops").select("client_op_id", { count: "exact", head: true }).eq("game_id", gameId),
  ]);
  if (me || ce) throw me ?? ce;
  return { versions: (matches ?? []).map((m) => m.version as number), clientOps: count ?? 0 };
}

// 테스트 전용: 골의 기록 시각을 n초 앞으로 당긴다("n분 전"·30초 중복 규칙 확인용)
export async function backdateGoal(goalId: string, seconds: number) {
  const { error } = await admin()
    .from("goals")
    .update({ created_at: new Date(Date.now() - seconds * 1000).toISOString() })
    .eq("id", goalId);
  if (error) throw error;
}

// 테스트 전용: 경기의 골(만든 순서). order: 쿼터 순서, side: 팀 라벨, scorer: 득점자 이름(모름이면 null)
export async function readGoals(gameId: string): Promise<{ order: number; side: string; scorer: string | null; voided: boolean; dup: boolean }[]> {
  const db = admin();
  const [{ data: matches, error: me }, { data: sides, error: se }, { data: goals, error: ge }] = await Promise.all([
    db.from("matches").select("id, order_index").eq("game_id", gameId),
    db.from("sides").select("id, label").eq("game_id", gameId),
    db
      .from("goals")
      .select("match_id, side_id, scorer_name_snapshot, voided_at, maybe_duplicate")
      .eq("game_id", gameId)
      .order("created_at")
      .order("id"),
  ]);
  if (me || se || ge) throw me ?? se ?? ge;
  const orderOf = new Map((matches ?? []).map((m) => [m.id, m.order_index as number]));
  const labelOf = new Map((sides ?? []).map((s) => [s.id, s.label as string]));
  return (goals ?? []).map((g) => ({
    order: orderOf.get(g.match_id)!,
    side: labelOf.get(g.side_id)!,
    scorer: g.scorer_name_snapshot,
    voided: g.voided_at !== null,
    dup: g.maybe_duplicate,
  }));
}

// 테스트 전용: 이번 경기에만 오는 게스트를 참석자로 넣는다
export async function seedGuests(gameId: string, teamId: string, names: string[]) {
  const { error } = await admin()
    .from("attendees")
    .insert(names.map((n) => ({ game_id: gameId, team_id: teamId, temp_name: n, name_snapshot: n })));
  if (error) throw error;
}

// 테스트 전용: 팀원을 보관한다
export async function archivePlayers(teamId: string, names: string[]) {
  const { error } = await admin()
    .from("players")
    .update({ archived_at: new Date().toISOString() })
    .eq("team_id", teamId)
    .in("display_name", names);
  if (error) throw error;
}

// 테스트 전용: 경기의 지표 이벤트 이름(기록 순)
export async function readEvents(gameId: string): Promise<string[]> {
  const { data, error } = await admin()
    .from("events")
    .select("name")
    .eq("game_id", gameId)
    .order("created_at")
    .order("id");
  if (error) throw error;
  return (data ?? []).map((e) => e.name);
}

// 테스트 전용: 모임 이름
export async function readTeamName(teamId: string): Promise<string> {
  const { data, error } = await admin().from("teams").select("name").eq("id", teamId).single();
  if (error) throw error;
  return data.name;
}
