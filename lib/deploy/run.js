// @ts-check

import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { parseDeployArgs, USAGE } from "./args.js";
import { BuildError, buildInTemp, sanityCheck, themeLayout } from "./build.js";
import { resolveDeployConfig, selectTarget } from "./config.js";
import { DEFAULT_EXCLUDES } from "./excludes.js";
import { preflightArgs, purgeArgs, rsyncArgs, sshArgs } from "./ssh.js";

/**
 * @typedef {import("./config.js").DeploySite} DeploySite
 * @typedef {import("./config.js").DeployTarget} DeployTarget
 * @typedef {import("./process.js").RunFn} RunFn
 *
 * @typedef {Object} DeployLog
 * @property {(msg: string) => void} info
 * @property {(msg: string) => void} warn
 * @property {(msg: string) => void} error
 *
 * @typedef {Object} LoadedConfig
 * @property {string|null} filepath - Config file found by cosmiconfig, if any
 * @property {Record<string, any>} config - Resolved buildConfig() output (src, dist, type, deploy, ...)
 *
 * @typedef {Object} DeployDeps
 * @property {RunFn} run
 * @property {(cmd: string) => boolean} which
 * @property {(prompt: string) => Promise<string>} confirm - Shows the prompt (on stderr) and returns the typed answer
 * @property {boolean} isTTY - Whether stdin is interactive
 * @property {DeployLog} log
 * @property {(cwd: string) => Promise<LoadedConfig>} loadConfig
 * @property {NodeJS.ProcessEnv} [env]
 * @property {() => number} [now]
 * @property {(handler: () => void) => () => void} [onSignal] - Registers a SIGINT/SIGTERM cleanup handler; returns an unsubscribe function
 * @property {{ mkdtemp?: (prefix: string) => Promise<string>, mkdir?: (dir: string, opts: { recursive: true }) => Promise<unknown>, rmSync?: (path: string, opts: { recursive: true, force: true }) => void }} [fs]
 *
 * @typedef {"ok"|"dry-run"|"failed"|"deployed, cache NOT purged"|"skipped (fail-fast)"} SiteStatus
 */

/** @param {DeploySite} s */
const describeSite = (s) => `${s.install} → ${s.user}@${s.host}:${s.path}`;

/** @param {number} ms */
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

/**
 * Run iop-deploy. Returns the process exit code.
 *
 * @param {{ argv: string[], cwd: string, deps: DeployDeps }} opts
 * @returns {Promise<number>}
 */
export async function deploy({ argv, cwd, deps }) {
  const { run, which, confirm, isTTY, log, loadConfig } = deps;
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;
  const onSignal = deps.onSignal ?? (() => () => {});
  const rm = deps.fs?.rmSync ?? rmSync;

  /** @param {string} msg */
  const fail = (msg) => {
    log.error(msg);
    return 1;
  };

  // 1. Args
  /** @type {import("./args.js").DeployArgs} */
  let args;
  try {
    args = parseDeployArgs(argv);
  } catch (err) {
    return fail(`${/** @type {Error} */ (err).message}\n\n${USAGE}`);
  }
  if (args.help) {
    log.info(USAGE);
    return 0;
  }

  // 2. Config
  /** @type {string} */
  let projectDir;
  /** @type {ReturnType<typeof themeLayout>} */
  let layout;
  /** @type {import("./config.js").DeployConfig} */
  let cfg;
  /** @type {boolean} */
  let hasComposerJson;
  /** @type {string|null} */
  let configPath;
  try {
    const loaded = await loadConfig(cwd);
    configPath = loaded.filepath;
    const { config } = loaded;
    projectDir = configPath ? dirname(configPath) : cwd;
    const themeDirName = basename(dirname(config.src));

    cfg = resolveDeployConfig(config, { themeDirName, type: config.type });

    if (args.list) {
      const names = args.target ? [args.target] : Object.keys(cfg.targets);
      const lines = [`Config: ${configPath ?? "(none found)"}`];
      for (const name of names) {
        const target = selectTarget(cfg, name, { sites: args.sites });
        lines.push(
          `${name} (confirm: ${target.confirm}, purgeCache: ${target.purgeCache})`,
        );
        for (const site of target.sites) {
          lines.push(`  ${describeSite(site)}`);
        }
      }
      log.info(lines.join("\n"));
      return 0;
    }

    const composerJsonPath = join(projectDir, "composer.json");
    hasComposerJson = existsSync(composerJsonPath);
    const composerJson = hasComposerJson
      ? JSON.parse(readFileSync(composerJsonPath, "utf8"))
      : null;
    layout = themeLayout({
      projectDir,
      src: config.src,
      dist: config.dist,
      composerJson,
    });
  } catch (err) {
    return fail(/** @type {Error} */ (err).message);
  }

  /** @type {DeployTarget} */
  let target;
  /** @type {string[]} */
  let ssh;
  try {
    target = selectTarget(cfg, /** @type {string} */ (args.target), {
      sites: args.sites,
    });
    ssh = sshArgs(env);
  } catch (err) {
    return fail(/** @type {Error} */ (err).message);
  }

  // A confirmation that can't be answered fails before any work is done
  const needsConfirm = target.confirm && !args.yes && !args.dryRun;
  if (needsConfirm && !isTTY) {
    return fail(
      `Target "${target.name}" requires confirmation, but stdin is not a TTY. Re-run with --yes.`,
    );
  }

  // 3. Local preflight
  const tools = args.skipBuild
    ? ["rsync", "ssh"]
    : [
        "git",
        "tar",
        "node",
        "pnpm",
        "rsync",
        "ssh",
        ...(hasComposerJson ? [cfg.composer[0]] : []),
      ];
  const missing = tools.filter((tool) => !which(tool));
  if (missing.length) {
    return fail(`Missing required commands on PATH: ${missing.join(", ")}`);
  }

  let revision = "working tree (--skip-build)";
  let dirty = false;

  if (args.skipBuild) {
    log.warn(
      `--skip-build: deploying the working tree as-is from ${layout.themeDir}. Dev vendor/ or a stale dist/ may ship.`,
    );
  } else {
    if (!existsSync(join(projectDir, "pnpm-lock.yaml"))) {
      return fail(`Missing ${join(projectDir, "pnpm-lock.yaml")}`);
    }
    if (hasComposerJson && !existsSync(join(projectDir, "composer.lock"))) {
      log.warn(
        "No composer.lock found: Composer dependency resolution is not reproducible.",
      );
    }

    const status = await run(
      "git",
      ["status", "--porcelain=v1", "--untracked-files=all", "--", "."],
      { cwd: projectDir, capture: true },
    );
    if (status.code !== 0) {
      return fail(`git status failed: ${status.stderr.trim()}`);
    }
    const lines = status.stdout.split("\n").filter(Boolean);
    const untracked = lines.filter((l) => l.startsWith("?? "));
    const tracked = lines.filter((l) => !l.startsWith("?? "));

    if (tracked.length) {
      dirty = true;
      const list = tracked.map((l) => `  ${l}`).join("\n");
      if (!args.allowDirty) {
        return fail(
          `Uncommitted tracked changes (use --allow-dirty to deploy committed HEAD anyway):\n${list}`,
        );
      }
      log.warn(
        `--allow-dirty: these uncommitted changes will NOT be deployed (building committed HEAD):\n${list}`,
      );
    }
    if (untracked.length) {
      log.warn(
        `Untracked files will not be deployed:\n${untracked.map((l) => `  ${l.slice(3)}`).join("\n")}`,
      );
    }

    const sha = await run("git", ["rev-parse", "--short", "HEAD"], {
      cwd: projectDir,
      capture: true,
    });
    const branch = await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: projectDir,
      capture: true,
    });
    if (sha.code !== 0) {
      return fail(`git rev-parse failed: ${sha.stderr.trim()}`);
    }
    revision = `${sha.stdout.trim()} (${branch.stdout.trim()})${dirty ? " + uncommitted changes NOT included" : ""}`;
    log.info(`HEAD: ${revision}`);
  }

  // 4. Network preflight
  if (args.preflight) {
    const failed = [];
    for (const site of target.sites) {
      const [cmd, ...rest] = preflightArgs(site, layout.themeDirName, ssh);
      const result = await run(cmd, rest, { capture: true });
      if (result.code !== 0) {
        failed.push(site.install);
        log.error(
          `Preflight failed for ${describeSite(site)} (exit ${result.code}): ${result.stderr.trim()}`,
        );
      }
    }
    if (failed.length) {
      return fail(`Preflight failed for: ${failed.join(", ")}`);
    }
  }

  // 5. Build
  /** @type {string|undefined} */
  let tmpDir;
  let themeDir = layout.themeDir;

  const removeBuild = () => {
    if (tmpDir && !args.keepBuild) {
      rm(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  };
  const keepBuild = () => {
    if (tmpDir) log.warn(`Build kept at ${tmpDir}`);
  };
  const unsubscribe = onSignal(removeBuild);

  try {
    if (!args.skipBuild) {
      try {
        const built = await buildInTemp({
          projectDir,
          themeRel: layout.themeRel,
          run,
          composer: hasComposerJson ? cfg.composer : null,
          env,
          mkdtemp: deps.fs?.mkdtemp ?? mkdtemp,
          mkdir: deps.fs?.mkdir ?? mkdir,
          log: log.info,
        });
        tmpDir = built.tmpDir;
        themeDir = built.themeDir;
      } catch (err) {
        if (err instanceof BuildError) tmpDir = err.tmpDir;
        log.error(/** @type {Error} */ (err).message);
        keepBuild();
        return 1;
      }
    }

    // 6. Sanity checks
    try {
      sanityCheck(themeDir, layout);
    } catch (err) {
      log.error(/** @type {Error} */ (err).message);
      keepBuild();
      return 1;
    }

    // 7. Confirm
    if (needsConfirm) {
      const prompt = [
        `About to deploy target "${target.name}"`,
        `  Revision: ${revision}`,
        ...target.sites.map((s) => `  ${describeSite(s)}`),
        `Type "${target.name}" to continue: `,
      ].join("\n");
      const answer = await confirm(prompt);
      if (answer.trim() !== target.name) {
        removeBuild();
        return fail("Confirmation did not match. Aborted; nothing deployed.");
      }
    }

    // 8. Deploy each site
    const excludes = [...DEFAULT_EXCLUDES, ...cfg.exclude];
    /** @type {Array<{ site: DeploySite, status: SiteStatus, ms: number }>} */
    const results = [];

    for (const site of target.sites) {
      if (args.failFast && results.some((r) => !isSuccess(r.status))) {
        results.push({ site, status: "skipped (fail-fast)", ms: 0 });
        continue;
      }
      const start = now();
      log.info(
        `\n${args.dryRun ? "Dry run" : "Deploying"}: ${describeSite(site)}`,
      );

      /** @type {SiteStatus} */
      let status;
      try {
        const [cmd, ...rest] = rsyncArgs({
          src: themeDir,
          site,
          dryRun: args.dryRun,
          excludes,
          ssh,
        });
        const rsync = await run(cmd, rest);
        if (rsync.code !== 0) {
          log.error(`rsync to ${site.install} failed (exit ${rsync.code})`);
          status = "failed";
        } else if (args.dryRun) {
          status = "dry-run";
        } else if (target.purgeCache) {
          const [pcmd, ...prest] = purgeArgs(site, layout.themeDirName, ssh);
          const purge = await run(pcmd, prest);
          if (purge.code !== 0) {
            log.error(
              `Cache purge on ${site.install} failed (exit ${purge.code})`,
            );
            status = "deployed, cache NOT purged";
          } else {
            status = "ok";
          }
        } else {
          status = "ok";
        }
      } catch (err) {
        log.error(`${site.install}: ${/** @type {Error} */ (err).message}`);
        status = "failed";
      }
      results.push({ site, status, ms: now() - start });
    }

    // 9. Summary
    const summary = results.map(
      (r) => `  ${r.site.install}: ${r.status} (${seconds(r.ms)})`,
    );
    log.info(`\nSummary (${target.name}):\n${summary.join("\n")}`);

    const failed = results.filter((r) => !isSuccess(r.status));
    if (failed.length) {
      keepBuild();
      const rerun = failed.map((r) => `--site ${r.site.install}`).join(" ");
      log.error(
        `Rerun the failed sites with: iop-deploy ${target.name} ${rerun}`,
      );
      return 1;
    }

    if (args.keepBuild) {
      keepBuild();
    } else {
      removeBuild();
    }
    return 0;
  } finally {
    unsubscribe();
  }
}

/** @param {SiteStatus} status */
const isSuccess = (status) => status === "ok" || status === "dry-run";
