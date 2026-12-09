// 같은 팀으로 묶인 표시. 색이 아니라 🔗 아이콘 + 번호 글자로 구분한다
export function BundleBadge({ no }: { no: number }) {
  return (
    <span
      title={`묶음 ${no}`}
      className="inline-flex shrink-0 items-center rounded-full border border-line bg-card2 px-1.5 py-px text-[11px] font-extrabold tabular-nums text-text"
    >
      🔗{no}
    </span>
  );
}
