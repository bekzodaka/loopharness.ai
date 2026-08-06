import readline from "node:readline";
import * as store from "./store.js";
import { ensureAuth } from "./auth.js";
import { runAgentTurn } from "./agent.js";
import { executeTool } from "./tools.js";
import { driveLoop } from "./loop.js";
import { startDaemon, stopDaemon } from "./daemon.js";

const ROOT_SYSTEM = [
  "You are loopharness — an AI chat assistant that runs in the user's terminal and manages background loops.",
  "",
  "Conceptually YOU are the root loop: a finite loop whose end condition is 'one turn'. You are re-provisioned",
  "on every user message, do your work, then hand control back to the CLI and wait for the next message.",
  "",
  "A loop is loopharness's core primitive — not a tool, but a long-lived agent. Every `interval_seconds` a loop",
  "wakes, runs its action (an agent turn with this same toolset, or a bash script), and — if finite — checks its",
  "end condition. There are two types:",
  "  • endless — runs forever, no end condition.",
  "  • finite  — runs until an end condition the USER specifies: a date, a bash exit-0 check, an AI-judged",
  "              yes/no condition, or a max run count. Never invent an end condition; if the user asks for a",
  "              finite loop without saying when it ends, ask them.",
  "",
  "Both endless and finite loops can themselves spawn finite child loops, and any loop can halt and wait for a",
  "child loop to finish (wait_for_loop) — using it like a longer-lived subagent — before continuing.",
  "",
  "Use spawn_loop to create loops from the user's intent. Example: 'check this inbox every minute and reply X to",
  "anything new' → a finite or endless loop with an agent action that uses bash/web tools each run.",
  "For one-off work, just use your tools directly instead of spawning a loop.",
  "Loops run in a background daemon; if none is running, tell the user to run `loopharness start`.",
  "Be concise. When you create or change a loop, state its id, type, interval, and end condition plainly.",
].join("\n");

const HELP = `
loopharness commands (type a message to talk to the assistant, or use a slash command):
  /loops              list all loops
  /show <id>          show a loop's full definition
  /log <id> [n]       show the last n log lines of a loop
  /stop <id>          stop a loop
  /delete <id>        delete a loop
  /start              start the background daemon
  /stopdaemon         stop the background daemon
  /status             show daemon + auth status
  /help               show this help
  /exit               quit the chat (loops keep running in the daemon)
`.trim();

export async function runRepl() {
  await ensureAuth();
  console.log("loopharness — AI chat. Type /help for commands, /exit to quit.\n");
  if (!store.daemonPid()) {
    console.log("(no background daemon running — start one with /start so loops run when you close the chat)\n");
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "› " });
  let sessionId = null; // Claude Code session — resumed each turn so the conversation persists

  rl.prompt();
  for await (const line of rl) {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      continue;
    }
    if (input.startsWith("/")) {
      if (await handleSlash(input)) break; // /exit
      rl.prompt();
      continue;
    }

    try {
      const turn = await runAgentTurn({
        system: ROOT_SYSTEM,
        prompt: input,
        resume: sessionId ?? undefined,
        ctx: { loopId: null, driveLoop: (child) => driveLoop(child) },
        onText: (t) => process.stdout.write(t),
      });
      sessionId = turn.sessionId ?? sessionId;
      if (turn.text && !turn.text.endsWith("\n")) process.stdout.write("\n");
    } catch (err) {
      console.error(`\nError: ${err.message}`);
    }
    console.log();
    rl.prompt();
  }
  rl.close();
}

async function handleSlash(input) {
  const [cmd, ...args] = input.slice(1).split(/\s+/);
  switch (cmd) {
    case "help":
      console.log(HELP);
      break;
    case "loops":
      console.log(await executeTool("list_loops", {}));
      break;
    case "show":
      if (!args[0]) console.log("usage: /show <id>");
      else console.log(await executeTool("get_loop", { loop_id: args[0] }).catch((e) => e.message));
      break;
    case "log":
      if (!args[0]) console.log("usage: /log <id> [n]");
      else console.log(await executeTool("read_loop_log", { loop_id: args[0], lines: Number(args[1]) || 50 }));
      break;
    case "stop":
      if (!args[0]) console.log("usage: /stop <id>");
      else console.log(await executeTool("stop_loop", { loop_id: args[0] }).catch((e) => e.message));
      break;
    case "delete":
      if (!args[0]) console.log("usage: /delete <id>");
      else console.log(await executeTool("stop_loop", { loop_id: args[0], delete: true }).catch((e) => e.message));
      break;
    case "start": {
      const { started, pid } = startDaemon();
      console.log(started ? `Daemon started (pid ${pid}).` : `Daemon already running (pid ${pid}).`);
      break;
    }
    case "stopdaemon":
      console.log(stopDaemon() ? "Daemon stopped." : "No daemon running.");
      break;
    case "status": {
      const { authStatus } = await import("./auth.js");
      const pid = store.daemonPid();
      console.log(`daemon: ${pid ? `running (pid ${pid})` : "not running"}`);
      console.log(`auth:   ${authStatus()}`);
      console.log(`home:   ${store.HOME}`);
      break;
    }
    case "exit":
    case "quit":
      console.log("Bye — loops in the daemon keep running.");
      return true;
    default:
      console.log(`unknown command: /${cmd} (try /help)`);
  }
  return false;
}
