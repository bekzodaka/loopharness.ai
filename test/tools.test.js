import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopharness-tools-"));
process.env.LOOPHARNESS_HOME = tmp;

const { executeTool, allTools, CORE_TOOLS, LOOP_TOOLS } = await import("../src/tools.js");
const store = await import("../src/store.js");

test("toolset exposes the Agent-SDK-style core tools", () => {
  const names = CORE_TOOLS.map((t) => t.name);
  for (const t of ["bash", "read", "write", "edit", "glob", "grep"]) {
    assert.ok(names.includes(t), `missing core tool ${t}`);
  }
});

test("toolset exposes the loop primitives", () => {
  const names = LOOP_TOOLS.map((t) => t.name);
  for (const t of ["spawn_loop", "wait_for_loop", "list_loops", "stop_loop"]) {
    assert.ok(names.includes(t), `missing loop tool ${t}`);
  }
});

test("bash tool runs a command", async () => {
  const out = await executeTool("bash", { command: "echo hello-loops" });
  assert.match(out, /hello-loops/);
});

test("write then read round-trips a file", async () => {
  const p = path.join(tmp, "note.txt");
  await executeTool("write", { file_path: p, content: "line one\nline two\n" });
  const out = await executeTool("read", { file_path: p });
  assert.match(out, /line one/);
  assert.match(out, /line two/);
});

test("edit replaces an exact string", async () => {
  const p = path.join(tmp, "edit.txt");
  await executeTool("write", { file_path: p, content: "foo bar baz" });
  await executeTool("edit", { file_path: p, old_string: "bar", new_string: "QUX" });
  assert.equal(fs.readFileSync(p, "utf8"), "foo QUX baz");
});

test("spawn_loop provisions a finite child with a parent", async () => {
  const out = await executeTool(
    "spawn_loop",
    {
      name: "child",
      type: "finite",
      interval_seconds: 10,
      action_kind: "bash",
      bash_script: "echo tick",
      end_kind: "max_runs",
      end_max_runs: 2,
    },
    { loopId: "parent123" }
  );
  const id = out.match(/loop (\w+)/)[1];
  const loop = store.getLoop(id);
  assert.equal(loop.type, "finite");
  assert.equal(loop.parentId, "parent123");
  assert.deepEqual(loop.endCondition, { kind: "max_runs", count: 2 });
});

test("wait_for_loop rejects endless loops", async () => {
  const loop = store.createLoop({
    name: "forever",
    type: "endless",
    action: { kind: "bash", script: "true" },
  });
  await assert.rejects(() => executeTool("wait_for_loop", { loop_id: loop.id }), /endless/);
});

test("allTools includes server-side web tools", () => {
  const types = allTools().map((t) => t.type).filter(Boolean);
  assert.ok(types.includes("web_search_20260209"));
  assert.ok(types.includes("web_fetch_20260209"));
});
