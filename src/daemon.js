import fs from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import { ensureAuth } from "./auth.js";
import { driveLoop } from "./loop.js";

const TICK_MS = 2000;

/** Foreground daemon: drives every active loop until killed. */
export async function runDaemon() {
  store.ensureDirs();
  const existing = store.daemonPid();
  if (existing && existing !== process.pid) {
    throw new Error(`a daemon is already running (pid ${existing})`);
  }
  fs.writeFileSync(store.PID_FILE, String(process.pid) + "\n");
  const cleanup = () => {
    try {
      if (Number(fs.readFileSync(store.PID_FILE, "utf8").trim()) === process.pid) fs.unlinkSync(store.PID_FILE);
    } catch {}
  };
  process.on("exit", cleanup);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));

  const client = await ensureAuth({ interactive: false });
  console.log(`loopharness daemon running (pid ${process.pid}) — ticking every ${TICK_MS / 1000}s`);

  const inFlight = new Set();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    for (const loop of store.listLoops()) {
      if (loop.status !== "active" || inFlight.has(loop.id)) continue;
      inFlight.add(loop.id);
      driveLoop(client, loop)
        .catch((err) => store.appendLog(loop.id, `daemon error: ${err.message}`))
        .finally(() => inFlight.delete(loop.id));
    }
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
}

/** Detached background daemon. */
export function startDaemon() {
  const existing = store.daemonPid();
  if (existing) return { started: false, pid: existing };
  store.ensureDirs();
  const bin = fileURLToPath(new URL("../bin/loopharness.js", import.meta.url));
  const out = fs.openSync(`${store.HOME}/daemon.log`, "a");
  const child = spawn(process.execPath, [bin, "daemon"], {
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  return { started: true, pid: child.pid };
}

export function stopDaemon() {
  const pid = store.daemonPid();
  if (!pid) return false;
  process.kill(pid, "SIGTERM");
  return true;
}
