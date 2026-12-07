import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000" },
  // 개발 서버가 이미 떠 있으면 로컬에서는 재사용
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    // 모바일 우선: iPhone 13 뷰포트를 chromium으로 실행
    { name: "chromium", use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" } },
  ],
});
