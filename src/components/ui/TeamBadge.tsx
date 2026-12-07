import { TEAM_COLORS, textOn, type TeamLabel } from "@/lib/teamColors";

// 팀 배지: 색 + 글자 (색약 대응)
export function TeamBadge({ label, size = "sm" }: { label: TeamLabel; size?: "sm" | "lg" }) {
  const bg = TEAM_COLORS[label];
  const dims =
    size === "lg" ? "min-w-[26px] h-[26px] text-[13px] rounded-lg" : "min-w-5 h-5 text-[11px] rounded-md";
  return (
    <span
      role="img"
      aria-label={`${label}팀`}
      className={`inline-flex shrink-0 items-center justify-center border border-white/25 px-1 font-black ${dims}`}
      style={{ backgroundColor: bg, color: textOn(bg) }}
    >
      {label}
    </span>
  );
}
