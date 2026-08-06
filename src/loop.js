import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import { runAgentTurn, MODEL } from "./agent.js";

const execFileAsync = promisify(execFile);

async function bash(script, timeoutMs = 120_000) {
  try {
    const { stdout, stderr } = await execFileAsync("bash", ["-c", script], {
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { code: 0, output: [stdout, stderr].filter(Boolean).join("\n") };
  } catch (err) {
    return { code: err.code ?? 1, output: [err.stdout, err.stderr, err.message].filter(Boolean).join("\n") };
  }
}

function iterationSystemPrompt(loop) {
  return [
    `You are the agent of loopharness loop ${loop.id} ("${loop.name}").`,
    `This loop is ${loop.type} and wakes every ${loop.intervalSeconds} seconds; this is run #${loop.runCount + 1}.`,
    "Each run you perform the loop's task once, using your tools, then report a short factual summary of what you did and found.",
    "Your summary is the loop's journal entry — the only memory the next run receives — so record anything future runs need.",
    "You may provision child finite loops (spawn_loop) and wait on them (wait_for_loop) when the task calls for it.",
    "Do exactly the task; do not expand scope. If the task is already satisfied this run, say so and do nothing else.",
  ].join("\n");
}

function iterationUserPrompt(loop) {
  const journal = store.readLog(loop.id, 40);
  return [
    `Task for this run:\n${loop.action.prompt}`,
    journal ? `\nRecent journal (previous runs):\n${journal}` : "\n(This is the first run — no journal yet.)",
  ].join("\n");
}

/** Run one iteration of a loop's action. Returns the result text. */
export async function runIteration(client, loop) {
  loop.status = "running";
  loop.lastRunAt = new Date().toISOString();
  store.saveLoop(loop);

  let result;
  try {
    if (loop.action.kind === "bash") {
      const { code, output } = await bash(loop.action.script);
      result = `exit=${code}\n${output}`.trim();
    } else {
      const { text } = await runAgentTurn({
        client,
        system: iterationSystemPrompt(loop),
        messages: [{ role: "user", content: iterationUserPrompt(loop) }],
        ctx: { loopId: loop.id, driveLoop: (child) => driveLoop(client, child) },
      });
      result = text || "(agent produced no text)";
    }
  } catch (err) {
    result = `iteration error: ${err.message}`;
  }

  loop.runCount += 1;
  loop.lastResult = result;
  loop.status = "active";
  store.saveLoop(loop);
  store.appendLog(loop.id, `run #${loop.runCount}: ${result.replaceAll("\n", "\n    ")}`);
  return result;
}

/** Check a finite loop's end condition. Returns { done, reason }. */
export async function checkEndCondition(client, loop) {
  if (loop.type === "endless") return { done: false };
  const ec = loop.endCondition;
  switch (ec.kind) {
    case "date":
      return Date.now() >= Date.parse(ec.at)
        ? { done: true, reason: `end date ${ec.at} reached` }
        : { done: false };
    case "max_runs":
      return loop.runCount >= ec.count
        ? { done: true, reason: `reached ${ec.count} run(s)` }
        : { done: false };
    case "bash": {
      const { code } = await bash(ec.script, 60_000);
      return code === 0 ? { done: true, reason: "end-condition script exited 0" } : { done: false };
    }
    case "agent": {
      const response = await client.messages.parse({
        model: MODEL,
        max_tokens: 2048,
        system:
          "You judge whether a loop's end condition is satisfied. Answer strictly from the evidence given.",
        messages: [
          {
            role: "user",
            content:
              `Loop "${loop.name}" has run ${loop.runCount} time(s).\n` +
              `Latest result:\n${loop.lastResult ?? "(none)"}\n\n` +
              `Recent journal:\n${store.readLog(loop.id, 20) || "(empty)"}\n\n` +
              `End condition question: ${ec.prompt}\nIs the condition satisfied?`,
          },
        ],
        output_config: {
          format: {
            type: "json_schema",
            schema: {
              type: "object",
              properties: {
                done: { type: "boolean" },
                reason: { type: "string" },
              },
              required: ["done", "reason"],
              additionalProperties: false,
            },
          },
        },
      });
      const verdict = response.parsed_output ?? { done: false, reason: "judge returned no output" };
      return { done: verdict.done, reason: verdict.reason };
    }
    default:
      return { done: false };
  }
}

function completeLoop(loop, reason) {
  loop.status = "completed";
  loop.result = `${loop.lastResult ?? "(no result)"}\n[completed: ${reason}]`;
  store.saveLoop(loop);
  store.appendLog(loop.id, `loop completed — ${reason}`);
}

/**
 * Advance a loop by one scheduling step: if it is due, run an iteration and
 * check the end condition; otherwise sleep briefly. Used by both the daemon
 * tick and inline driving from wait_for_loop.
 */
export async function driveLoop(client, loop) {
  const fresh = store.getLoop(loop.id);
  if (!fresh || fresh.status !== "active") {
    await new Promise((r) => setTimeout(r, 1000));
    return;
  }
  const due = !fresh.lastRunAt || Date.now() - Date.parse(fresh.lastRunAt) >= fresh.intervalSeconds * 1000;
  if (!due) {
    await new Promise((r) => setTimeout(r, 1000));
    return;
  }

  // A finite loop can already be satisfied before its first/next run
  // (e.g. a date that has passed).
  const pre = await checkEndCondition(client, fresh);
  if (pre.done) {
    completeLoop(fresh, pre.reason);
    return;
  }

  await runIteration(client, fresh);

  const post = await checkEndCondition(client, fresh);
  if (post.done) completeLoop(fresh, post.reason);
}
