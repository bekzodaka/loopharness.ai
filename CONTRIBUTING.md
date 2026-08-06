# Contributing to loopharness

Thanks for helping out. loopharness is a small, dependency-light Node project, and we'd like to keep it that way.

## Getting set up

```sh
git clone https://github.com/bekzodaka/loopharness.ai
cd loopharness.ai
npm install
npm test
```

Run the CLI locally without installing globally:

```sh
node bin/loopharness.js
```

Use a throwaway state directory while developing so you don't touch your real loops:

```sh
LOOPHARNESS_HOME=$(mktemp -d) node bin/loopharness.js
```

## Project layout

| Path | What lives here |
|------|-----------------|
| `bin/loopharness.js` | CLI entry point + subcommand dispatch |
| `src/store.js` | loop persistence, validation, logs (no network) |
| `src/tools.js` | the agent toolset — core tools + loop primitives |
| `src/agent.js` | one agentic tool-loop turn against the Anthropic API |
| `src/loop.js` | running an iteration, checking end conditions, scheduling |
| `src/daemon.js` | the background scheduler |
| `src/repl.js` | the AI chat (root loop) + slash commands |
| `src/auth.js` | Anthropic login / credential resolution |
| `test/` | `node:test` unit tests |

## Guidelines

- **Keep the dependency footprint tiny.** The only runtime dependency is the Anthropic SDK. Prefer Node built-ins.
- **`store.js` and `tools.js` stay testable without the network.** Anything that calls the API belongs in `agent.js` / `loop.js`, which the offline tests don't exercise.
- **Preserve the loop model.** finite loops always require a user-specified end condition; endless loops never have one. Don't add a code path that invents an end condition for the user.
- **Match the surrounding style** — ES modules, no build step, no TypeScript.
- **Add a test** for any change to `store.js` or `tools.js`.

## Before opening a PR

```sh
npm test
```

Then describe *what* changed and *why* in the PR body. Small, focused PRs get reviewed fastest.

## Reporting bugs & ideas

Open an [issue](https://github.com/bekzodaka/loopharness.ai/issues) using one of the templates. For anything security-sensitive, please don't file a public issue — email the maintainer instead.
