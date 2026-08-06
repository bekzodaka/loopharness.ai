import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopharness-tools-"));
process.env.LOOPHARNESS_HOME = tmp;

const { executeTool, LOOP_TOOLS } = await import("../src/tools.js");
const store = await import("../src/store.js");

test("toolset exposes the loop primitives", () => {
  const names = LOOP_TOOLS.map((t) => t.name);
  for (const t of ["spawn_loop", "wait_for_loop", "list_loops", "get_loop", "stop_loop", "read_loop_log"]) {
    assert.ok(names.includes(t), `missing loop tool ${t}`);
  }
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

test("stop_loop stops and can delete a loop", async () => {
  const loop = store.createLoop({
    name: "stoppable",
    type: "endless",
    action: { kind: "bash", script: "true" },
  });
  await executeTool("stop_loop", { loop_id: loop.id });
  assert.equal(store.getLoop(loop.id).status, "stopped");
  await executeTool("stop_loop", { loop_id: loop.id, delete: true });
  assert.equal(store.getLoop(loop.id), null);
});
