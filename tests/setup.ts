import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { resetQueueStoreForTests } from "@/lib/offline/queue";

// vitest는 globals가 꺼져 있어 RTL 자동 정리가 동작하지 않으므로 직접 호출
afterEach(() => cleanup());
// 저장 큐의 메모리 저장소가 테스트 사이에 남지 않게 한다
afterEach(() => resetQueueStoreForTests());
