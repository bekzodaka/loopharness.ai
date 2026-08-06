import * as store from "./store.js";

// ---------------------------------------------------------------------------
// Loop primitives — loopharness's own tools. Everything else (bash, file ops,
// glob/grep, web search/fetch) is provided by the Claude Code harness the
// agent runs on; see agent.js.
// ---------------------------------------------------------------------------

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
  },
  {
    name: "wait_for_loop",
    description:
      "Halt and wait for a finite loop to finish, then return its final result. This is how a loop uses another loop " +
      "like a subagent. If no daemon is running, the awaited loop is driven inline so it still makes progress. " +
      "Only meaningful for finite loops — waiting on an endless loop is an error.",
  },
  {
    name: "list_loops",
    description: "List all loops with id, name, type, status, interval, run count, and parent.",
  },
  {
    name: "get_loop",
    description: "Get the full stored definition and state of one loop.",
  },
  {
    name: "stop_loop",
    description: "Stop a loop (status becomes 'stopped'; it will no longer run). Use delete:true to also remove its record.",
  },
  {
    name: "read_loop_log",
    description: "Read the most recent log lines of a loop (its iteration journal).",
  },
];

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/**
 * Execute one loop tool call.
 * ctx: { loopId, driveLoop } — driveLoop(loop) advances an awaited loop inline
 * when no daemon is running (injected to avoid a circular import with loop.js).
 */
export async function executeTool(name, input, ctx = {}) {
  switch (name) {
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
