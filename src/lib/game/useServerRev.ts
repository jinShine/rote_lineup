import { useState } from "react";

// 경기 화면(참석자·추첨·라인업)은 Cache Components가 <Activity>로 보존해서, 다른 화면에 다녀와도
// 서버 props로 채운 useState가 그대로 남는다. 페이지가 서버 리비전(games.draft_rev)을 넘기고,
// 그 값이 바뀌면 렌더 중에 resync로 서버 값에 다시 맞춘다(리마운트 없음).
// 자기 저장은 페이지를 다시 그리지 않아 리비전이 그대로이므로 낙관적 상태를 덮어쓰지 않는다.
export function useServerRev(rev: number, resync: () => void) {
  const [seen, setSeen] = useState(rev);
  if (rev !== seen) {
    setSeen(rev);
    resync();
  }
}
