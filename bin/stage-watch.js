#!/usr/bin/env node
// @ts-check

// Re-run `pnpm push:stage` whenever theme files change. Staging only.
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import path from "node:path";

const name = process.env.npm_package_name;
if (!name) {
  console.error("iop-stage-watch: run this with `pnpm push:stage:watch`");
  process.exit(1);
}
const themeDir = path.join("wp-content/themes", name);
const IGNORE = new Set(["dist", "vendor", "node_modules"]);

let timer;
let running = false;
let pending = false;

function run() {
  if (running) {
    pending = true;
    return;
  }
  running = true;
  pending = false;
  console.log(`[push:stage:watch] ${new Date().toLocaleTimeString()} pnpm push:stage`);
  spawn("pnpm", ["push:stage"], { stdio: "inherit" })
    .on("error", (err) => console.error(`[push:stage:watch] ${err.message}`))
    .on("close", (code) => {
      if (code) console.log(`[push:stage:watch] pnpm push:stage exited with code ${code}`);
      running = false;
      if (pending) run();
    });
}

watch(themeDir, { recursive: true }, (_event, file) => {
  const parts = String(file ?? "").split(/[\\/]/);
  if (parts.some((p) => IGNORE.has(p) || p.startsWith("."))) return;
  clearTimeout(timer);
  timer = setTimeout(run, 750);
});

process.on("SIGINT", () => process.exit(0));
console.log(`[push:stage:watch] watching ${themeDir}`);
run();
