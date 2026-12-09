//@ts-check

import { afterEach, expect, test, vi } from "vitest";

import open from "open";

import { openBuildDir } from "../lib/open-build-dir.js";

vi.mock("open");

afterEach(() => {
  vi.clearAllMocks();
});

test("does not call open() when CI is set", async () => {
  const result = await openBuildDir("/tmp/_builds", { CI: "true" });
  expect(result).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

test("calls open() when CI is not set", async () => {
  const result = await openBuildDir("/tmp/_builds", {});
  expect(result).toBe(true);
  expect(open).toHaveBeenCalledWith("/tmp/_builds");
});
