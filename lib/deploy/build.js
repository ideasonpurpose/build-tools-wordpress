// @ts-check

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir as fsMkdir, mkdtemp as fsMkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";

/**
 * @typedef {import("./process.js").RunFn} RunFn
 *
 * @typedef {Object} ThemeLayout
 * @property {string} themeDir - Absolute theme dir in the checkout
 * @property {string} themeRel - Theme dir relative to the project dir ("" when they match)
 * @property {string} themeDirName - Theme folder name
 * @property {string} distRel - dist relative to the theme dir
 * @property {string|null} vendorRel - Composer vendor dir relative to the theme dir, or null when nothing is required
 */

/**
 * Error from buildInTemp. `tmpDir` is set when the temp dir was created.
 */
export class BuildError extends Error {
  /**
   * @param {string} message
   * @param {string} [tmpDir]
   */
  constructor(message, tmpDir) {
    super(message);
    this.name = "BuildError";
    this.tmpDir = tmpDir;
  }
}

/**
 * True when `child` is `parent` or inside it.
 *
 * @param {string} rel - relative(parent, child)
 */
const isInside = (rel) =>
  rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);

/**
 * Work out where the theme, dist and composer vendor dirs live, relative
 * to the theme dir, from the original checkout's paths.
 *
 * @param {{ projectDir: string, src: string, dist: string, composerJson?: Record<string, any>|null }} opts
 * @returns {ThemeLayout}
 */
export function themeLayout({ projectDir, src, dist, composerJson = null }) {
  const themeDir = dirname(src);
  const themeRel = relative(projectDir, themeDir);
  if (!isInside(themeRel)) {
    throw new Error(
      `The theme dir (${themeDir}) must be inside the project dir (${projectDir})`,
    );
  }

  const distRel = relative(themeDir, dist);
  if (distRel === "" || !isInside(distRel)) {
    throw new Error(
      `dist (${dist}) must be inside the theme dir (${themeDir})`,
    );
  }

  /** @type {string|null} */
  let vendorRel = null;
  const require = composerJson?.require;
  if (require && typeof require === "object" && Object.keys(require).length) {
    const vendorDir = resolve(
      projectDir,
      composerJson?.config?.["vendor-dir"] ?? "vendor",
    );
    vendorRel = relative(themeDir, vendorDir);
    if (vendorRel === "" || !isInside(vendorRel)) {
      throw new Error(
        `composer.json config.vendor-dir (${vendorDir}) must be inside the theme dir (${themeDir})`,
      );
    }
  }

  return {
    themeDir,
    themeRel,
    themeDirName: basename(themeDir),
    distRel,
    vendorRel,
  };
}

/**
 * Copy of `env` without NODE_ENV, so installs keep devDependencies.
 *
 * @param {NodeJS.ProcessEnv} env
 */
function withoutNodeEnv(env) {
  const copy = { ...env };
  delete copy.NODE_ENV;
  return copy;
}

/**
 * Build a clean copy of committed HEAD in a temp dir.
 *
 * @param {Object} opts
 * @param {string} opts.projectDir - Dir with package.json (git archive runs here)
 * @param {string} opts.themeRel - Theme dir relative to projectDir
 * @param {RunFn} opts.run
 * @param {string[]|null} opts.composer - Composer argv, or null to skip the composer step
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {(prefix: string) => Promise<string>} [opts.mkdtemp]
 * @param {(dir: string, opts: { recursive: true }) => Promise<unknown>} [opts.mkdir]
 * @param {(msg: string) => void} [opts.log]
 * @returns {Promise<{ tmpDir: string, themeDir: string }>}
 */
export async function buildInTemp({
  projectDir,
  themeRel,
  run,
  composer,
  env = process.env,
  mkdtemp = fsMkdtemp,
  mkdir = fsMkdir,
  log = () => {},
}) {
  const tmpDir = await mkdtemp(join(tmpdir(), "iop-deploy-"));
  const tar = join(tmpDir, "src.tar");
  const tree = join(tmpDir, "tree");
  const installEnv = withoutNodeEnv(env);

  /** @type {Array<{ label: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv }>} */
  const steps = [
    {
      label: "git archive",
      cmd: "git",
      args: ["archive", "--format=tar", "-o", tar, "HEAD"],
      cwd: projectDir,
      env,
    },
    {
      label: "tar extract",
      cmd: "tar",
      args: ["-xf", tar, "-C", tree],
      cwd: tmpDir,
      env,
    },
    {
      label: "pnpm install",
      cmd: "pnpm",
      args: ["install", "--frozen-lockfile"],
      cwd: tree,
      env: installEnv,
    },
  ];
  if (composer) {
    steps.push({
      label: "composer install",
      cmd: composer[0],
      args: [
        ...composer.slice(1),
        "install",
        "--no-dev",
        "--prefer-dist",
        "--no-progress",
        "--no-interaction",
      ],
      cwd: tree,
      env: installEnv,
    });
  }
  steps.push({
    label: "pnpm run build",
    cmd: "pnpm",
    args: ["run", "build"],
    cwd: tree,
    env: { ...env, CI: "true" },
  });

  try {
    await mkdir(tree, { recursive: true });
    for (const step of steps) {
      log(`Build: ${step.label}`);
      const { code } = await run(step.cmd, step.args, {
        cwd: step.cwd,
        env: step.env,
      });
      if (code !== 0) {
        throw new Error(`Build step failed: ${step.label} (exit ${code})`);
      }
    }
  } catch (err) {
    throw new BuildError(/** @type {Error} */ (err).message, tmpDir);
  }

  return { tmpDir, themeDir: join(tree, themeRel) };
}

/**
 * Check the theme dir about to be deployed. Throws listing every problem.
 *
 * @param {string} themeDir
 * @param {{ distRel: string, vendorRel: string|null }} layout
 */
export function sanityCheck(themeDir, { distRel, vendorRel }) {
  const problems = [];

  const styleCss = join(themeDir, "style.css");
  if (!existsSync(styleCss)) {
    problems.push(`missing ${styleCss}`);
  } else if (
    !/^[\s/*#@]*Theme Name\s*:/im.test(readFileSync(styleCss, "utf8"))
  ) {
    problems.push(`${styleCss} has no "Theme Name:" header`);
  }

  const distDir = join(themeDir, distRel);
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    problems.push(`missing dist dir ${distDir}`);
  } else if (!readdirSync(distDir).length) {
    problems.push(`dist dir ${distDir} is empty`);
  }

  if (vendorRel !== null) {
    const autoload = join(themeDir, vendorRel, "autoload.php");
    if (!existsSync(autoload)) {
      problems.push(`missing ${autoload} (composer.json has requirements)`);
    }
  }

  if (problems.length) {
    throw new Error(`Sanity check failed:\n  - ${problems.join("\n  - ")}`);
  }
}
