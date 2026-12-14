// @ts-check

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  BuildError,
  buildInTemp,
  sanityCheck,
  themeLayout,
} from "../lib/deploy/build.js";

const TMP = "/tmp/iop-deploy-abc123";
const TREE = `${TMP}/tree`;
const TAR = `${TMP}/src.tar`;
const PROJECT = "/work/example-site";

/**
 * Fake runner that records calls and fails the step whose cmd+first arg
 * matches `failOn`.
 *
 * @param {string} [failOn]
 */
function fakeRun(failOn) {
  /** @type {Array<{ cmd: string, args: string[], opts: any }>} */
  const calls = [];
  /** @type {import("../lib/deploy/process.js").RunFn} */
  const run = async (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    const code = failOn === `${cmd} ${args[0]}` ? 2 : 0;
    return { code, stdout: "", stderr: "" };
  };
  return { run, calls };
}

const PARENT_ENV = { PATH: "/usr/bin", NODE_ENV: "production", HOME: "/h" };
const INSTALL_ENV = { PATH: "/usr/bin", HOME: "/h" };

function buildOpts(overrides = {}) {
  /** @type {string[]} */
  const mkdtempCalls = [];
  /** @type {string[]} */
  const mkdirCalls = [];
  /** @type {string[]} */
  const logs = [];
  return {
    mkdtempCalls,
    mkdirCalls,
    logs,
    opts: {
      projectDir: PROJECT,
      themeRel: "wp-content/themes/example-theme",
      composer: ["composer"],
      env: PARENT_ENV,
      /** @param {string} prefix */
      mkdtemp: async (prefix) => {
        mkdtempCalls.push(prefix);
        return TMP;
      },
      /** @param {string} dir */
      mkdir: async (dir) => {
        mkdirCalls.push(dir);
      },
      /** @param {string} msg */
      log: (msg) => logs.push(msg),
      ...overrides,
    },
  };
}

describe("buildInTemp", () => {
  test("runs the exact command sequence, cwd and env", async () => {
    const { run, calls } = fakeRun();
    const { opts, mkdtempCalls, mkdirCalls, logs } = buildOpts();

    const result = await buildInTemp({ ...opts, run });

    expect(result).toEqual({
      tmpDir: TMP,
      themeDir: `${TREE}/wp-content/themes/example-theme`,
    });
    expect(mkdtempCalls).toEqual([join(tmpdir(), "iop-deploy-")]);
    expect(mkdirCalls).toEqual([TREE]);
    expect(calls).toEqual([
      {
        cmd: "git",
        args: ["archive", "--format=tar", "-o", TAR, "HEAD"],
        opts: { cwd: PROJECT, env: PARENT_ENV },
      },
      {
        cmd: "tar",
        args: ["-xf", TAR, "-C", TREE],
        opts: { cwd: TMP, env: PARENT_ENV },
      },
      {
        cmd: "pnpm",
        args: ["install", "--frozen-lockfile"],
        opts: { cwd: TREE, env: INSTALL_ENV },
      },
      {
        cmd: "composer",
        args: [
          "install",
          "--no-dev",
          "--prefer-dist",
          "--no-progress",
          "--no-interaction",
        ],
        opts: { cwd: TREE, env: INSTALL_ENV },
      },
      {
        cmd: "pnpm",
        args: ["run", "build"],
        opts: { cwd: TREE, env: { ...PARENT_ENV, CI: "true" } },
      },
    ]);
    expect(logs).toEqual([
      "Build: git archive",
      "Build: tar extract",
      "Build: pnpm install",
      "Build: composer install",
      "Build: pnpm run build",
    ]);
  });

  test("install steps drop NODE_ENV; only the build step sets CI", async () => {
    const { run, calls } = fakeRun();
    const { opts } = buildOpts();
    await buildInTemp({ ...opts, run });

    const installs = calls.filter(
      (c) => c.args[0] === "install" || c.cmd === "composer",
    );
    expect(installs).toHaveLength(2);
    for (const c of installs) {
      expect("NODE_ENV" in c.opts.env).toBe(false);
      expect("CI" in c.opts.env).toBe(false);
    }
    expect(calls.filter((c) => c.opts.env.CI === "true")).toEqual([calls[4]]);
    expect(PARENT_ENV.NODE_ENV).toBe("production");
  });

  test("composer as an argv array prefix", async () => {
    const { run, calls } = fakeRun();
    const { opts } = buildOpts({
      composer: ["docker", "compose", "run", "--rm", "composer"],
    });
    await buildInTemp({ ...opts, run });
    expect(calls[3].cmd).toBe("docker");
    expect(calls[3].args).toEqual([
      "compose",
      "run",
      "--rm",
      "composer",
      "install",
      "--no-dev",
      "--prefer-dist",
      "--no-progress",
      "--no-interaction",
    ]);
  });

  test("composer null skips the composer step", async () => {
    const { run, calls } = fakeRun();
    const { opts } = buildOpts({ composer: null });
    await buildInTemp({ ...opts, run });
    expect(calls.map((c) => `${c.cmd} ${c.args[0]}`)).toEqual([
      "git archive",
      "tar -xf",
      "pnpm install",
      "pnpm run",
    ]);
  });

  test("theme at the project root", async () => {
    const { run } = fakeRun();
    const { opts } = buildOpts({ themeRel: "" });
    expect((await buildInTemp({ ...opts, run })).themeDir).toBe(TREE);
  });

  test.each([
    ["git archive", "git archive"],
    ["tar -xf", "tar extract"],
    ["pnpm install", "pnpm install"],
    ["composer install", "composer install"],
    ["pnpm run", "pnpm run build"],
  ])(
    "a failing %s step throws BuildError naming the step",
    async (failOn, label) => {
      const { run, calls } = fakeRun(failOn);
      const { opts } = buildOpts();
      const err = await buildInTemp({ ...opts, run }).catch((e) => e);
      expect(err).toBeInstanceOf(BuildError);
      expect(err.message).toBe(`Build step failed: ${label} (exit 2)`);
      expect(err.tmpDir).toBe(TMP);
      expect(`${calls.at(-1)?.cmd} ${calls.at(-1)?.args[0]}`).toBe(failOn);
    },
  );

  test("a thrown runner error is wrapped with the tmpDir", async () => {
    const { opts } = buildOpts();
    const err = await buildInTemp({
      ...opts,
      run: async () => {
        throw new Error("Command not found: pnpm");
      },
    }).catch((e) => e);
    expect(err).toBeInstanceOf(BuildError);
    expect(err.message).toBe("Command not found: pnpm");
    expect(err.tmpDir).toBe(TMP);
  });

  test("defaults: real mkdtemp/mkdir, process.env and a silent log", async () => {
    const { run, calls } = fakeRun();
    const { tmpDir } = await buildInTemp({
      projectDir: PROJECT,
      themeRel: "t",
      run,
      composer: null,
    });
    try {
      expect(tmpDir.startsWith(join(tmpdir(), "iop-deploy-"))).toBe(true);
      expect(calls[0].opts.env).toBe(process.env);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("themeLayout", () => {
  const src = `${PROJECT}/wp-content/themes/example-theme/src`;
  const theme = `${PROJECT}/wp-content/themes/example-theme`;

  test("default layout without composer requirements", () => {
    expect(
      themeLayout({ projectDir: PROJECT, src, dist: `${theme}/dist` }),
    ).toEqual({
      themeDir: theme,
      themeRel: "wp-content/themes/example-theme",
      themeDirName: "example-theme",
      distRel: "dist",
      vendorRel: null,
    });
  });

  test("custom in-theme dist", () => {
    expect(
      themeLayout({ projectDir: PROJECT, src, dist: `${theme}/build` }).distRel,
    ).toBe("build");
  });

  test.each([`${PROJECT}/dist`, theme, `${theme}-old/dist`])(
    "dist outside the theme %s",
    (dist) => {
      expect(() => themeLayout({ projectDir: PROJECT, src, dist })).toThrow(
        `dist (${dist}) must be inside the theme dir (${theme})`,
      );
    },
  );

  test("theme outside the project", () => {
    expect(() =>
      themeLayout({
        projectDir: PROJECT,
        src: "/elsewhere/t/src",
        dist: "/elsewhere/t/dist",
      }),
    ).toThrow(
      `The theme dir (/elsewhere/t) must be inside the project dir (${PROJECT})`,
    );
  });

  test("vendor-dir inside the theme", () => {
    expect(
      themeLayout({
        projectDir: PROJECT,
        src,
        dist: `${theme}/dist`,
        composerJson: {
          require: { "example/lib": "^1" },
          config: { "vendor-dir": "wp-content/themes/example-theme/vendor" },
        },
      }).vendorRel,
    ).toBe("vendor");
  });

  test("default vendor dir at the project root is outside the theme", () => {
    expect(() =>
      themeLayout({
        projectDir: PROJECT,
        src,
        dist: `${theme}/dist`,
        composerJson: { require: { php: ">=8.2" } },
      }),
    ).toThrow(
      `composer.json config.vendor-dir (${PROJECT}/vendor) must be inside the theme dir (${theme})`,
    );
  });

  test("default vendor dir is fine when the theme is the project root", () => {
    expect(
      themeLayout({
        projectDir: PROJECT,
        src: `${PROJECT}/src`,
        dist: `${PROJECT}/dist`,
        composerJson: { require: { php: ">=8.2" } },
      }),
    ).toEqual({
      themeDir: PROJECT,
      themeRel: "",
      themeDirName: "example-site",
      distRel: "dist",
      vendorRel: "vendor",
    });
  });

  test("empty require skips the vendor check", () => {
    for (const composerJson of [{}, { require: {} }, { require: [] }]) {
      expect(
        themeLayout({
          projectDir: PROJECT,
          src,
          dist: `${theme}/dist`,
          composerJson,
        }).vendorRel,
      ).toBe(null);
    }
  });
});

describe("sanityCheck", () => {
  /** @type {string} */
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "iop-deploy-sanity-"));
    writeFileSync(
      join(dir, "style.css"),
      "/*\n * Theme Name: Example Theme\n */\n",
    );
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist", "main.js"), "");
    mkdirSync(join(dir, "vendor"));
    writeFileSync(join(dir, "vendor", "autoload.php"), "<?php");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const layout = { distRel: "dist", vendorRel: "vendor" };

  test("passes on a complete theme", () => {
    expect(() => sanityCheck(dir, layout)).not.toThrow();
    expect(() =>
      sanityCheck(dir, { distRel: "dist", vendorRel: null }),
    ).not.toThrow();
  });

  test("missing style.css", () => {
    rmSync(join(dir, "style.css"));
    expect(() => sanityCheck(dir, layout)).toThrow(
      `Sanity check failed:\n  - missing ${dir}/style.css`,
    );
  });

  test("style.css without Theme Name", () => {
    writeFileSync(join(dir, "style.css"), "/* Name: x */");
    expect(() => sanityCheck(dir, layout)).toThrow(
      `Sanity check failed:\n  - ${dir}/style.css has no "Theme Name:" header`,
    );
  });

  test("missing dist", () => {
    expect(() => sanityCheck(dir, { ...layout, distRel: "build" })).toThrow(
      `Sanity check failed:\n  - missing dist dir ${dir}/build`,
    );
  });

  test("dist is a file", () => {
    expect(() => sanityCheck(dir, { ...layout, distRel: "style.css" })).toThrow(
      `Sanity check failed:\n  - missing dist dir ${dir}/style.css`,
    );
  });

  test("empty dist", () => {
    rmSync(join(dir, "dist", "main.js"));
    expect(() => sanityCheck(dir, layout)).toThrow(
      `Sanity check failed:\n  - dist dir ${dir}/dist is empty`,
    );
  });

  test("missing vendor/autoload.php", () => {
    rmSync(join(dir, "vendor"), { recursive: true });
    expect(() => sanityCheck(dir, layout)).toThrow(
      `Sanity check failed:\n  - missing ${dir}/vendor/autoload.php (composer.json has requirements)`,
    );
  });

  test("lists every problem", () => {
    rmSync(join(dir, "style.css"));
    rmSync(join(dir, "dist"), { recursive: true });
    rmSync(join(dir, "vendor"), { recursive: true });
    expect(() => sanityCheck(dir, layout)).toThrow(
      [
        "Sanity check failed:",
        `  - missing ${dir}/style.css`,
        `  - missing dist dir ${dir}/dist`,
        `  - missing ${dir}/vendor/autoload.php (composer.json has requirements)`,
      ].join("\n"),
    );
  });
});
