# loopharness

**Give your terminal a background process that never sleeps.** loopharness is an AI chat CLI where you spin up *loops* — long-lived agents that wake on an interval, do a task with real tools, and either run forever or stop when a condition you set is met.

```
brew install bekzodaka/tap/loopharness
loopharness            # reuses your Claude Code login (subscription), drops you into the chat
```

> "Check my deploy every 2 minutes and ping me on Slack if it goes red, until it's green for 3 checks in a row."
> loopharness turns that sentence into a running loop.

---

## The core idea: a loop is not a tool

Most agent frameworks give the model *tools*. loopharness adds one new primitive above tools: the **loop**.

A **loop** is a long-lived agent. Every `interval_seconds` it wakes, runs its **action** (an agent turn with the full toolset, or a bash script), and — if it's finite — checks whether it's done.

There are exactly two kinds:

| Type | Ends? | End condition |
|------|-------|---------------|
| **endless** | never | none — runs until you stop it |
| **finite** | yes | **you specify it**: a date, a bash script that exits 0, an AI-judged yes/no question, or a max run count |

The chat you type into is itself the **root loop** — a finite loop whose end condition is "one turn." It gets re-provisioned on every message you send, does its work, and hands control back to the prompt.

Loops compose. Any loop — endless or finite — can **spawn** finite child loops, and can **halt and wait** for a child to finish before continuing (`wait_for_loop`). That makes a finite loop usable like a subagent: longer-lived than a tool call, but you still get its final result back. A finite loop that spawns finite loops that spawn finite loops is a normal thing to build here.

```
you type a message
   └─ root loop (finite: ends after 1 turn)
        ├─ spawn_loop → "watch-inbox" (endless)
        │                   └─ each run: spawn_loop → "draft-reply" (finite, max_runs: 1)
        │                                 └─ wait_for_loop → result flows back up
        └─ replies to you, waits for your next message
```

## Tools

Every loop's agent gets the same toolset — the Claude Agent SDK built-ins plus loopharness's loop primitives:

- **Files & shell:** `bash`, `read`, `write`, `edit`, `glob`, `grep`
- **Web (server-side):** `web_search`, `web_fetch`
- **Loops:** `spawn_loop`, `wait_for_loop`, `list_loops`, `get_loop`, `stop_loop`, `read_loop_log`

## Install

**Homebrew (recommended):**

```sh
brew install bekzodaka/tap/loopharness
```

**npm:**

```sh
npm install -g loopharness
```

**From source:**

```sh
git clone https://github.com/bekzodaka/loopharness.ai
cd loopharness.ai && npm install && npm link
```

Requires Node.js ≥ 18.17.

## First run

```sh
loopharness
```

loopharness runs every agent turn through the [Claude Code](https://claude.com/claude-code) harness (via the Claude Agent SDK), so it **reuses your Claude Code login and bills your Claude Pro/Max subscription** — no API key and no per-token charges.

- If you already use Claude Code on this machine, there is nothing to set up.
- Otherwise `loopharness login` opens Claude Code so you can sign in with `/login`.

To bill Anthropic API credits instead of the subscription, set `LOOPHARNESS_USE_API=1` and export `ANTHROPIC_API_KEY`.

## Using it

Type plain English to the assistant, or use slash commands:

```
› check the RSS feed at https://example.com/feed.xml every 5 minutes and
  save any new entry titles to ~/feed.txt — keep doing this all day, stop at 6pm

Provisioned loop a1b2c3c4 ("rss-watch", finite, every 300s).
End condition: date 2026-08-06T18:00:00-07:00. Start the daemon with `loopharness start`
so it runs after you close the chat.
```

| Command | Does |
|---------|------|
| `/loops` | list all loops |
| `/show <id>` | full definition of a loop |
| `/log <id> [n]` | last n journal lines of a loop |
| `/stop <id>` | stop a loop |
| `/delete <id>` | delete a loop |
| `/start` · `/stopdaemon` | start / stop the background daemon |
| `/status` | daemon + auth status |
| `/exit` | quit the chat (loops keep running) |

## The daemon

The chat drives loops inline while it's open. To keep loops running after you close the chat, start the background daemon:

```sh
loopharness start     # detached background process
loopharness stop
loopharness status
```

The daemon ticks every couple of seconds, runs each active loop when it's due, and journals every iteration to `~/.loopharness/logs/<id>.log`. State lives in `~/.loopharness/` (override with `LOOPHARNESS_HOME`).

## How a finite loop ends

After each run, a finite loop checks its end condition:

- **date** — stop once the given ISO 8601 timestamp has passed.
- **max_runs** — stop after N runs.
- **bash** — run a script; exit code `0` means done.
- **agent** — a model judges a yes/no question against the loop's journal; "yes" means done.

Endless loops skip this check entirely and run until you stop them.

## Configuration

| Env var | Default | Meaning |
|---------|---------|---------|
| `LOOPHARNESS_HOME` | `~/.loopharness` | state, logs, credentials |
| `LOOPHARNESS_MODEL` | `claude-opus-5` | model used by loop agents |
| `LOOPHARNESS_USE_API` | — | set to `1` to bill API credits instead of the Claude subscription |
| `ANTHROPIC_API_KEY` | — | API key for `LOOPHARNESS_USE_API=1` (ignored otherwise) |

## Contributing

Issues and PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Run the tests with `npm test`.

## License

[MIT](LICENSE) © Bekhzod Akilov
