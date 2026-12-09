// Suspense fallback: 데이터가 오기 전 자리만 잡아둔다
export function PageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="불러오는 중" className="animate-pulse px-[18px] pt-4">
      <div className="mb-4 h-7 w-40 rounded-lg bg-card2" />
      <div className="space-y-2.5">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="h-14 rounded-[14px] bg-card2" />
        ))}
      </div>
    </div>
  );
}
