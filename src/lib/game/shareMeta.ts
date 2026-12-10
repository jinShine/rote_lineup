import type { Metadata } from "next";
import { formatGameDateShort } from "@/lib/game/datetime";
import type { SharedResult } from "@/lib/game/snapshot";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;
// 공유·초대 링크는 검색에 노출하지 않는다
const NOINDEX = { index: false, follow: false } as const;
// 페이지에서 openGraph를 지정하면 상위(app/opengraph-image.png)의 이미지까지 통째로 바뀐다(Next 메타데이터 규칙).
// 카톡 미리보기에 이미지가 빠지지 않도록 같은 이미지를 함께 넣는다
const OG_IMAGES = [
  { url: "/opengraph-image.png", width: 1200, height: 630, alt: "로테 · 오늘 라인업, 단톡방 링크 하나로." },
];

// 보기 링크(/s/{token})의 카카오톡 미리보기. 게시본이 없으면(없음·닫힘·미게시·오류) 경기 정보를 드러내지 않는다
export function sharedMetadata(shared: SharedResult): Metadata {
  if (shared.kind !== "ok") return { title: "로테 라인업", robots: NOINDEX };
  const { game } = shared.snapshot;
  const title = `${shared.teamName} · ${formatGameDateShort(game.starts_at)}`;
  const description = `${[game.venue, `${SPORT_LABEL[game.sport]} ${game.format}대${game.format}`].filter(Boolean).join(" · ")} 라인업`;
  return { title, description, openGraph: { title, description, images: OG_IMAGES }, robots: NOINDEX };
}

// 초대 링크(/join/{token}) 미리보기. 링크가 없거나 만료면 일반 제목
export function inviteMetadata(teamName: string | null): Metadata {
  if (!teamName) return { title: "로테", robots: NOINDEX };
  const title = `${teamName}에 초대받았어요`;
  return { title, openGraph: { title, images: OG_IMAGES }, robots: NOINDEX };
}
