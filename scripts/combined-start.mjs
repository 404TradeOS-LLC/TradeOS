// Render staging: single free web service runs API (internal :4000) + Next web ($PORT).
// Web proxies to API via BACKEND_API_URL=http://127.0.0.1:4000 (set in render.yaml).
// Staging-only fallback while Vercel serving is paused; production stays Vercel.
// Adapted from scripts/heroku-start.mjs in PR #1711.
import { spawn } from "node:child_process";

const webPort = process.env.PORT || "3000";
const children = [];
let shuttingDown = false;

function run(name, command, args, env) {
  const child = spawn(command, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  child.on("exit", (code, signal) => {
    console.error(`[combined-start] ${name} exited code=${code} signal=${signal}`);
    if (!shuttingDown) shutdown(code ?? 1);
  });
  children.push(child);
  return child;
}

function shutdown(code) {
  shuttingDown = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 5000).unref();
}

process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

// API first (internal only), then web on the platform port.
run("api", "node", ["app/dist/backend/start.js"], { PORT: "4000" });
run("web", "npm", ["--prefix", "web", "run", "start", "--", "-p", webPort], {
  BACKEND_API_URL: process.env.BACKEND_API_URL || "http://127.0.0.1:4000",
});
