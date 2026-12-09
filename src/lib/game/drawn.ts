// "추첨됨"의 단일 정의: 제외되지 않은 참석자 중 팀(side_id)이 정해진 사람이 있으면 추첨된 경기다.
// DB의 is_game_drawn과 같은 기준이다.
export function isDrawn(attendees: { side_id: string | null; excluded_at: string | null }[]): boolean {
  return attendees.some((a) => a.side_id !== null && a.excluded_at === null);
}
