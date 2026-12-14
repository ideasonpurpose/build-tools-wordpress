// @ts-check

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { afterAll, describe, expect, test } from "vitest";

import {
  CommandNotFoundError,
  killChildren,
  run,
  which,
} from "../lib/deploy/process.js";

const NODE = process.execPath;

describe("run", () => {
  test("captures stdout, stderr and exit code", async () => {
    const result = await run(
      NODE,
      [
        "-e",
        "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)",
      ],
      { capture: true },
    );
    expect(result).toEqual({ code: 3, stdout: "out", stderr: "err" });
  });

  test("passes cwd and env", async () => {
    const dir = tmpdir();
    const result = await run(
      NODE,
      [
        "-e",
        "process.stdout.write(process.cwd() + '|' + process.env.IOP_TEST)",
      ],
      { cwd: dir, env: { ...process.env, IOP_TEST: "yes" }, capture: true },
    );
    expect(result.code).toBe(0);
    expect(result.stdout.endsWith(`|yes`)).toBe(true);
    expect(basename(result.stdout.split("|")[0])).toBe(basename(dir));
  });

  test("inherits stdio when not capturing", async () => {
    expect(await run(NODE, ["-e", "process.exit(0)"])).toEqual({
      code: 0,
      stdout: "",
      stderr: "",
    });
  });

  test("missing command rejects with CommandNotFoundError", async () => {
    const err = await run("iop-deploy-no-such-command", [], {}).catch((e) => e);
    expect(err).toBeInstanceOf(CommandNotFoundError);
    expect(err.message).toBe("Command not found: iop-deploy-no-such-command");
    expect(err.cmd).toBe("iop-deploy-no-such-command");
  });

  test("other spawn errors reject as-is", async () => {
    const dir = mkdtempSync(join(tmpdir(), "iop-deploy-run-"));
    const file = join(dir, "not-executable");
    writeFileSync(file, "");
    chmodSync(file, 0o644);
    try {
      const err = await run(file, [], {}).catch((e) => e);
      expect(err).not.toBeInstanceOf(CommandNotFoundError);
      expect(err.code).toBe("EACCES");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("killChildren signals running children; exit code is 128 + signal", async () => {
    const pending = run(NODE, ["-e", "setTimeout(() => {}, 30000)"], {
      capture: true,
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(killChildren("SIGTERM")).toBe(1);
    expect((await pending).code).toBe(143);
    expect(killChildren()).toBe(0);
  });
});

describe("which", () => {
  const dir = mkdtempSync(join(tmpdir(), "iop-deploy-which-"));
  const exe = join(dir, "fake-tool");
  const plain = join(dir, "not-executable");
  writeFileSync(exe, "#!/bin/sh\n");
  chmodSync(exe, 0o755);
  writeFileSync(plain, "");
  chmodSync(plain, 0o644);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("finds executables on PATH", () => {
    expect(which("fake-tool", { PATH: `/nope:${dir}` })).toBe(true);
    expect(which(basename(NODE), { PATH: dirname(NODE) })).toBe(true);
  });

  test("ignores missing, non-executable files and directories", () => {
    expect(which("missing-tool", { PATH: dir })).toBe(false);
    expect(which("not-executable", { PATH: dir })).toBe(false);
    expect(which(basename(dir), { PATH: tmpdir() })).toBe(false);
    expect(which("fake-tool", {})).toBe(false);
  });

  test("checks paths with a slash directly", () => {
    expect(which(exe, {})).toBe(true);
    expect(which(plain, {})).toBe(false);
  });

  test("defaults to process.env", () => {
    expect(which(NODE)).toBe(true);
  });
});
