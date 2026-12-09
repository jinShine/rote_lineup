import { TEAM_COLORS, type TeamLabel } from "@/lib/teamColors";

const W = 300;
const H = 126;
const RUNGS = 5;

// 이름이 떨어지기 시작하는 시각(초). 사다리 그리기가 이때 끝난다
export const LADDER_END = 1.2;

// 사다리 SVG. 세로줄은 팀 색, 가로줄은 회색. animate면 stroke-dashoffset으로 그린다.
// seed는 다시 추첨할 때마다 가로줄 위치를 바꾸는 데만 쓴다
export function Ladder({ labels, animate, seed = 0 }: { labels: TeamLabel[]; animate: boolean; seed?: number }) {
  const cols = labels.length;
  const xs = labels.map((_, i) => 30 + (i * (W - 60)) / (cols - 1));
  const cls = animate ? "ladder-line" : undefined;
  return (
    <div className="my-2.5 flex justify-center" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="h-auto max-w-full">
        {labels.map((label, i) => (
          <path
            key={`v${label}`}
            d={`M${xs[i]} 6 L${xs[i]} 120`}
            pathLength={1}
            stroke={TEAM_COLORS[label]}
            strokeWidth={3}
            strokeLinecap="round"
            fill="none"
            className={cls}
            style={animate ? { animationDelay: `${i * 0.1}s` } : undefined}
          />
        ))}
        {Array.from({ length: RUNGS }, (_, r) => {
          const i = (r + seed) % (cols - 1);
          const y = 20 + r * 20;
          return (
            <path
              key={`h${r}`}
              d={`M${xs[i]} ${y} L${xs[i + 1]} ${y}`}
              pathLength={1}
              stroke="#3a4555"
              strokeWidth={3}
              strokeLinecap="round"
              fill="none"
              className={cls}
              style={animate ? { animationDelay: `${0.35 + r * 0.1}s`, animationDuration: "0.45s" } : undefined}
            />
          );
        })}
      </svg>
    </div>
  );
}
