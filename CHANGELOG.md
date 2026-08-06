# Changelog

## 0.1.0

- Initial release.
- AI chat CLI (root loop) with slash commands.
- Two loop types: **endless** and **finite** (with user-specified end conditions: date, bash exit-0, AI-judged, or max runs).
- Loops compose: any loop can spawn finite child loops and `wait_for_loop` on them like long-lived subagents.
- Claude Agent SDK-style toolset: bash, read, write, edit, glob, grep, web_search, web_fetch, plus loop primitives.
- Background daemon that schedules and journals loop runs.
- Anthropic login via `ant auth login` (browser) or API key.
