import { query, tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
// Side-effect import: normalizes billing env vars (subscription vs API) before any query runs.
import "./auth.js";
import { LOOP_TOOLS, executeTool } from "./tools.js";

export const MODEL = process.env.LOOPHARNESS_MODEL || "claude-opus-5";
const MAX_TURNS = 40;

const DESCRIPTIONS = Object.fromEntries(LOOP_TOOLS.map((t) => [t.name, t.description]));

// Zod shapes for the loop primitives (built-in tools — bash, file ops, web —
// come from the Claude Code harness itself).
const SHAPES = {
  spawn_loop: {
    name: z.string().describe("Short human-readable name"),
    type: z.enum(["finite", "endless"]),
    interval_seconds: z.number().int().optional().describe("Seconds between runs (default 30, minimum 5)"),
    action_kind: z.enum(["agent", "bash"]).optional().describe("What each iteration runs (default agent)"),
    agent_prompt: z
      .string()
      .optional()
      .describe(
        "For agent actions: the task the loop agent performs each iteration. Include all context it needs — it does not see this conversation."
      ),
    bash_script: z.string().optional().describe("For bash actions: the script each iteration runs"),
    end_kind: z
      .enum(["date", "bash", "agent", "max_runs"])
      .optional()
      .describe("Finite loops only: how the loop knows it is done"),
    end_date: z.string().optional().describe("For end_kind 'date': ISO 8601 timestamp to stop at"),
    end_bash: z.string().optional().describe("For end_kind 'bash': script checked after each run; exit 0 means the loop is done"),
    end_prompt: z.string().optional().describe("For end_kind 'agent': a yes/no question judged by the model after each run; 'yes' means done"),
    end_max_runs: z.number().int().optional().describe("For end_kind 'max_runs': stop after this many runs"),
  },
  wait_for_loop: {
    loop_id: z.string(),
    timeout_seconds: z.number().int().optional().describe("Give up waiting after this long (default 600)"),
  },
  list_loops: {},
  get_loop: { loop_id: z.string() },
  stop_loop: {
    loop_id: z.string(),
    delete: z.boolean().optional().describe("Also delete the loop record (default false)"),
  },
  read_loop_log: {
    loop_id: z.string(),
    lines: z.number().int().optional().describe("How many lines from the end (default 50)"),
  },
};

function loopToolServer(ctx) {
  const wrap = (name) => async (input) => {
    try {
      const output = await executeTool(name, input, ctx);
      return { content: [{ type: "text", text: String(output) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  };
  return createSdkMcpServer({
    name: "loopharness",
    version: "1.0.0",
    tools: LOOP_TOOLS.map((t) => tool(t.name, DESCRIPTIONS[t.name], SHAPES[t.name], wrap(t.name))),
  });
}

function summarizeInput(input) {
  const s = JSON.stringify(input);
  return s.length > 120 ? s.slice(0, 120) + "…" : s;
}

/**
 * Run one agent turn through the Claude Code harness (Claude Agent SDK).
 * Model calls are made by Claude Code with its own login, so usage bills to
 * the signed-in subscription — see auth.js.
 *
 * Returns { text, sessionId }. Pass sessionId back as `resume` on the next
 * turn to continue the same conversation.
 *
 * opts:
 *   system  — system prompt string
 *   prompt  — the user prompt for this turn
 *   resume  — session id from a previous turn (optional)
 *   ctx     — loop tool execution context ({ loopId, driveLoop })
 *   onText  — optional callback for streamed text deltas / tool-use notices
 */
export async function runAgentTurn({ system, prompt, resume, ctx = {}, onText }) {
  const stream = query({
    prompt,
    options: {
      model: MODEL,
      systemPrompt: system,
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      mcpServers: { loopharness: loopToolServer(ctx) },
      maxTurns: MAX_TURNS,
      resume,
      includePartialMessages: Boolean(onText),
      settingSources: [],
    },
  });

  let text = "";
  let sessionId = resume ?? null;

  for await (const message of stream) {
    switch (message.type) {
      case "system":
        if (message.subtype === "init") sessionId = message.session_id;
        break;
      case "stream_event": {
        const ev = message.event;
        if (onText && ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
          onText(ev.delta.text);
        }
        break;
      }
      case "assistant":
        if (onText) {
          for (const block of message.message.content ?? []) {
            if (block.type === "tool_use") onText(`\n⟳ ${block.name}(${summarizeInput(block.input)})\n`);
          }
        }
        break;
      case "result":
        text = message.subtype === "success" ? (message.result ?? "") : `(agent run ended: ${message.subtype})`;
        break;
    }
  }

  return { text, sessionId };
}

/**
 * One-shot yes/no judge used for AI-judged loop end conditions.
 * Returns { done, reason }; parse failures fail safe (done: false).
 */
export async function judgeYesNo({ system, prompt }) {
  const stream = query({
    prompt:
      prompt +
      '\n\nRespond with ONLY a JSON object of the form {"done": true|false, "reason": "short explanation"}. ' +
      "Do not use any tools and do not add any other text.",
    options: {
      model: MODEL,
      systemPrompt: system,
      maxTurns: 1,
      settingSources: [],
      disallowedTools: ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch", "Task", "TodoWrite"],
    },
  });

  let text = "";
  for await (const message of stream) {
    if (message.type === "result" && message.subtype === "success") text = message.result ?? "";
  }

  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return { done: false, reason: `judge gave no verdict: ${text.slice(0, 200)}` };
  try {
    const verdict = JSON.parse(match[0]);
    return { done: Boolean(verdict.done), reason: String(verdict.reason ?? "") };
  } catch {
    return { done: false, reason: "judge verdict was not valid JSON" };
  }
}
