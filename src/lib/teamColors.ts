export type TeamLabel = "A" | "B" | "C";

// 팀 색은 고정값이다 (색 선택 UI 없음)
export const TEAM_COLORS: Record<TeamLabel, string> = {
  A: "#ff8a3d",
  B: "#4cc3ff",
  C: "#e8ecf1",
};

// 배경 밝기에 따라 읽기 좋은 글자색 선택
export function textOn(hex: string): "#0b0f14" | "#ffffff" {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#0b0f14" : "#ffffff";
}
