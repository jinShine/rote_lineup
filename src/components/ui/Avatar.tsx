// 프로필 이미지가 없으면 실루엣 SVG
export function Avatar({ src, size = "md" }: { src?: string | null; size?: "sm" | "md" }) {
  const dims = size === "sm" ? "h-7 w-7" : "h-9 w-9";
  return (
    <span
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-card2 ${dims}`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-mute">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8z" />
        </svg>
      )}
    </span>
  );
}
