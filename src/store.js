import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const HOME = process.env.LOOPHARNESS_HOME || path.join(os.homedir(), ".loopharness");
export const LOOPS_DIR = path.join(HOME, "loops");
export const LOGS_DIR = path.join(HOME, "logs");
export const PID_FILE = path.join(HOME, "daemon.pid");
export const CREDENTIALS_FILE = path.join(HOME, "credentials.json");

export function ensureDirs() {
  fs.mkdirSync(LOOPS_DIR, { recursive: true });
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

export function newId() {
  return crypto.randomBytes(4).toString("hex");
}

const VALID_TYPES = ["finite", "endless"];
const VALID_ACTIONS = ["agent", "bash"];
const VALID_ENDS = ["date", "bash", "agent", "max_runs"];
const TERMINAL = ["completed", "failed", "stopped"];

export function isTerminal(status) {
  return TERMINAL.includes(status);
}

export function validateLoop(loop) {
  if (!loop.name || typeof loop.name !== "string") throw new Error("loop needs a name");
  // "temporary" is accepted as a synonym for "finite"
  if (loop.type === "temporary") loop.type = "finite";
  if (!VALID_TYPES.includes(loop.type)) throw new Error(`type must be one of: ${VALID_TYPES.join(", ")}`);
  if (!Number.isFinite(loop.intervalSeconds) || loop.intervalSeconds < 5) {
    throw new Error("intervalSeconds must be a number >= 5");
  }
  if (!loop.action || !VALID_ACTIONS.includes(loop.action.kind)) {
    throw new Error(`action.kind must be one of: ${VALID_ACTIONS.join(", ")}`);
  }
  if (loop.action.kind === "bash" && !loop.action.script) throw new Error("bash action needs action.script");
  if (loop.action.kind === "agent" && !loop.action.prompt) throw new Error("agent action needs action.prompt");

  if (loop.type === "finite") {
    if (!loop.endCondition || !VALID_ENDS.includes(loop.endCondition.kind)) {
      throw new Error(
        `finite loops require an endCondition — one of: ${VALID_ENDS.join(", ")}. ` +
        "The user must specify when the loop ends (a date, a bash check, an AI-judged condition, or a max run count)."
      );
    }
    const ec = loop.endCondition;
    if (ec.kind === "date") {
      if (!ec.at || Number.isNaN(Date.parse(ec.at))) throw new Error("date endCondition needs a valid ISO 8601 'at'");
    }
    if (ec.kind === "bash" && !ec.script) throw new Error("bash endCondition needs 'script' (exit 0 means done)");
    if (ec.kind === "agent" && !ec.prompt) throw new Error("agent endCondition needs 'prompt' (a yes/no question)");
    if (ec.kind === "max_runs" && (!Number.isInteger(ec.count) || ec.count < 1)) {
      throw new Error("max_runs endCondition needs an integer 'count' >= 1");
    }
  } else if (loop.endCondition) {
    throw new Error("endless loops cannot have an endCondition — use type 'finite' instead");
  }
  return loop;
}

export function createLoop(spec) {
  ensureDirs();
  const loop = validateLoop({
    id: newId(),
    name: spec.name,
    type: spec.type,
    parentId: spec.parentId ?? null,
    intervalSeconds: spec.intervalSeconds ?? 30,
    action: spec.action,
    endCondition: spec.endCondition ?? undefined,
    status: "active",
    runCount: 0,
    createdAt: new Date().toISOString(),
    lastRunAt: null,
    lastResult: null,
    result: null,
  });
  saveLoop(loop);
  return loop;
}

export function loopPath(id) {
  return path.join(LOOPS_DIR, `${id}.json`);
}

export function saveLoop(loop) {
  ensureDirs();
  fs.writeFileSync(loopPath(loop.id), JSON.stringify(loop, null, 2) + "\n");
}

export function getLoop(id) {
  const p = loopPath(id);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

export function listLoops() {
  ensureDirs();
  return fs
    .readdirSync(LOOPS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(LOOPS_DIR, f), "utf8")))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function deleteLoop(id) {
  const p = loopPath(id);
  if (!fs.existsSync(p)) return false;
  fs.unlinkSync(p);
  return true;
}

export function appendLog(id, text) {
  ensureDirs();
  const line = `[${new Date().toISOString()}] ${text}\n`;
  fs.appendFileSync(path.join(LOGS_DIR, `${id}.log`), line);
}

export function readLog(id, lines = 50) {
  const p = path.join(LOGS_DIR, `${id}.log`);
  if (!fs.existsSync(p)) return "";
  const all = fs.readFileSync(p, "utf8").trimEnd().split("\n");
  return all.slice(-lines).join("\n");
}

export function daemonPid() {
  if (!fs.existsSync(PID_FILE)) return null;
  const pid = Number(fs.readFileSync(PID_FILE, "utf8").trim());
  if (!pid) return null;
  try {
    process.kill(pid, 0); // signal 0 = existence check
    return pid;
  } catch {
    return null;
  }
}
