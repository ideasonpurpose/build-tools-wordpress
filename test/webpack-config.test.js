// @ts-check

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import webpack from "webpack";

const repoRoot = process.cwd();
const originalNodeEnv = process.env.NODE_ENV;

/** @type {string} */
let projectDir;

beforeEach(() => {
  projectDir = realpathSync(
    mkdtempSync(path.join(tmpdir(), "btw-webpack-test-")),
  );
  const themeSrc = path.join(projectDir, "wp-content/themes/test-theme/src");
  mkdirSync(path.join(themeSrc, "js"), { recursive: true });
  writeFileSync(
    path.join(projectDir, "package.json"),
    JSON.stringify({ name: "test-theme", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    path.join(projectDir, "ideasonpurpose.config.js"),
    `export default {
      src: "./wp-content/themes/test-theme/src",
      dist: "./wp-content/themes/test-theme/dist",
      entry: ["./js/main.js"],
      publicPath: "/wp-content/themes/test-theme/dist/",
    };\n`,
  );
  writeFileSync(path.join(themeSrc, "js/main.js"), 'console.log("hello");\n');
});

afterEach(() => {
  process.chdir(repoRoot);
  if (originalNodeEnv === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = originalNodeEnv;
  }
  vi.resetModules();
  rmSync(projectDir, { recursive: true, force: true });
});

test("BundleAnalyzerPlugin writes report in the consuming project directory", async () => {
  process.chdir(projectDir);
  process.env.NODE_ENV = "production";
  vi.resetModules();

  const { default: webpackConfig } = await import(
    "../config/webpack.config.js"
  );
  const config = await webpackConfig({});

  const analyzerPlugin =
    /** @type {{ opts?: { reportFilename?: string } } | undefined} */ (
      config.plugins.find(
        (plugin) => plugin?.constructor?.name === "BundleAnalyzerPlugin",
      )
    );
  expect(analyzerPlugin).toBeDefined();

  const expectedReport = path.resolve(projectDir, "webpack/stats/index.html");
  expect(analyzerPlugin?.opts?.reportFilename).toBe(expectedReport);
  expect(analyzerPlugin?.opts?.reportFilename).not.toContain("node_modules");

  await new Promise((resolve, reject) => {
    const webpackOptions = /** @type {import("webpack").Configuration} */ (
      /** @type {unknown} */ (config)
    );
    webpack(webpackOptions, (err, stats) => {
      if (err) return reject(err);
      if (stats?.hasErrors()) {
        return reject(new Error(stats.toString("errors-only")));
      }
      resolve(stats);
    });
  });

  expect(existsSync(expectedReport)).toBe(true);
  expect(
    existsSync(path.join(repoRoot, "config/webpack/stats/index.html")),
  ).toBe(false);
});
