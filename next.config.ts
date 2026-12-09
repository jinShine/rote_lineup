import path from "node:path";
import type { NextConfig } from "next";
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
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
