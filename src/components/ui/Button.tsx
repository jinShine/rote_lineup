import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant: "primary" | "secondary" | "kakao";
  size?: "md" | "sm";
};

const VARIANTS = {
  primary: "bg-lime text-bg",
  secondary: "bg-card2 border border-line",
  kakao: "bg-kakao text-kakao-text",
};

export function Button({ variant, size = "md", className = "", type = "button", ...rest }: Props) {
  const dims =
    size === "sm"
      ? "h-11 min-w-11 px-3.5 text-[13px] rounded-xl"
      : "h-[54px] w-full text-base rounded-2xl";
  return (
    <button
      type={type}
      className={`flex items-center justify-center gap-2 font-extrabold transition-transform active:scale-[0.98] ${dims} ${VARIANTS[variant]} ${className}`}
      {...rest}
    />
  );
}
