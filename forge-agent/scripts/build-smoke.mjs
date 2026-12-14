// Build the node-server output the smoke scripts spawn.
//
// On Vercel, `eve build` detects the VERCEL* environment and emits the
// Vercel preset (`.vercel/output` + function bundles) instead of
// `.output/server/index.mjs`, so the smoke scripts' entrypoint does not
// exist and the spawned server exits immediately. Stripping every
// VERCEL* variable makes eve/nitro fall back to the node-server preset.
// The deployable Vercel build runs afterwards in the build command, so
// `.vercel/output` is still the final artifact.
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (key.startsWith("VERCEL")) delete env[key];
}

const child = spawn(
  process.execPath,
  [resolve(root, "node_modules/eve/bin/eve.js"), "build"],
  { cwd: root, env, stdio: "inherit" },
);
child.once("error", (error) => {
  console.error("failed to start eve build:", error.message);
  process.exit(1);
});
child.once("exit", (code, signal) => {
  if (signal) {
    console.error("eve build terminated by signal", signal);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
