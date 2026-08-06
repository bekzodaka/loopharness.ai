import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isolate the store to a temp dir before importing it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopharness-test-"));
process.env.LOOPHARNESS_HOME = tmp;

const store = await import("../src/store.js");

test("creates and reads back a finite loop", () => {
  const loop = store.createLoop({
    name: "nightly",
    type: "finite",
    intervalSeconds: 30,
    action: { kind: "bash", script: "echo hi" },
    endCondition: { kind: "max_runs", count: 3 },
  });
  assert.equal(loop.type, "finite");
  assert.equal(loop.status, "active");
  assert.equal(loop.runCount, 0);
  assert.deepEqual(store.getLoop(loop.id).endCondition, { kind: "max_runs", count: 3 });
});

test("accepts 'temporary' as an alias for 'finite'", () => {
  const loop = store.createLoop({
    name: "temp",
    type: "temporary",
    action: { kind: "bash", script: "true" },
    endCondition: { kind: "date", at: "2999-01-01T00:00:00Z" },
  });
  assert.equal(loop.type, "finite");
});

test("endless loop needs no end condition", () => {
  const loop = store.createLoop({
    name: "watcher",
    type: "endless",
    action: { kind: "agent", prompt: "check things" },
  });
  assert.equal(loop.type, "endless");
  assert.equal(loop.endCondition, undefined);
});

test("finite loop without an end condition is rejected", () => {
  assert.throws(
    () => store.createLoop({ name: "bad", type: "finite", action: { kind: "bash", script: "true" } }),
    /finite loops require an endCondition/
  );
});

test("endless loop with an end condition is rejected", () => {
  assert.throws(
    () =>
      store.createLoop({
        name: "bad",
        type: "endless",
        action: { kind: "bash", script: "true" },
        endCondition: { kind: "max_runs", count: 1 },
      }),
    /endless loops cannot have an endCondition/
  );
});

test("interval below the minimum is rejected", () => {
  assert.throws(
    () =>
      store.createLoop({
        name: "fast",
        type: "endless",
        intervalSeconds: 1,
        action: { kind: "bash", script: "true" },
      }),
    /intervalSeconds must be/
  );
});

test("bad date end condition is rejected", () => {
  assert.throws(
    () =>
      store.createLoop({
        name: "bad-date",
        type: "finite",
        action: { kind: "bash", script: "true" },
        endCondition: { kind: "date", at: "not-a-date" },
      }),
    /valid ISO 8601/
  );
});

test("isTerminal distinguishes terminal states", () => {
  assert.equal(store.isTerminal("completed"), true);
  assert.equal(store.isTerminal("failed"), true);
  assert.equal(store.isTerminal("stopped"), true);
  assert.equal(store.isTerminal("active"), false);
  assert.equal(store.isTerminal("running"), false);
});

test("list, log, and delete round-trip", () => {
  const before = store.listLoops().length;
  const loop = store.createLoop({
    name: "throwaway",
    type: "endless",
    action: { kind: "bash", script: "true" },
  });
  assert.equal(store.listLoops().length, before + 1);
  store.appendLog(loop.id, "run #1: did a thing");
  assert.match(store.readLog(loop.id), /did a thing/);
  assert.equal(store.deleteLoop(loop.id), true);
  assert.equal(store.getLoop(loop.id), null);
});
