import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Avatar } from "@/components/ui/Avatar";
import { createServerSupabase } from "@/lib/supabase/server";
import { getMembership } from "@/lib/auth";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { InviteCopyRow } from "@/features/teams/InviteCopyRow";
import { seoulStartOfToday } from "@/lib/game/datetime";
import { GAME_LIST_SELECT, GameListCard, type GameListItem } from "@/components/game/GameListCard";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;
// 홈에 보이는 지난 경기 수. 나머지는 /games에서 본다
const PAST_ON_HOME = 3;

export default function TeamHomePage({ params }: { params: Promise<{ teamId: string }> }) {
  return (
    <main className="mx-auto w-full max-w-[430px] flex-1 px-[18px] pb-10 pt-4">
      <Suspense fallback={<PageSkeleton />}>
        <TeamHome params={params} />
      </Suspense>
    </main>
  );
}

async function TeamHome({ params }: { params: Promise<{ teamId: string }> }) {
  // 세션 만료 검사가 Date.now()를 쓰므로 요청 시점까지 렌더를 미룬다
  await connection();
  const { teamId } = await params;
  // 멤버가 아니거나 강퇴됐거나 teamId가 잘못되면 홈으로
  const me = await getMembership(teamId);
  if (!me) redirect("/");

  const supabase = await createServerSupabase();
  const { data: team } = await supabase
    .from("teams")
    .select("id, name, default_sport, invite_token")
    .eq("id", teamId)
    .maybeSingle();
  if (!team) redirect("/");

  // 서울 기준 오늘 0시부터는 "다가오는 경기"(가까운 순, 전부), 그 전은 "지난 경기"(최근 순 3개)
  const today = seoulStartOfToday();
  const [{ data: upcomingRows }, { data: pastRows }] = await Promise.all([
    supabase
      .from("games")
      .select(GAME_LIST_SELECT)
      .eq("team_id", teamId)
      .gte("starts_at", today)
      .order("starts_at", { ascending: true }),
    // 3개 + 1개를 읽어 더 있는지만 확인한다
    supabase
      .from("games")
      .select(GAME_LIST_SELECT)
      .eq("team_id", teamId)
      .lt("starts_at", today)
      .order("starts_at", { ascending: false })
      .limit(PAST_ON_HOME + 1),
  ]);
  const upcoming: GameListItem[] = upcomingRows ?? [];
  const past: GameListItem[] = (pastRows ?? []).slice(0, PAST_ON_HOME);
  const morePast = (pastRows ?? []).length > PAST_ON_HOME;
  // 다음 경기 만들기(§9.9)는 가장 늦게 시작하는 경기 카드 바로 아래에 둔다
  const latestId = (upcoming.at(-1) ?? past[0])?.id;

  const sport = SPORT_LABEL[team.default_sport as keyof typeof SPORT_LABEL] ?? "풋살";
  const role = me.role === "owner" ? "운영자" : "멤버";
  // getMembership이 이미 확인한 멤버십의 사진을 쓴다(getUser를 다시 부르지 않는다)
  const avatar = me.avatarUrl;

  return (
    <>
      <div className="mb-[18px] mt-2.5 flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-sub">
            {sport} 모임 · {role}
          </div>
          <h1 className="mt-0.5 truncate text-2xl font-bold leading-tight tracking-[-0.6px]">{team.name}</h1>
        </div>
        <Avatar src={avatar} />
      </div>

      {upcoming.length === 0 && past.length === 0 ? (
        <section className="rounded-[18px] border border-line bg-card p-4 text-center">
          <div className="text-[17px] font-extrabold">아직 경기가 없어요</div>
          <p className="mt-1 text-[13px] text-sub">팀원을 등록해두면 경기 만들 때 바로 고를 수 있어요.</p>
          <NewGameLink teamId={team.id} />
        </section>
      ) : (
        <>
          <section aria-labelledby="home-upcoming">
            <h2 id="home-upcoming" className="mb-2 text-xs font-bold text-sub">
              다가오는 경기
            </h2>
            {upcoming.length > 0 ? (
              <>
                <div className="space-y-2.5">
                  {upcoming.map((g) => (
                    <GameCardWithNext key={g.id} teamId={team.id} game={g} latest={g.id === latestId} />
                  ))}
                </div>
                <NewGameLink teamId={team.id} />
              </>
            ) : (
              <div className="rounded-[18px] border border-line bg-card p-4 text-center">
                <div className="text-[17px] font-extrabold">예정된 경기가 없어요</div>
                <p className="mt-1 text-[13px] text-sub">다음 경기를 만들고 참석자를 골라 보세요.</p>
                <NewGameLink teamId={team.id} />
              </div>
            )}
          </section>

          {past.length > 0 && (
            <section aria-labelledby="home-past" className="mt-[18px]">
              <h2 id="home-past" className="mb-2 text-xs font-bold text-sub">
                지난 경기
              </h2>
              <div className="space-y-2.5">
                {past.map((g) => (
                  <GameCardWithNext key={g.id} teamId={team.id} game={g} latest={g.id === latestId} />
                ))}
              </div>
              {morePast && (
                <Link
                  href={`/t/${team.id}/games`}
                  className="mt-1 flex min-h-11 items-center justify-center text-[13px] font-bold text-sub"
                >
                  지난 경기 더 보기 →
                </Link>
              )}
            </section>
          )}
        </>
      )}

      <div className="mb-2 mt-[18px] text-xs font-bold text-sub">우리 모임</div>
      <section className="divide-y divide-line rounded-[18px] border border-line bg-card px-3.5 py-1">
        <Link href={`/t/${team.id}/roster`} className="flex min-h-14 items-center gap-3 px-1 py-2.5">
          <span className="flex-1">
            <span className="block text-[15px] font-semibold">멤버 관리</span>
            <span className="block text-xs text-sub">팀원 등록 · 수정</span>
          </span>
          <span className="text-sub">›</span>
        </Link>
        <Link href={`/t/${team.id}/members`} className="flex min-h-14 items-center gap-3 px-1 py-2.5">
          <span className="flex-1">
            <span className="block text-[15px] font-semibold">가입 멤버</span>
            <span className="block text-xs text-sub">운영자 · 멤버 권한</span>
          </span>
          <span className="text-sub">›</span>
        </Link>
        <InviteCopyRow inviteToken={team.invite_token} />
      </section>
    </>
  );
}

// 가장 늦은 경기면 카드 아래에 [＋ 다음 경기 만들기](그 경기 설정·참석자로 시작)
function GameCardWithNext({ teamId, game, latest }: { teamId: string; game: GameListItem; latest: boolean }) {
  if (!latest) return <GameListCard teamId={teamId} game={game} />;
  return (
    <div>
      <GameListCard teamId={teamId} game={game} />
      <Link
        href={`/t/${teamId}/games/new?from=${game.id}`}
        className="mt-1.5 flex min-h-12 w-full items-center justify-center gap-1.5 rounded-2xl border border-line bg-card2 text-sm font-extrabold text-text transition-transform active:scale-[0.98]"
      >
        ＋ 다음 경기 만들기
      </Link>
    </div>
  );
}

// 링크 안에 버튼을 넣지 않고 Button과 같은 모양의 링크로 만든다
function NewGameLink({ teamId }: { teamId: string }) {
  return (
    <Link
      href={`/t/${teamId}/games/new`}
      className="mt-3.5 flex h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-lime text-base font-extrabold text-bg transition-transform active:scale-[0.98]"
    >
      ＋ 라인업 짜기
    </Link>
  );
}
