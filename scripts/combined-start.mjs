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
    detached: true, // own process group so shutdown reaches grandchildren (next-server)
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
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = code;
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
  // Not unref'd: if both children stop quickly, this timer still fires and
  // preserves the failure status instead of exiting 0.
  setTimeout(() => process.exit(code), 5000);
}

process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

// API first (internal only); wait until it answers /health before starting
// web, so the platform health check cannot pass before the API binds.
run("api", "node", ["app/dist/backend/start.js"], { PORT: "4000" });

async function waitForApi() {
  for (let attempt = 0; attempt < 60 && !shuttingDown; attempt++) {
    try {
      const res = await fetch("http://127.0.0.1:4000/health");
      if (res.ok) return true;
    } catch {
      // API not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

// Re-check shuttingDown after the await: a SIGTERM (or API exit) landing
// while waitForApi() was polling already ran shutdown() over the children
// that existed then, so spawning web now would orphan it (detached process
// group, holding $PORT) when the shutdown timer exits this process. The
// check and the spawn are synchronous together, so no signal can interleave.
const apiReady = await waitForApi();
if (apiReady && !shuttingDown) {
  run("web", "npm", ["--prefix", "web", "run", "start", "--", "-p", webPort], {
    BACKEND_API_URL: process.env.BACKEND_API_URL || "http://127.0.0.1:4000",
  });
} else if (!shuttingDown) {
  console.error("[combined-start] api did not answer /health within 60s");
  shutdown(1);
}
