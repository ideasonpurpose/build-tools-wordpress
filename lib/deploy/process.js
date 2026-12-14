// @ts-check

import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { delimiter, join } from "node:path";

const { signals } = osConstants;

/**
 * @typedef {Object} RunOptions
 * @property {string} [cwd]
 * @property {NodeJS.ProcessEnv} [env]
 * @property {boolean} [capture] - Capture stdout/stderr instead of inheriting them
 *
 * @typedef {Object} RunResult
 * @property {number} code
 * @property {string} stdout
 * @property {string} stderr
 *
 * @typedef {(cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>} RunFn
 */

export class CommandNotFoundError extends Error {
  /** @param {string} cmd */
  constructor(cmd) {
    super(`Command not found: ${cmd}`);
    this.name = "CommandNotFoundError";
    this.cmd = cmd;
  }
}

/** @type {Set<import("node:child_process").ChildProcess>} */
const children = new Set();

/**
 * Spawn a command without a shell. Resolves with the exit code (a signal
 * exit maps to 128 + the signal number). Rejects with
 * CommandNotFoundError when the executable is missing.
 *
 * @type {RunFn}
 */
export function run(cmd, args, { cwd, env, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    children.add(child);

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", (err) => {
      children.delete(child);
      if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") {
        reject(new CommandNotFoundError(cmd));
      } else {
        reject(err);
      }
    });

    child.on("close", (code, signal) => {
      children.delete(child);
      resolve({
        code: signal ? 128 + signals[signal] : /** @type {number} */ (code),
        stdout,
        stderr,
      });
    });
  });
}

/**
 * Kill every child spawned by run() that is still running.
 *
 * @param {NodeJS.Signals} [signal]
 * @returns {number} How many children were signalled
 */
export function killChildren(signal = "SIGTERM") {
  let count = 0;
  for (const child of children) {
    child.kill(signal);
    count += 1;
  }
  return count;
}

/**
 * True when `cmd` resolves to an executable file on PATH.
 *
 * @param {string} cmd
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function which(cmd, env = process.env) {
  const candidates = cmd.includes("/")
    ? [cmd]
    : (env.PATH ?? "")
        .split(delimiter)
        .filter(Boolean)
        .map((dir) => join(dir, cmd));

  return candidates.some((file) => {
    try {
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  });
}
