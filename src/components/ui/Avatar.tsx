// 카카오 프로필 주소가 http일 수 있어 https로 바꾼다(혼합 콘텐츠 방지)
function secure(src: string): string {
  return src.replace(/^http:\/\//i, "https://");
}

// 프로필 이미지가 없으면 실루엣 SVG. 사진이 의미 있는 곳에서는 alt를 넘긴다
export function Avatar({ src, size = "md", alt = "" }: { src?: string | null; size?: "sm" | "md"; alt?: string }) {
  const dims = size === "sm" ? "h-7 w-7" : "h-9 w-9";
  return (
    <span
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-card2 ${dims}`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={secure(src)} alt={alt} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-mute">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8z" />
        </svg>
      )}
    </span>
  );
}
