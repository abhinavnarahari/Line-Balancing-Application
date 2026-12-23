import { test, expect } from "@playwright/test";
import { isRestorablePath } from "../../src/features/auth/lastPage";

test("only in-app pages are remembered and reopened", () => {
  expect(isRestorablePath("/monthly-planning?month=1&tab=plan")).toBe(true);
  expect(isRestorablePath("/settings/lines")).toBe(true);
  // never the start address itself, the login page, another site or junk
  expect(isRestorablePath("/")).toBe(false);
  expect(isRestorablePath("/?x=1")).toBe(false);
  expect(isRestorablePath("/login")).toBe(false);
  expect(isRestorablePath("/login?next=/x")).toBe(false);
  expect(isRestorablePath("//evil.example.com/path")).toBe(false);
  expect(isRestorablePath("https://evil.example.com")).toBe(false);
  expect(isRestorablePath("/\\evil.example.com")).toBe(false);
  expect(isRestorablePath("")).toBe(false);
  expect(isRestorablePath(null)).toBe(false);
});
