import path from "node:path";
import type { NextConfig } from "next";
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  // 개발 중 같은 와이파이의 휴대폰(192.168.x.x)으로 접속하면 dev 리소스(HMR 등)가 막혀
  // 화면이 하이드레이션되지 않고 버튼이 동작하지 않는다. 사설 대역만 허용한다(운영 빌드에는 영향 없음)
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "*.local"],
  // 카카오톡 링크 미리보기 수집기(kakaotalk-scrap)는 JS를 실행하지 않고 <head>의 메타만 읽는다.
  // 기본 목록에 없으면 generateMetadata 결과가 <body>로 스트리밍돼 미리보기가 비므로 기본 목록에 더한다
  htmlLimitedBots: new RegExp(`${HTML_LIMITED_BOT_UA_RE.source}|kakaotalk-scrap`, "i"),
  turbopack: {
    // 홈 디렉터리의 package-lock.json 때문에 생기는 workspace root 경고 방지
    root: path.join(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
