import { test } from "node:test";
import assert from "node:assert/strict";
import { reset, timeout, readSlice } from "../src/lib/db";
import { full } from "../src/lib/model";

test("a late deadline cannot poison a replacement generation", async () => {
  const pending = timeout(new Promise(() => {}), 10);
  reset();
  await assert.rejects(pending);
  // No network or browser worker. A fresh generation must attempt its own fetch.
  const original = globalThis.fetch;
  let called = false;
  try {
    globalThis.fetch = async () => {
      called = true;
      throw Error("offline fixture");
    };
    await assert.rejects(readSlice(full), /offline fixture/);
    assert.ok(called);
  } finally {
    globalThis.fetch = original;
    reset();
  }
});

test("delayed initialization cannot invalidate a restarted connection", async () => {
  const original = globalThis.fetch;
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  try {
    globalThis.fetch = async () => {
      started();
      await delayed;
      throw Error("old failure");
    };
    const old = readSlice(full);
    await entered;
    reset();
    release();
    await assert.rejects(old);
    globalThis.fetch = async () => {
      throw Error("new attempt");
    };
    await assert.rejects(readSlice(full), /new attempt/);
  } finally {
    globalThis.fetch = original;
    reset();
  }
});
