import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";

const execFileAsync = promisify(execFile);

const MAX_OUTPUT = 30_000;

function truncate(text) {
  if (text.length <= MAX_OUTPUT) return text;
  return text.slice(0, MAX_OUTPUT) + `\n... [truncated ${text.length - MAX_OUTPUT} chars]`;
}

async function runBash(command, timeoutMs = 120_000) {
  try {
    const { stdout, stderr } = await execFileAsync("bash", ["-c", command], {
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { ok: true, output: truncate([stdout, stderr].filter(Boolean).join("\n")) || "(no output)" };
  } catch (err) {
    const output = [err.stdout, err.stderr, err.killed ? `(timed out after ${timeoutMs}ms)` : err.message]
      .filter(Boolean)
      .join("\n");
    return { ok: false, output: truncate(output) };
  }
}

// ---------------------------------------------------------------------------
// Core toolset — modeled on the Claude Agent SDK's built-in tools
// (Bash, Read, Write, Edit, Glob, Grep), plus loopharness loop primitives.
// ---------------------------------------------------------------------------

export const CORE_TOOLS = [
  {
    name: "bash",
    description:
      "Execute a bash command on the user's machine and return combined stdout/stderr. " +
      "Call this for shell work: running scripts, git, package managers, checking processes, curl. " +
      "Commands run with the daemon's permissions — avoid destructive commands unless the loop's task explicitly requires them.",
    input_schema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The bash command to run" },
        timeout_ms: { type: "integer", description: "Timeout in milliseconds (default 120000)" },
      },
      required: ["command"],
    },
  },
  {
    name: "read",
    description:
      "Read a text file from the local filesystem. Returns up to 2000 lines starting at an optional offset.",
    input_schema: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute path to the file" },
        offset: { type: "integer", description: "1-indexed line to start from (default 1)" },
        limit: { type: "integer", description: "Max lines to return (default 2000)" },
      },
      required: ["file_path"],
    },
  },
  {
    name: "write",
    description: "Write a file to the local filesystem, creating parent directories and overwriting if it exists.",
    input_schema: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute path to the file" },
        content: { type: "string", description: "Full file content" },
      },
      required: ["file_path", "content"],
    },
  },
  {
    name: "edit",
    description:
      "Perform an exact string replacement in a file. old_string must match exactly and, unless replace_all is true, must be unique in the file.",
    input_schema: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute path to the file" },
        old_string: { type: "string", description: "Text to replace (must match exactly)" },
        new_string: { type: "string", description: "Replacement text" },
        replace_all: { type: "boolean", description: "Replace every occurrence (default false)" },
      },
      required: ["file_path", "old_string", "new_string"],
    },
  },
  {
    name: "glob",
    description: "Find files matching a glob pattern (e.g. \"**/*.js\"), relative to an optional base path.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern" },
        path: { type: "string", description: "Base directory (default: current working directory)" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "grep",
    description: "Search file contents with an extended regex. Returns matching lines with file:line prefixes.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Extended regular expression" },
        path: { type: "string", description: "File or directory to search (default: current working directory)" },
      },
      required: ["pattern"],
    },
  },
];

export const LOOP_TOOLS = [
  {
    name: "spawn_loop",
    description:
      "Provision a new loop. A loop is a long-lived agent: every `interval_seconds` it wakes and runs its action " +
      "(an agent turn with this same toolset, or a bash script) until its end condition is met. " +
      "type 'endless' runs forever and takes no end condition. type 'finite' REQUIRES an end condition, which the " +
      "user must specify — never invent one: a date to stop at, a bash script whose exit 0 means done, an " +
      "AI-judged yes/no condition, or a maximum number of runs. " +
      "Finite loops behave like long-lived subagents: spawn one, keep working, and use wait_for_loop when you need its result.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Short human-readable name" },
        type: { type: "string", enum: ["finite", "endless"] },
        interval_seconds: { type: "integer", description: "Seconds between runs (default 30, minimum 5)" },
        action_kind: { type: "string", enum: ["agent", "bash"], description: "What each iteration runs (default agent)" },
        agent_prompt: {
          type: "string",
          description: "For agent actions: the task the loop agent performs each iteration. Include all context it needs — it does not see this conversation.",
        },
        bash_script: { type: "string", description: "For bash actions: the script each iteration runs" },
        end_kind: {
          type: "string",
          enum: ["date", "bash", "agent", "max_runs"],
          description: "Finite loops only: how the loop knows it is done",
        },
        end_date: { type: "string", description: "For end_kind 'date': ISO 8601 timestamp to stop at" },
        end_bash: { type: "string", description: "For end_kind 'bash': script checked after each run; exit 0 means the loop is done" },
        end_prompt: { type: "string", description: "For end_kind 'agent': a yes/no question judged by the model after each run; 'yes' means done" },
        end_max_runs: { type: "integer", description: "For end_kind 'max_runs': stop after this many runs" },
      },
      required: ["name", "type"],
    },
  },
  {
    name: "wait_for_loop",
    description:
      "Halt and wait for a finite loop to finish, then return its final result. This is how a loop uses another loop " +
      "like a subagent. If no daemon is running, the awaited loop is driven inline so it still makes progress. " +
      "Only meaningful for finite loops — waiting on an endless loop is an error.",
    input_schema: {
      type: "object",
      properties: {
        loop_id: { type: "string" },
        timeout_seconds: { type: "integer", description: "Give up waiting after this long (default 600)" },
      },
      required: ["loop_id"],
    },
  },
  {
    name: "list_loops",
    description: "List all loops with id, name, type, status, interval, run count, and parent.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_loop",
    description: "Get the full stored definition and state of one loop.",
    input_schema: {
      type: "object",
      properties: { loop_id: { type: "string" } },
      required: ["loop_id"],
    },
  },
  {
    name: "stop_loop",
    description: "Stop a loop (status becomes 'stopped'; it will no longer run). Use delete:true to also remove its record.",
    input_schema: {
      type: "object",
      properties: {
        loop_id: { type: "string" },
        delete: { type: "boolean", description: "Also delete the loop record (default false)" },
      },
      required: ["loop_id"],
    },
  },
  {
    name: "read_loop_log",
    description: "Read the most recent log lines of a loop (its iteration journal).",
    input_schema: {
      type: "object",
      properties: {
        loop_id: { type: "string" },
        lines: { type: "integer", description: "How many lines from the end (default 50)" },
      },
      required: ["loop_id"],
    },
  },
];

// Server-side tools — run on Anthropic's infrastructure, no local execution.
export const SERVER_TOOLS = [
  { type: "web_search_20260209", name: "web_search" },
  { type: "web_fetch_20260209", name: "web_fetch", max_uses: 10 },
];

export function allTools() {
  return [...CORE_TOOLS, ...LOOP_TOOLS, ...SERVER_TOOLS];
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/**
 * Execute one client-side tool call.
 * ctx: { loopId, driveLoop } — driveLoop(loop) advances an awaited loop inline
 * when no daemon is running (injected to avoid a circular import with loop.js).
 */
export async function executeTool(name, input, ctx = {}) {
  switch (name) {
    case "bash": {
      const { output } = await runBash(input.command, input.timeout_ms ?? 120_000);
      return output;
    }
    case "read": {
      const lines = fs.readFileSync(input.file_path, "utf8").split("\n");
      const start = (input.offset ?? 1) - 1;
      const slice = lines.slice(start, start + (input.limit ?? 2000));
      return truncate(slice.map((l, i) => `${start + i + 1}\t${l}`).join("\n")) || "(empty file)";
    }
    case "write": {
      fs.mkdirSync(path.dirname(input.file_path), { recursive: true });
      fs.writeFileSync(input.file_path, input.content);
      return `Wrote ${Buffer.byteLength(input.content)} bytes to ${input.file_path}`;
    }
    case "edit": {
      const text = fs.readFileSync(input.file_path, "utf8");
      const count = text.split(input.old_string).length - 1;
      if (count === 0) throw new Error("old_string not found in file");
      if (count > 1 && !input.replace_all) throw new Error(`old_string matches ${count} times — make it unique or set replace_all`);
      const updated = input.replace_all
        ? text.split(input.old_string).join(input.new_string)
        : text.replace(input.old_string, input.new_string);
      fs.writeFileSync(input.file_path, updated);
      return `Replaced ${input.replace_all ? count : 1} occurrence(s) in ${input.file_path}`;
    }
    case "glob": {
      const base = input.path ?? process.cwd();
      const matches = fs.globSync(input.pattern, { cwd: base, exclude: ["**/node_modules/**", "**/.git/**"] });
      return truncate(matches.slice(0, 500).map((m) => path.join(base, m)).join("\n")) || "(no matches)";
    }
    case "grep": {
      const target = input.path ?? process.cwd();
      const isDir = fs.existsSync(target) && fs.statSync(target).isDirectory();
      const args = isDir
        ? ["-rEn", "--exclude-dir=node_modules", "--exclude-dir=.git", input.pattern, target]
        : ["-En", input.pattern, target];
      const { output } = await runBash(
        `grep ${args.map((a) => JSON.stringify(a)).join(" ")} | head -200`,
        30_000
      );
      return output || "(no matches)";
    }

    case "spawn_loop": {
      const endCondition =
        input.type === "endless"
          ? undefined
          : input.end_kind === "date"
            ? { kind: "date", at: input.end_date }
            : input.end_kind === "bash"
              ? { kind: "bash", script: input.end_bash }
              : input.end_kind === "agent"
                ? { kind: "agent", prompt: input.end_prompt }
                : input.end_kind === "max_runs"
                  ? { kind: "max_runs", count: input.end_max_runs }
                  : undefined;
      const loop = store.createLoop({
        name: input.name,
        type: input.type,
        parentId: ctx.loopId ?? null,
        intervalSeconds: input.interval_seconds ?? 30,
        action:
          (input.action_kind ?? "agent") === "bash"
            ? { kind: "bash", script: input.bash_script }
            : { kind: "agent", prompt: input.agent_prompt },
        endCondition,
      });
      store.appendLog(loop.id, `loop provisioned: "${loop.name}" (${loop.type}, every ${loop.intervalSeconds}s)`);
      const daemonNote = store.daemonPid()
        ? "The daemon is running and will pick it up."
        : "NOTE: no daemon is running — start one with `loopharness start`, or use wait_for_loop to drive it inline.";
      return `Provisioned loop ${loop.id} ("${loop.name}", ${loop.type}, every ${loop.intervalSeconds}s). ${daemonNote}`;
    }
    case "wait_for_loop": {
      const loop = store.getLoop(input.loop_id);
      if (!loop) throw new Error(`no loop with id ${input.loop_id}`);
      if (loop.type === "endless") throw new Error("cannot wait for an endless loop — it never finishes");
      const timeoutMs = (input.timeout_seconds ?? 600) * 1000;
      const started = Date.now();
      const inline = !store.daemonPid();
      while (Date.now() - started < timeoutMs) {
        const current = store.getLoop(input.loop_id);
        if (!current) throw new Error("loop was deleted while waiting");
        if (store.isTerminal(current.status)) {
          return `Loop ${current.id} finished with status "${current.status}" after ${current.runCount} run(s).\nFinal result:\n${current.result ?? current.lastResult ?? "(no result recorded)"}`;
        }
        if (inline && ctx.driveLoop) {
          await ctx.driveLoop(current); // runs an iteration when due, else sleeps briefly
        } else {
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
      return `Timed out after ${timeoutMs / 1000}s — loop ${input.loop_id} is still "${store.getLoop(input.loop_id)?.status}". It keeps running; check again later with get_loop.`;
    }
    case "list_loops": {
      const loops = store.listLoops();
      if (loops.length === 0) return "No loops.";
      return loops
        .map(
          (l) =>
            `${l.id}  ${l.status.padEnd(9)} ${l.type.padEnd(7)} every ${String(l.intervalSeconds).padStart(4)}s  runs=${l.runCount}` +
            (l.parentId ? `  parent=${l.parentId}` : "") +
            `  "${l.name}"`
        )
        .join("\n");
    }
    case "get_loop": {
      const loop = store.getLoop(input.loop_id);
      if (!loop) throw new Error(`no loop with id ${input.loop_id}`);
      return JSON.stringify(loop, null, 2);
    }
    case "stop_loop": {
      const loop = store.getLoop(input.loop_id);
      if (!loop) throw new Error(`no loop with id ${input.loop_id}`);
      if (input.delete) {
        store.deleteLoop(loop.id);
        return `Deleted loop ${loop.id} ("${loop.name}").`;
      }
      loop.status = "stopped";
      store.saveLoop(loop);
      store.appendLog(loop.id, "loop stopped by user/agent");
      return `Stopped loop ${loop.id} ("${loop.name}").`;
    }
    case "read_loop_log": {
      const log = store.readLog(input.loop_id, input.lines ?? 50);
      return log || "(log is empty)";
    }

    default:
      throw new Error(`unknown tool: ${name}`);
  }
}
