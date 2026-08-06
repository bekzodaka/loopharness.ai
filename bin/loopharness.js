#!/usr/bin/env node
import { runRepl } from "../src/repl.js";
import { runDaemon, startDaemon, stopDaemon } from "../src/daemon.js";
import { login, authStatus } from "../src/auth.js";
import * as store from "../src/store.js";
import { executeTool } from "../src/tools.js";

const USAGE = `loopharness — background loop runner with an AI chat CLI

Usage:
  loopharness                 open the AI chat (default)
  loopharness login           sign in to Anthropic (opens the login page)
  loopharness start           start the background daemon (runs your loops)
  loopharness stop            stop the background daemon
  loopharness daemon          run the daemon in the foreground
  loopharness loops           list your loops
  loopharness status          show daemon + auth status
  loopharness help            show this help

Docs: https://github.com/bekzodaka/loopharness.ai`;

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case undefined:
    case "chat":
      await runRepl();
      break;
    case "login":
      await login();
      break;
    case "daemon":
      await runDaemon();
      break;
    case "start": {
      const { started, pid } = startDaemon();
      console.log(started ? `Daemon started (pid ${pid}).` : `Daemon already running (pid ${pid}).`);
      break;
    }
    case "stop":
      console.log(stopDaemon() ? "Daemon stopped." : "No daemon running.");
      break;
    case "loops":
      console.log(await executeTool("list_loops", {}));
      break;
    case "status": {
      const pid = store.daemonPid();
      console.log(`daemon: ${pid ? `running (pid ${pid})` : "not running"}`);
      console.log(`auth:   ${authStatus()}`);
      console.log(`home:   ${store.HOME}`);
      break;
    }
    case "help":
    case "-h":
    case "--help":
      console.log(USAGE);
      break;
    default:
      console.error(`unknown command: ${cmd}\n`);
      console.log(USAGE);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
