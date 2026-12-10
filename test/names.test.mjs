// open_drawing create: true: where a new drawing goes, and that an existing one is found, never replaced.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planDrawing } from "../src/main/lib/names.ts";

const list = { folders: ["Pricing"], files: [{ name: "hrway.id redesign", folder: "Pricing" }, { name: "Notes", folder: null }] };

test("planDrawing: existing drawings match without letter case and keep their stored name", () => {
  assert.deepEqual(planDrawing("pricing/HRWAY.id Redesign", list), { folder: "Pricing", name: "hrway.id redesign", exists: true });
  assert.deepEqual(planDrawing("notes", list), { folder: null, name: "Notes", exists: true });
});

test("planDrawing: new drawings land in the existing folder, a new folder, or the top level", () => {
  assert.deepEqual(planDrawing("pricing/New", list), { folder: "Pricing", name: "New", exists: false });
  assert.deepEqual(planDrawing("Plans/Q1.excalidraw", list), { folder: "Plans", name: "Q1", exists: false });
  assert.deepEqual(planDrawing("Loose", list), { folder: null, name: "Loose", exists: false });
  assert.deepEqual(planDrawing("a:b", list), { folder: null, name: "a-b", exists: false }, "cleaned like the gallery cleans names");
  assert.deepEqual(planDrawing("Notes", { folders: [], files: [{ name: "Notes", folder: "X" }] }).exists, false, "a same name in another folder is another drawing");
});

test("planDrawing: refuses what the gallery cannot hold", () => {
  assert.throws(() => planDrawing("a/b/c", list), /Only one folder level/);
  assert.throws(() => planDrawing("", list), /empty or reserved/);
  assert.throws(() => planDrawing(".history/x", list), /empty or reserved/);
  assert.throws(() => planDrawing("Pricing/.thumbs", list), /empty or reserved/);
});
