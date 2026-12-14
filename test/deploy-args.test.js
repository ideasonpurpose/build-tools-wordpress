// @ts-check

import { describe, expect, test } from "vitest";

import { parseDeployArgs, USAGE } from "../lib/deploy/args.js";

const DEFAULTS = {
  target: "staging",
  dryRun: false,
  yes: false,
  sites: [],
  skipBuild: false,
  allowDirty: false,
  keepBuild: false,
  failFast: false,
  preflight: true,
  list: false,
  help: false,
};

describe("parseDeployArgs", () => {
  test("target only gives defaults", () => {
    expect(parseDeployArgs(["staging"])).toEqual(DEFAULTS);
  });

  test("every long flag", () => {
    expect(
      parseDeployArgs([
        "production",
        "--dry-run",
        "--yes",
        "--site",
        "exampleprd",
        "--skip-build",
        "--allow-dirty",
        "--keep-build",
        "--fail-fast",
        "--no-preflight",
      ]),
    ).toEqual({
      ...DEFAULTS,
      target: "production",
      dryRun: true,
      yes: true,
      sites: ["exampleprd"],
      skipBuild: true,
      allowDirty: true,
      keepBuild: true,
      failFast: true,
      preflight: false,
    });
  });

  test("short flags", () => {
    expect(parseDeployArgs(["-n", "-y", "staging"])).toEqual({
      ...DEFAULTS,
      dryRun: true,
      yes: true,
    });
  });

  test("--site is repeatable and keeps order", () => {
    expect(
      parseDeployArgs([
        "staging",
        "--site",
        "examplejpstg",
        "--site=examplestg",
      ]).sites,
    ).toEqual(["examplejpstg", "examplestg"]);
  });

  test("missing target throws", () => {
    expect(() => parseDeployArgs([])).toThrow(/^Missing <target>\.$/);
    expect(() => parseDeployArgs(["--yes"])).toThrow(/^Missing <target>\.$/);
  });

  test("more than one target throws", () => {
    expect(() => parseDeployArgs(["staging", "production"])).toThrow(
      /^Expected one target, got 2: staging production$/,
    );
  });

  test("unknown flag throws", () => {
    expect(() => parseDeployArgs(["staging", "--force"])).toThrow(
      "Unknown option '--force'",
    );
  });

  test("--site without a value throws", () => {
    expect(() => parseDeployArgs(["staging", "--site"])).toThrow(
      "Option '--site <value>' argument missing",
    );
  });

  test("--help and -h need no target", () => {
    expect(parseDeployArgs(["--help"])).toEqual({
      ...DEFAULTS,
      target: undefined,
      help: true,
    });
    expect(parseDeployArgs(["-h"]).help).toBe(true);
  });

  test("--list needs no target, but accepts one", () => {
    expect(parseDeployArgs(["--list"])).toEqual({
      ...DEFAULTS,
      target: undefined,
      list: true,
    });
    expect(parseDeployArgs(["--list", "staging"])).toEqual({
      ...DEFAULTS,
      list: true,
    });
  });

  test("USAGE documents every flag", () => {
    for (const flag of [
      "--dry-run",
      "--yes",
      "--site <install>",
      "--skip-build",
      "--allow-dirty",
      "--keep-build",
      "--fail-fast",
      "--no-preflight",
      "--list",
      "--help",
    ]) {
      expect(USAGE).toContain(flag);
    }
    expect(USAGE.split("\n")[0]).toBe("Usage: iop-deploy <target> [options]");
  });
});
