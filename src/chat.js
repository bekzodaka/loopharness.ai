import readline from "node:readline/promises";
import * as store from "./store.js";
import { ensureAuth, authStatus } from "./auth.js";
import { runAgentTurn, MODEL } from "./agent.js";
import { driveLoop } from "./loop.js";
import { startDaemon, stopDaemon } from "./daemon.js";

const BANNER = `
  ╭─────────────────────────────────────────────╮
  │  loopharness — loops all the way down       │
  │  model: %MODEL%
  │  type a task, or /help for commands         │
  ╰─────────────────────────────────────────────╯
`;

const SYSTEM_PROMPT = `You are the root loop of loopharness, a background loop runner on the user's machine.

# The loop model
Everything in loopharness is a loop. You — this chat — are a finite loop whose end condition is "one turn": you are provisioned when the user sends a message, you run until you finish responding, and then you end and get reprovisioned for the next message.

You can provision longer-lived loops with spawn_loop:
- **endless** loops run forever on their interval (no end condition allowed).
- **finite** loops run on their interval until their end condition is met. The end condition MUST come from the user — a date, a bash check (exit 0 = done), an AI-judged yes/no condition, or a max run count. If the user asks for a finite loop without saying when it should end, ask them; never invent an end condition.

A loop is not a tool — it is a long-lived agent with this same toolset. Any loop (including you) can provision child finite loops and halt with wait_for_loop until a child finishes and returns its result, like awaiting a long-lived subagent. Loops run every interval_seconds (default 30) via the loopharness daemon.

# Operating rules
- Loop agents do not see this conversation. When spawning an agent loop, put everything it needs into agent_prompt (addresses, credentials locations, exact reply text, file paths...).
- Prefer bash actions for purely mechanical work; agent actions when judgment is needed each run.
- If no daemon is running, tell the user to run \`loopharness start\` (or offer wait_for_loop for short finite work, which drives the loop inline).
- The user talks to you in a terminal. Keep responses focused, brief, and concise; lead with the outcome.`;

const HELP = `
Slash commands:
  /loops              list all loops and their structure
  /show <id>          full definition + state of a loop
  /log <id> [n]       last n log lines of a loop (default 30)
  /stop <id>          stop a loop
  /delete <id>        stop and remove a loop
  /daemon             daemon status
  /start | /halt