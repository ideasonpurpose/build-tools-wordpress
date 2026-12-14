#! /usr/bin/env node
// @ts-check

import { stderr, stdin } from "node:process";
import { createInterface } from "node:readline/promises";

import chalk from "chalk";
import { cosmiconfig } from "cosmiconfig";

import { killChildren, run, which } from "../lib/deploy/process.js";
import { deploy } from "../lib/deploy/run.js";

/**
 * Wiring only: real process runner, prompt, logging and config loading.
 * All behavior lives in lib/deploy/run.js.
 */

/** @param {string} cwd */
async function loadConfig(cwd) {
  // buildConfig reads package.json from process.cwd() at import time
  const { buildConfig } = await import("../lib/buildConfig.js");
  const configFile = await cosmiconfig("ideasonpurpose").search(cwd);
  const config = await buildConfig(configFile);
  return { filepath: configFile?.filepath ?? null, config };
}

/** @param {string} prompt */
async function confirm(prompt) {
  const rl = createInterface({ input: stdin, output: stderr });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

/** @param {() => void} handler */
function onSignal(handler) {
  /** @param {NodeJS.Signals} signal */
  const listener = (signal) => {
    killChildren(signal);
    handler();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", listener);
  process.on("SIGTERM", listener);
  return () => {
    process.off("SIGINT", listener);
    process.off("SIGTERM", listener);
  };
}

process.exitCode = await deploy({
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  deps: {
    run,
    which: (cmd) => which(cmd),
    confirm,
    isTTY: Boolean(stdin.isTTY),
    log: {
      info: (msg) => console.log(msg),
      warn: (msg) => console.error(chalk.yellow(msg)),
      error: (msg) => console.error(chalk.red(msg)),
    },
    loadConfig,
    onSignal,
  },
});
