// @ts-check

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { USAGE } from "../lib/deploy/args.js";
import { CommandNotFoundError } from "../lib/deploy/process.js";
import { deploy } from "../lib/deploy/run.js";

const THEME = "example-theme";
const THEME_REL = `wp-content/themes/${THEME}`;
const SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15"];
const SSH_E = SSH.join(" ");
const EXCLUDES = [
  "--exclude=.*",
  "--exclude=node_modules/",
  "--exclude=*.sql",
  "--exclude=/src/",
  "--exclude=/test/",
  "--exclude=/tests/",
  "--exclude=/_builds/",
  "--exclude=/coverage*",
  "--exclude=/CHANGELOG.md",
  "--exclude=/composer.lock",
  "--exclude=/package-lock.json",
  "--exclude=/docker-compose.yml",
  "--exclude=/phpunit.xml",
];

const DEPLOY = {
  targets: {
    staging: { sites: ["examplestg", "examplejpstg"], confirm: false },
    production: { sites: ["exampleprd"] },
  },
};

/** @param {string} install */
const remote = (install) =>
  `${install}@${install}.ssh.wpengine.net:/sites/${install}/${THEME_REL}/`;
/** @param {string} install */
const dest = (install) => `${install}@${install}.ssh.wpengine.net`;
/** @param {string} install */
const describeSite = (install) => `${install} → ${remote(install)}`;

/** @param {string} install */
const preflightCall = (install) => [
  ...SSH,
  "--",
  dest(install),
  `test -d '/sites/${install}/wp-content/themes/' && test ! -L '/sites/${install}/${THEME_REL}'`,
];
/** @param {string} install */
const purgeCall = (install) => [
  ...SSH,
  "--",
  dest(install),
  `cd '/sites/${install}/' && wp --skip-plugins --skip-themes page-cache flush && wp --skip-plugins --skip-themes cdn-cache flush`,
];
/**
 * @param {string} src
 * @param {string} install
 * @param {{ dryRun?: boolean, extra?: string[] }} [opts]
 */
const rsyncCall = (src, install, { dryRun = false, extra = [] } = {}) => [
  "rsync",
  "-rlptz",
  "--checksum",
  "--delete",
  "--itemize-changes",
  ...(dryRun ? ["--dry-run"] : []),
  "-e",
  SSH_E,
  ...EXCLUDES,
  ...extra,
  "--",
  `${src}/`,
  remote(install),
];

/** @type {string} */
let project;
/** @type {string[]} */
let tmpDirs;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "iop-deploy-proj-"));
  tmpDirs = [];
  const theme = join(project, THEME_REL);
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "dist"));
  mkdirSync(join(theme, "vendor"));
  writeFileSync(join(project, "package.json"), "{}");
  writeFileSync(join(project, "pnpm-lock.yaml"), "");
  writeFileSync(join(project, "composer.lock"), "{}");
  writeFileSync(
    join(project, "composer.json"),
    JSON.stringify({
      require: { php: ">=8.2" },
      config: { "vendor-dir": `${THEME_REL}/vendor` },
    }),
  );
  writeFileSync(join(theme, "style.css"), "/*\nTheme Name: Example\n*/");
  writeFileSync(join(theme, "dist", "main.js"), "");
  writeFileSync(join(theme, "vendor", "autoload.php"), "<?php");
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * @typedef {Object} HarnessOpts
 * @property {Record<string, any>} [deploy]
 * @property {string} [type]
 * @property {string|null} [filepath]
 * @property {string} [dist]
 * @property {string} [gitStatus]
 * @property {number} [gitStatusCode]
 * @property {number} [revParseCode]
 * @property {Record<string, number>} [preflight] - exit code by install
 * @property {Record<string, number|Error>} [rsync] - exit code (or thrown error) by install
 * @property {Record<string, number>} [purge] - exit code by install
 * @property {string[]} [missingTools]
 * @property {boolean} [isTTY]
 * @property {string} [answer]
 * @property {string} [failBuildStep] - "cmd firstArg" of a build step to fail
 * @property {(h: any) => void} [onRsync]
 * @property {Record<string, string>} [env]
 */

/** @param {HarnessOpts} [o] */
function harness(o = {}) {
  /** @type {string[][]} */
  const calls = [];
  /** @type {Array<[string, string]>} */
  const logs = [];
  /** @type {string[]} */
  const prompts = [];
  /** @type {string[]} */
  const whichCalls = [];
  /** @type {Array<() => void>} */
  const signalHandlers = [];
  let unsubscribed = 0;
  let loadConfigCalls = 0;
  let clock = 0;

  const h = {
    calls,
    logs,
    prompts,
    whichCalls,
    signalHandlers,
    get unsubscribed() {
      return unsubscribed;
    },
    get loadConfigCalls() {
      return loadConfigCalls;
    },
    /** @type {import("../lib/deploy/run.js").DeployDeps} */
    deps: {
      env: o.env ?? { PATH: "/usr/bin" },
      isTTY: o.isTTY ?? true,
      now: () => {
        clock += 1000;
        return clock;
      },
      log: {
        info: (msg) => logs.push(["info", msg]),
        warn: (msg) => logs.push(["warn", msg]),
        error: (msg) => logs.push(["error", msg]),
      },
      which: (cmd) => {
        whichCalls.push(cmd);
        return !(o.missingTools ?? []).includes(cmd);
      },
      confirm: async (prompt) => {
        prompts.push(prompt);
        return o.answer ?? "";
      },
      onSignal: (handler) => {
        signalHandlers.push(handler);
        return () => {
          unsubscribed += 1;
        };
      },
      fs: {
        mkdtemp: async (prefix) => {
          const dir = await mkdtemp(prefix);
          tmpDirs.push(dir);
          return dir;
        },
      },
      loadConfig: async () => {
        loadConfigCalls += 1;
        const theme = join(project, THEME_REL);
        return {
          filepath:
            o.filepath === undefined
              ? join(project, "package.json")
              : o.filepath,
          config: {
            src: join(theme, "src"),
            dist: o.dist ?? join(theme, "dist"),
            type: o.type,
            deploy: "deploy" in o ? o.deploy : DEPLOY,
          },
        };
      },
      run: async (cmd, args, opts = {}) => {
        calls.push([cmd, ...args]);
        const ok = { code: 0, stdout: "", stderr: "" };
        const key = `${cmd} ${args[0]}`;
        if (o.failBuildStep === key) return { ...ok, code: 2 };

        if (cmd === "git" && args[0] === "status") {
          return {
            code: o.gitStatusCode ?? 0,
            stdout: o.gitStatus ?? "",
            stderr: o.gitStatusCode ? "fatal: not a git repository" : "",
          };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          const short = args[1] === "--short";
          return {
            code: short ? (o.revParseCode ?? 0) : 0,
            stdout: short ? "abc1234\n" : "main\n",
            stderr: short && o.revParseCode ? "fatal: bad HEAD" : "",
          };
        }
        if (cmd === "tar") {
          // Simulate extracting the committed tree
          const tree = args[3];
          cpSync(project, tree, { recursive: true });
          return ok;
        }
        if (cmd === "ssh") {
          const install = args[args.indexOf("--") + 1].split("@")[0];
          const remoteCmd = /** @type {string} */ (args.at(-1));
          if (remoteCmd.startsWith("test -d")) {
            const code = o.preflight?.[install] ?? 0;
            return {
              code,
              stdout: "",
              stderr: code ? "Permission denied (publickey)." : "",
            };
          }
          return { ...ok, code: o.purge?.[install] ?? 0 };
        }
        if (cmd === "rsync") {
          o.onRsync?.(h);
          const install = /** @type {string} */ (args.at(-1)).split("@")[0];
          const result = o.rsync?.[install] ?? 0;
          if (result instanceof Error) throw result;
          return { ...ok, code: result };
        }
        expect(opts).toBeTypeOf("object");
        return ok;
      },
    },
  };
  return h;
}

/**
 * @param {string[]} argv
 * @param {ReturnType<typeof harness>} h
 */
const go = (argv, h) => deploy({ argv, cwd: project, deps: h.deps });

/** @param {ReturnType<typeof harness>} h */
const cmds = (h) => h.calls.map((c) => c[0]);
/** @param {ReturnType<typeof harness>} h */
const builtTheme = () => join(tmpDirs[0], "tree", THEME_REL);
/** @param {ReturnType<typeof harness>} h */
const errors = (h) => h.logs.filter(([l]) => l === "error").map(([, m]) => m);
/** @param {ReturnType<typeof harness>} h */
const warnings = (h) => h.logs.filter(([l]) => l === "warn").map(([, m]) => m);
/** @param {ReturnType<typeof harness>} h */
const infos = (h) => h.logs.filter(([l]) => l === "info").map(([, m]) => m);

const GIT_PREAMBLE = [
  ["git", "status", "--porcelain=v1", "--untracked-files=all", "--", "."],
  ["git", "rev-parse", "--short", "HEAD"],
  ["git", "rev-parse", "--abbrev-ref", "HEAD"],
];

/** @param {string} tmp */
const buildCalls = (tmp) => [
  ["git", "archive", "--format=tar", "-o", `${tmp}/src.tar`, "HEAD"],
  ["tar", "-xf", `${tmp}/src.tar`, "-C", `${tmp}/tree`],
  ["pnpm", "install", "--frozen-lockfile"],
  [
    "composer",
    "install",
    "--no-dev",
    "--prefer-dist",
    "--no-progress",
    "--no-interaction",
  ],
  ["pnpm", "run", "build"],
];

describe("args and help", () => {
  test("--help prints usage and loads nothing", async () => {
    const h = harness();
    expect(await go(["--help"], h)).toBe(0);
    expect(h.logs).toEqual([["info", USAGE]]);
    expect(h.loadConfigCalls).toBe(0);
    expect(h.calls).toEqual([]);
  });

  test("bad args exit 1 with usage", async () => {
    const h = harness();
    expect(await go([], h)).toBe(1);
    expect(h.logs).toEqual([["error", `Missing <target>.\n\n${USAGE}`]]);
    expect(h.loadConfigCalls).toBe(0);
  });
});

describe("--list", () => {
  test("lists every target without git, tools or network", async () => {
    const h = harness();
    expect(await go(["--list"], h)).toBe(0);
    expect(h.logs).toEqual([
      [
        "info",
        [
          `Config: ${project}/package.json`,
          "staging (confirm: false, purgeCache: true)",
          `  ${describeSite("examplestg")}`,
          `  ${describeSite("examplejpstg")}`,
          "production (confirm: true, purgeCache: true)",
          `  ${describeSite("exampleprd")}`,
        ].join("\n"),
      ],
    ]);
    expect(h.calls).toEqual([]);
    expect(h.whichCalls).toEqual([]);
    expect(h.signalHandlers).toEqual([]);
  });

  test("--list <target> --site filters", async () => {
    const h = harness({ filepath: null });
    expect(await go(["--list", "staging", "--site", "examplejpstg"], h)).toBe(
      0,
    );
    expect(h.logs).toEqual([
      [
        "info",
        [
          "Config: (none found)",
          "staging (confirm: false, purgeCache: true)",
          `  ${describeSite("examplejpstg")}`,
        ].join("\n"),
      ],
    ]);
  });

  test("--list with an unknown target is an error", async () => {
    const h = harness();
    expect(await go(["--list", "prod"], h)).toBe(1);
    expect(h.logs).toEqual([
      ["error", 'Unknown target "prod". Valid targets: staging, production'],
    ]);
  });

  test("--list reports plugin projects as unsupported", async () => {
    const h = harness({ type: "plugin" });
    expect(await go(["--list"], h)).toBe(1);
    expect(h.logs).toEqual([
      [
        "error",
        'Plugins are not supported yet: iop-deploy only deploys themes (type: "plugin" found).',
      ],
    ]);
  });
});

describe("config and layout errors", () => {
  test("a missing deploy block exits 1 before anything runs", async () => {
    const h = harness({ deploy: undefined });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual(["deploy config is missing or is not an object"]);
    expect(h.calls).toEqual([]);
    expect(h.whichCalls).toEqual([]);
  });

  test("dist outside the theme exits 1 before anything runs", async () => {
    const h = harness({ dist: "/elsewhere/dist" });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual([
      `dist (/elsewhere/dist) must be inside the theme dir (${project}/${THEME_REL})`,
    ]);
    expect(h.calls).toEqual([]);
    expect(h.whichCalls).toEqual([]);
  });

  test("an invalid composer.json exits 1", async () => {
    writeFileSync(join(project, "composer.json"), "{ nope");
    const h = harness();
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)[0]).toMatch(/JSON/);
    expect(h.calls).toEqual([]);
  });

  test("vendor-dir outside the theme names the key", async () => {
    writeFileSync(
      join(project, "composer.json"),
      JSON.stringify({ require: { php: ">=8.2" } }),
    );
    const h = harness();
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual([
      `composer.json config.vendor-dir (${project}/vendor) must be inside the theme dir (${project}/${THEME_REL})`,
    ]);
  });

  test("unknown target", async () => {
    const h = harness();
    expect(await go(["prod"], h)).toBe(1);
    expect(errors(h)).toEqual([
      'Unknown target "prod". Valid targets: staging, production',
    ]);
    expect(h.whichCalls).toEqual([]);
  });

  test("unknown --site", async () => {
    const h = harness();
    expect(await go(["staging", "--site", "exampleprd"], h)).toBe(1);
    expect(errors(h)).toEqual([
      'Unknown site "exampleprd" for target "staging". Valid sites: examplestg, examplejpstg',
    ]);
  });

  test("a bad IOP_DEPLOY_SSH_KEY", async () => {
    const h = harness({ env: { IOP_DEPLOY_SSH_KEY: "/my key" } });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual([
      "IOP_DEPLOY_SSH_KEY must be a path without whitespace, quotes or backslashes",
    ]);
  });
});

describe("local preflight", () => {
  test("checks every tool and lists the missing ones", async () => {
    const h = harness({ missingTools: ["rsync", "composer"] });
    expect(await go(["staging"], h)).toBe(1);
    expect(h.whichCalls).toEqual([
      "git",
      "tar",
      "node",
      "pnpm",
      "rsync",
      "ssh",
      "composer",
    ]);
    expect(errors(h)).toEqual([
      "Missing required commands on PATH: rsync, composer",
    ]);
    expect(h.calls).toEqual([]);
  });

  test("checks the configured composer executable", async () => {
    const h = harness({
      deploy: { ...DEPLOY, composer: ["docker", "compose", "run", "composer"] },
      missingTools: ["docker"],
    });
    expect(await go(["staging"], h)).toBe(1);
    expect(h.whichCalls.at(-1)).toBe("docker");
    expect(errors(h)).toEqual(["Missing required commands on PATH: docker"]);
  });

  test("missing pnpm-lock.yaml", async () => {
    rmSync(join(project, "pnpm-lock.yaml"));
    const h = harness();
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual([`Missing ${project}/pnpm-lock.yaml`]);
    expect(h.calls).toEqual([]);
  });

  test("missing composer.lock only warns", async () => {
    rmSync(join(project, "composer.lock"));
    const h = harness();
    expect(await go(["staging"], h)).toBe(0);
    expect(warnings(h)).toEqual([
      "No composer.lock found: Composer dependency resolution is not reproducible.",
    ]);
  });

  test("no composer.json: no composer tool check, step or vendor check", async () => {
    rmSync(join(project, "composer.json"));
    rmSync(join(project, "composer.lock"));
    const h = harness();
    expect(await go(["staging"], h)).toBe(0);
    expect(h.whichCalls).toEqual([
      "git",
      "tar",
      "node",
      "pnpm",
      "rsync",
      "ssh",
    ]);
    expect(cmds(h)).not.toContain("composer");
    expect(warnings(h)).toEqual([]);
  });

  test("a dirty tracked tree is blocked", async () => {
    const h = harness({
      gitStatus: ` M ${THEME_REL}/functions.php\n?? notes.txt\n`,
    });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual([
      `Uncommitted tracked changes (use --allow-dirty to deploy committed HEAD anyway):\n   M ${THEME_REL}/functions.php`,
    ]);
    expect(h.calls).toEqual([GIT_PREAMBLE[0]]);
  });

  test("--allow-dirty proceeds, warns and still builds HEAD", async () => {
    const h = harness({ gitStatus: ` M ${THEME_REL}/functions.php\n` });
    expect(await go(["staging", "--allow-dirty"], h)).toBe(0);
    expect(warnings(h)).toEqual([
      `--allow-dirty: these uncommitted changes will NOT be deployed (building committed HEAD):\n   M ${THEME_REL}/functions.php`,
    ]);
    expect(infos(h)[0]).toBe(
      "HEAD: abc1234 (main) + uncommitted changes NOT included",
    );
    expect(h.calls).toContainEqual(buildCalls(tmpDirs[0])[0]);
  });

  test("untracked files warn but do not block", async () => {
    const h = harness({ gitStatus: "?? notes.txt\n?? wp-content/x.php\n" });
    expect(await go(["staging"], h)).toBe(0);
    expect(warnings(h)).toEqual([
      "Untracked files will not be deployed:\n  notes.txt\n  wp-content/x.php",
    ]);
  });

  test("git status failure", async () => {
    const h = harness({ gitStatusCode: 128 });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual([
      "git status failed: fatal: not a git repository",
    ]);
  });

  test("git rev-parse failure", async () => {
    const h = harness({ revParseCode: 128 });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual(["git rev-parse failed: fatal: bad HEAD"]);
    expect(h.calls).toEqual(GIT_PREAMBLE);
  });
});

describe("network preflight", () => {
  test("a failure names the site and stops before the build", async () => {
    const h = harness({ preflight: { examplejpstg: 255 } });
    expect(await go(["staging"], h)).toBe(1);
    expect(h.calls).toEqual([
      ...GIT_PREAMBLE,
      preflightCall("examplestg"),
      preflightCall("examplejpstg"),
    ]);
    expect(errors(h)).toEqual([
      `Preflight failed for ${describeSite("examplejpstg")} (exit 255): Permission denied (publickey).`,
      "Preflight failed for: examplejpstg",
    ]);
    expect(tmpDirs).toEqual([]);
  });

  test("--no-preflight skips the ssh check", async () => {
    const h = harness({ preflight: { examplestg: 255 } });
    expect(await go(["staging", "--no-preflight"], h)).toBe(0);
    expect(h.calls.filter((c) => c.at(-1)?.startsWith("test -d"))).toEqual([]);
  });
});

describe("deploy", () => {
  test("staging: sequential sites sharing one build, exact calls and output", async () => {
    const h = harness();
    expect(await go(["staging"], h)).toBe(0);

    const tmp = tmpDirs[0];
    expect(tmpDirs).toHaveLength(1);
    expect(h.calls).toEqual([
      ...GIT_PREAMBLE,
      preflightCall("examplestg"),
      preflightCall("examplejpstg"),
      ...buildCalls(tmp),
      rsyncCall(builtTheme(), "examplestg"),
      purgeCall("examplestg"),
      rsyncCall(builtTheme(), "examplejpstg"),
      purgeCall("examplejpstg"),
    ]);
    expect(h.prompts).toEqual([]);
    expect(h.logs).toEqual([
      ["info", "HEAD: abc1234 (main)"],
      ["info", "Build: git archive"],
      ["info", "Build: tar extract"],
      ["info", "Build: pnpm install"],
      ["info", "Build: composer install"],
      ["info", "Build: pnpm run build"],
      ["info", `\nDeploying: ${describeSite("examplestg")}`],
      ["info", `\nDeploying: ${describeSite("examplejpstg")}`],
      [
        "info",
        "\nSummary (staging):\n  examplestg: ok (1.0s)\n  examplejpstg: ok (1.0s)",
      ],
    ]);
    expect(existsSync(tmp)).toBe(false);
    expect(h.signalHandlers).toHaveLength(1);
    expect(h.unsubscribed).toBe(1);
  });

  test("user excludes follow the defaults", async () => {
    const h = harness({ deploy: { ...DEPLOY, exclude: ["*.map"] } });
    expect(await go(["staging", "--site", "examplestg"], h)).toBe(0);
    expect(h.calls).toContainEqual(
      rsyncCall(builtTheme(), "examplestg", { extra: ["--exclude=*.map"] }),
    );
  });

  test("confirmation is on by default and must match the target name", async () => {
    const h = harness({ answer: " production\n" });
    expect(await go(["production"], h)).toBe(0);
    expect(h.prompts).toEqual([
      [
        'About to deploy target "production"',
        "  Revision: abc1234 (main)",
        `  ${describeSite("exampleprd")}`,
        'Type "production" to continue: ',
      ].join("\n"),
    ]);
    // The prompt comes after the build and before the first rsync
    expect(cmds(h).slice(-2)).toEqual(["rsync", "ssh"]);
  });

  test("a mistyped confirmation aborts, deploys nothing and removes the build", async () => {
    const h = harness({ answer: "prod" });
    expect(await go(["production"], h)).toBe(1);
    expect(errors(h)).toEqual([
      "Confirmation did not match. Aborted; nothing deployed.",
    ]);
    expect(cmds(h)).not.toContain("rsync");
    expect(h.prompts).toHaveLength(1);
    expect(existsSync(tmpDirs[0])).toBe(false);
  });

  test("non-TTY without --yes fails before any command, check or build", async () => {
    const h = harness({ isTTY: false });
    expect(await go(["production"], h)).toBe(1);
    expect(h.logs).toEqual([
      [
        "error",
        'Target "production" requires confirmation, but stdin is not a TTY. Re-run with --yes.',
      ],
    ]);
    expect(h.calls).toEqual([]);
    expect(h.whichCalls).toEqual([]);
    expect(h.prompts).toEqual([]);
    expect(h.signalHandlers).toEqual([]);
    expect(tmpDirs).toEqual([]);
  });

  test("non-TTY early failure also applies with --skip-build", async () => {
    const h = harness({ isTTY: false });
    expect(await go(["production", "--skip-build"], h)).toBe(1);
    expect(errors(h)).toEqual([
      'Target "production" requires confirmation, but stdin is not a TTY. Re-run with --yes.',
    ]);
    expect(h.calls).toEqual([]);
    expect(h.whichCalls).toEqual([]);
  });

  test("non-TTY is fine when the target has confirm: false", async () => {
    const h = harness({ isTTY: false });
    expect(await go(["staging"], h)).toBe(0);
    expect(h.prompts).toEqual([]);
    expect(cmds(h).filter((c) => c === "rsync")).toHaveLength(2);
  });

  test("--yes skips the prompt", async () => {
    const h = harness({ isTTY: false });
    expect(await go(["production", "--yes"], h)).toBe(0);
    expect(h.prompts).toEqual([]);
    expect(h.calls.at(-2)).toEqual(rsyncCall(builtTheme(), "exampleprd"));
    expect(h.calls.at(-1)).toEqual(purgeCall("exampleprd"));
  });

  test("dry-run: no prompt, rsync --dry-run, no purge", async () => {
    const h = harness({ isTTY: false });
    expect(await go(["production", "-n"], h)).toBe(0);
    expect(h.prompts).toEqual([]);
    expect(h.calls.at(-1)).toEqual(
      rsyncCall(builtTheme(), "exampleprd", { dryRun: true }),
    );
    expect(cmds(h).filter((c) => c === "rsync")).toHaveLength(1);
    expect(h.logs.slice(-2)).toEqual([
      ["info", `\nDry run: ${describeSite("exampleprd")}`],
      ["info", "\nSummary (production):\n  exampleprd: dry-run (1.0s)"],
    ]);
    expect(existsSync(tmpDirs[0])).toBe(false);
  });

  test("purgeCache: false skips the purge", async () => {
    const h = harness({
      deploy: {
        targets: {
          staging: { sites: ["examplestg"], confirm: false, purgeCache: false },
        },
      },
    });
    expect(await go(["staging"], h)).toBe(0);
    expect(h.calls.at(-1)).toEqual(rsyncCall(builtTheme(), "examplestg"));
  });

  test("a failed site does not stop the others; exit 1, build kept, rerun hint", async () => {
    const h = harness({ rsync: { examplestg: 23 } });
    expect(await go(["staging"], h)).toBe(1);
    const tmp = tmpDirs[0];
    expect(h.calls.slice(-3)).toEqual([
      rsyncCall(builtTheme(), "examplestg"),
      rsyncCall(builtTheme(), "examplejpstg"),
      purgeCall("examplejpstg"),
    ]);
    expect(h.logs.slice(-5)).toEqual([
      ["error", "rsync to examplestg failed (exit 23)"],
      ["info", `\nDeploying: ${describeSite("examplejpstg")}`],
      [
        "info",
        "\nSummary (staging):\n  examplestg: failed (1.0s)\n  examplejpstg: ok (1.0s)",
      ],
      ["warn", `Build kept at ${tmp}`],
      [
        "error",
        "Rerun the failed sites with: iop-deploy staging --site examplestg",
      ],
    ]);
    expect(existsSync(tmp)).toBe(true);
  });

  test("--fail-fast stops after the first failure", async () => {
    const h = harness({ rsync: { examplestg: 12 } });
    expect(await go(["staging", "--fail-fast"], h)).toBe(1);
    expect(cmds(h).filter((c) => c === "rsync")).toHaveLength(1);
    expect(infos(h).at(-1)).toBe(
      "\nSummary (staging):\n  examplestg: failed (1.0s)\n  examplejpstg: skipped (fail-fast) (0.0s)",
    );
    expect(errors(h).at(-1)).toBe(
      "Rerun the failed sites with: iop-deploy staging --site examplestg --site examplejpstg",
    );
  });

  test("a purge failure is 'deployed, cache NOT purged' and exits 1", async () => {
    const h = harness({ purge: { examplejpstg: 1 } });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)).toEqual([
      "Cache purge on examplejpstg failed (exit 1)",
      "Rerun the failed sites with: iop-deploy staging --site examplejpstg",
    ]);
    expect(infos(h).at(-1)).toBe(
      "\nSummary (staging):\n  examplestg: ok (1.0s)\n  examplejpstg: deployed, cache NOT purged (1.0s)",
    );
    expect(existsSync(tmpDirs[0])).toBe(true);
  });

  test("a thrown runner error fails just that site", async () => {
    const h = harness({
      rsync: { examplestg: new CommandNotFoundError("rsync") },
    });
    expect(await go(["staging"], h)).toBe(1);
    expect(errors(h)[0]).toBe("examplestg: Command not found: rsync");
    expect(infos(h).at(-1)).toBe(
      "\nSummary (staging):\n  examplestg: failed (1.0s)\n  examplejpstg: ok (1.0s)",
    );
  });

  test("--keep-build keeps the build after success", async () => {
    const h = harness();
    expect(await go(["staging", "--keep-build"], h)).toBe(0);
    expect(warnings(h)).toEqual([`Build kept at ${tmpDirs[0]}`]);
    expect(existsSync(tmpDirs[0])).toBe(true);
  });

  test("a build failure keeps the temp dir and stops", async () => {
    const h = harness({ failBuildStep: "pnpm run" });
    expect(await go(["staging"], h)).toBe(1);
    expect(h.logs.slice(-2)).toEqual([
      ["error", "Build step failed: pnpm run build (exit 2)"],
      ["warn", `Build kept at ${tmpDirs[0]}`],
    ]);
    expect(cmds(h)).not.toContain("rsync");
    expect(existsSync(tmpDirs[0])).toBe(true);
    expect(h.unsubscribed).toBe(1);
  });

  test("a mkdtemp failure has no build to keep", async () => {
    const h = harness();
    h.deps.fs = {
      mkdtemp: async () => {
        throw new Error("EACCES: permission denied, mkdtemp");
      },
    };
    expect(await go(["staging"], h)).toBe(1);
    expect(h.logs.at(-1)).toEqual([
      "error",
      "EACCES: permission denied, mkdtemp",
    ]);
  });

  test("a sanity failure keeps the temp dir and stops before rsync", async () => {
    rmSync(join(project, THEME_REL, "style.css"));
    const h = harness();
    expect(await go(["staging"], h)).toBe(1);
    expect(h.logs.slice(-2)).toEqual([
      ["error", `Sanity check failed:\n  - missing ${builtTheme()}/style.css`],
      ["warn", `Build kept at ${tmpDirs[0]}`],
    ]);
    expect(cmds(h)).not.toContain("rsync");
  });

  test("SIGINT/SIGTERM cleanup removes the build", async () => {
    const h = harness({
      deploy: {
        targets: { staging: { sites: ["examplestg"], confirm: false } },
      },
      onRsync: (hh) => {
        expect(existsSync(tmpDirs[0])).toBe(true);
        hh.signalHandlers[0]();
      },
    });
    await go(["staging"], h);
    expect(existsSync(tmpDirs[0])).toBe(false);
  });

  test("SIGINT/SIGTERM cleanup respects --keep-build", async () => {
    const h = harness({
      deploy: {
        targets: { staging: { sites: ["examplestg"], confirm: false } },
      },
      onRsync: (hh) => hh.signalHandlers[0](),
    });
    await go(["staging", "--keep-build"], h);
    expect(existsSync(tmpDirs[0])).toBe(true);
  });
});

describe("--skip-build", () => {
  test("warns, checks only rsync and ssh, deploys the working tree", async () => {
    const h = harness({ isTTY: false });
    const theme = join(project, THEME_REL);
    rmSync(join(project, "pnpm-lock.yaml"));
    expect(await go(["production", "--skip-build", "--yes"], h)).toBe(0);
    expect(h.whichCalls).toEqual(["rsync", "ssh"]);
    expect(h.calls).toEqual([
      preflightCall("exampleprd"),
      rsyncCall(theme, "exampleprd"),
      purgeCall("exampleprd"),
    ]);
    expect(warnings(h)).toEqual([
      `--skip-build: deploying the working tree as-is from ${theme}. Dev vendor/ or a stale dist/ may ship.`,
    ]);
    expect(tmpDirs).toEqual([]);
  });

  test("the prompt shows the skip-build state", async () => {
    const h = harness({ answer: "production" });
    expect(await go(["production", "--skip-build"], h)).toBe(0);
    expect(h.prompts[0].split("\n")[1]).toBe(
      "  Revision: working tree (--skip-build)",
    );
  });

  test("sanity checks still apply", async () => {
    rmSync(join(project, THEME_REL, "dist", "main.js"));
    const h = harness();
    expect(await go(["staging", "--skip-build"], h)).toBe(1);
    expect(errors(h)).toEqual([
      `Sanity check failed:\n  - dist dir ${project}/${THEME_REL}/dist is empty`,
    ]);
    expect(cmds(h)).not.toContain("rsync");
  });
});

test("uses process.env, Date.now and a no-op signal hook by default", async () => {
  const h = harness();
  delete h.deps.env;
  delete h.deps.now;
  delete h.deps.onSignal;
  const saved = process.env.IOP_DEPLOY_SSH_KEY;
  delete process.env.IOP_DEPLOY_SSH_KEY;
  try {
    expect(await go(["staging"], h)).toBe(0);
    expect(infos(h).at(-1)).toMatch(
      /^\nSummary \(staging\):\n {2}examplestg: ok \(\d+\.\ds\)\n {2}examplejpstg: ok \(\d+\.\ds\)$/,
    );
  } finally {
    if (saved !== undefined) process.env.IOP_DEPLOY_SSH_KEY = saved;
  }
});
