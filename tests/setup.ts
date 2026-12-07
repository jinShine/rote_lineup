import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// vitest는 globals가 꺼져 있어 RTL 자동 정리가 동작하지 않으므로 직접 호출
afterEach(() => cleanup());
