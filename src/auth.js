import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { HOME, CREDENTIALS_FILE } from "./store.js";

// loopharness makes all model calls through the Claude Code harness (Claude
// Agent SDK), so requests authenticate with the Claude Code login and usage
// draws from the signed-in Pro/Max subscription — not API credits.
//
// Escape hatch: LOOPHARNESS_USE_API=1 lets an API key flow through instead
// (ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN, or a key stored by an older
// `loopharness login`), billing pay-per-token to the Console org.
export const USE_API = process.env.LOOPHARNESS_USE_API === "1";

const ENV_API_KEY_WAS_SET = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

export function storedApiKey() {
  try {
    const creds = JSON.parse(fs.readFileSync(CREDENTIALS_FILE, "utf8"));
    return creds.apiKey || null;
  } catch {
    return null;
  }
}

if (USE_API) {
  if (!ENV_API_KEY_WAS_SET) {
    const stored = storedApiKey();
    if (stored) process.env.ANTHROPIC_API_KEY = stored;
  }
} else {
  // An inherited API key would silently flip billing from the subscription to
  // API credits — strip it so the harness always uses the Claude Code login.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
}

function claudeCodeAccount() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".claude.json"), "utf8"));
    return cfg.oauthAccount ?? null;
  } catch {
    return null;
  }
}

export function authStatus() {
  if (USE_API) {
    if (process.env.ANTHROPIC_API_KEY) return "API key (LOOPHARNESS_USE_API=1 — bills API credits)";
    if (process.env.ANTHROPIC_AUTH_TOKEN) return "ANTHROPIC_AUTH_TOKEN (LOOPHARNESS_USE_API=1)";
    return "LOOPHARNESS_USE_API=1 but no API key found — set ANTHROPIC_API_KEY or unset the flag";
  }
  const account = claudeCodeAccount();
  if (account?.emailAddress) {
    const note = ENV_API_KEY_WAS_SET ? "; ignoring API key from env" : "";
    return `Claude Code login: ${account.emailAddress} (subscription usage${note})`;
  }
  return `none — run \`loopharness login\` (config dir: ${HOME})`;
}

function claudeExecutable() {
  const which = spawnSync("which", ["claude"], { encoding: "utf8" });
  if (which.status === 0) return { cmd: which.stdout.trim(), viaNode: false };
  try {
    const require = createRequire(import.meta.url);
    const sdkDir = path.dirname(require.resolve("@anthropic-ai/claude-agent-sdk"));
    const cli = path.join(sdkDir, "cli.js");
    if (fs.existsSync(cli)) return { cmd: cli, viaNode: true };
  } catch {}
  return null;
}

/** Interactive login: opens Claude Code so the user can sign in with /login. */
export async function login() {
  const claude = claudeExecutable();
  if (!claude) {
    throw new Error(
      "Claude Code not found. Install it (npm install -g @anthropic-ai/claude-code) and run `claude` once to sign in."
    );
  }
  console.log("Opening Claude Code — type /login there to sign in with your Claude subscription,");
  console.log("then /exit to come back. loopharness will reuse that login automatically.\n");
  const result = claude.viaNode
    ? spawnSync(process.execPath, [claude.cmd], { stdio: "inherit" })
    : spawnSync(claude.cmd, [], { stdio: "inherit" });
  if (result.status !== 0 && result.status !== null) {
    console.log("(Claude Code exited with an error — check the login and try again.)");
  }
  if (!claudeCodeAccount()) {
    throw new Error("Still no Claude Code login found. Run `claude`, type /login, and complete the browser flow.");
  }
  console.log(`✓ Logged in. loopharness will use: ${authStatus()}`);
}

/**
 * Verifies a usable credential exists before running agent turns.
 * Subscription mode needs a Claude Code login; API mode needs a key.
 */
export async function ensureAuth({ interactive = true } = {}) {
  if (USE_API) {
    if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return;
    throw new Error("LOOPHARNESS_USE_API=1 but no ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN is set.");
  }
  if (claudeCodeAccount()) return;
  if (!interactive) {
    throw new Error("No Claude Code login found. Run `loopharness login` (or `claude` + /login) first.");
  }
  console.log("No Claude Code login found — let's get you signed in.\n");
  await login();
}
