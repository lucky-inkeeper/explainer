// The Notation is one table: the prompt block is rendered from it and classify() is what the legend, the layout checks and the eval use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KINDS, NOTATION, TOOLS, agentInstructions, borderFor, classify, confusable, contrast, harsh, isFocal, legendItems, notationWarnings } from "../src/shared/tools.ts";

test("the MCP instructions carry every color of the table and fit Claude Code's 2048-char cap", () => {
  const text = agentInstructions();
  for (const k of KINDS) assert.ok(text.includes(k.color), k.label);
  for (const c of [NOTATION.section.color, NOTATION.note.color, NOTATION.item.color, ...NOTATION.focusExamples]) assert.ok(text.includes(c), c);
  for (const s of ["focalReason", "fillReason", "goal", "create: true"]) assert.ok(text.includes(s), s);
  assert.ok(text.length <= 2048, `instructions are ${text.length} chars`);
  for (const t of TOOLS) assert.ok(t.description.length <= 2048, `${t.name} description is ${t.description.length} chars`);
  assert.ok(TOOLS.find((t) => t.name === "draw_mermaid").description.includes("classDef db fill:#b2f2bb;"));
});

test("classify names kinds, sections and notes; fill matching ignores case", () => {
  assert.equal(classify({ type: "ellipse", backgroundColor: "#FFEC99" }), "User action");
  assert.equal(classify({ type: "rectangle", backgroundColor: "#f8f9fa" }), "section");
  assert.equal(classify({ type: "text", strokeColor: "#868e96", fontSize: 16 }), "note");
  assert.equal(classify({ type: "text", strokeColor: "#868e96", fontSize: 14 }), null, "a section title is not a note");
  assert.equal(classify({ type: "text", strokeColor: "#868e96", fontSize: 16, containerId: "x" }), null, "a label is not a note");
  assert.equal(classify({ type: "arrow" }), null);
  assert.equal(classify({ type: "rectangle", backgroundColor: "#FFFFFF" }), "Item");
  assert.equal(isFocal({ type: "rectangle", strokeColor: "#E8590C" }), false, "a color alone is not a focus");
  assert.equal(isFocal({ type: "rectangle", strokeColor: "#0072b2", customData: { focalReason: "Biggest cost" } }), true);
  assert.equal(isFocal({ type: "rectangle", focalReason: "Biggest cost" }), true, "a skeleton prop counts too");
});

test("color math: darker border, contrast, color-blind look-alikes, harsh colors", () => {
  const b = borderFor("#a5d8ff");
  assert.ok(contrast(b, "#a5d8ff") >= 3, `border ${b} stands out from its fill`);
  assert.notEqual(b, "#1e1e1e", "a filled box does not get black");
  assert.equal(borderFor(null), "#1e1e1e");
  assert.equal(confusable("#d55e00", "#0072b2"), null, "Okabe-Ito vermillion and blue stay apart");
  for (const c of NOTATION.focusExamples) assert.ok(contrast(c, "#ffffff") >= 3, `${c} stands out on an Item box`);
  assert.equal(confusable("#d62728", "#2ca02c"), "deuteranopia", "red and green merge for deutan readers");
  assert.ok(confusable("#e69f00", "#e8a000"), "near-equal colors look alike to everyone");
  assert.equal(harsh("#ff0000", "border"), "neon");
  for (const c of NOTATION.focusExamples) assert.equal(harsh(c, "border"), null, `${c}, a suggested focus color, is not harsh`);
  assert.ok(harsh("#1971c2", "fill"), "a strong fill behind text");
  assert.equal(harsh("#ffe8cc", "fill"), null, "a soft tint is fine");
});

test("legendItems: only differences that separate something, labeled by their meaning", () => {
  const box = (id, fill, extra = {}) => ({ id, type: "rectangle", backgroundColor: fill, width: 120, height: 60, ...extra });
  assert.deepEqual(legendItems([box("a", "#ffffff"), box("b", "#ffffff")]), [], "plain boxes: no legend");
  assert.deepEqual(legendItems([box("a", "#a5d8ff"), box("b", "#a5d8ff")]), [], "one kind everywhere separates nothing");
  const two = legendItems([box("a", "#a5d8ff"), box("b", "#ffffff")]).map((i) => i.label);
  assert.deepEqual(two, ["System / process"], "Item is a group but never listed");
  const focus = legendItems([box("a", "#ffffff", { strokeColor: "#0072b2", customData: { focalReason: "Biggest cost item" } }), box("b", "#ffffff")]).map((i) => i.label);
  assert.deepEqual(focus, ["Biggest cost item"], "the legend says the reason, never Focal");
  const reasoned = legendItems([box("a", "#d3f9d8", { customData: { fillReason: "Within budget" } }), box("b", "#ffffff")]).map((i) => i.label);
  assert.deepEqual(reasoned, ["Within budget"]);
  const arrows = (styles) => styles.map((s, i) => ({ id: `r${i}`, type: "arrow", strokeStyle: s }));
  assert.deepEqual(legendItems(arrows(["solid", "solid"])), [], "one arrow style: no arrow items");
  assert.equal(legendItems(arrows(["solid", "dashed"])).length, 2);
});

test("notationWarnings: meanings and colors (ADR-0011)", () => {
  const box = (id, fill, extra = {}) => ({ id, type: "rectangle", backgroundColor: fill, fillStyle: "solid", width: 120, height: 60, ...extra });
  const w = (els) => notationWarnings(els, { framed: true }).join("\n");
  assert.match(w([box("a", "#ffffff", { strokeColor: "#0072b2" })]), /border #0072b2 has no meaning/);
  assert.match(w([box("a", "#ffffff", { strokeColor: "#0072b2", customData: { focalReason: "X" } }), box("b", "#ffffff", { strokeColor: "#0072b2", customData: { focalReason: "Y" } }), box("c", "#ffffff")]), /has 2 meanings/);
  assert.match(w([box("a", "#ffffff", { strokeColor: "#0072b2", customData: { focalReason: "X" } }), box("b", "#ffffff", { strokeColor: "#e69f00", customData: { focalReason: "X" } }), box("c", "#ffffff")]), /one meaning, one color/);
  assert.match(w([box("a", "#ffffff", { strokeColor: "#d62728", customData: { focalReason: "X" } }), box("b", "#ffffff", { strokeColor: "#2ca02c", customData: { focalReason: "Y" } }), box("c", "#ffffff"), box("d", "#ffffff"), box("e", "#ffffff")]), /look alike \(deuteranopia\)/);
  assert.match(w([box("a", "#a5d8ff"), box("b", "#a5d8ff"), box("c", "#a5d8ff")]), /every box is System \/ process/);
  assert.match(w([box("a", "#ffffff", { strokeColor: "#0072b2", customData: { focalReason: "X" } }), box("b", "#ffffff", { strokeColor: "#0072b2", customData: { focalReason: "X" } }), box("c", "#ffffff")]), /looks like a group/);
  assert.match(w([box("a", "#123456")]), /has no meaning; give fillReason/);
  assert.match(w([box("a", "#ff0000", { customData: { fillReason: "Over budget" } })]), /neon/);
  assert.match(w([box("a", "#ffffff"), { id: "n", type: "text", strokeColor: "#868e96", fontSize: 16, width: 400, height: 200 }]), /notes take more space/);
  assert.equal(w([box("a", "#a5d8ff", { strokeColor: borderFor("#a5d8ff") }), box("b", "#ffffff", { strokeColor: "#1e1e1e" }), box("c", "#ffffff", { strokeColor: "#0072b2", customData: { focalReason: "💡 Check this" } })]), "", "plain borders and one reasoned focus pass");
});

test("notationWarnings: a clean diagram passes; each broken rule is named", () => {
  const ok = [
    { id: "u", type: "ellipse", backgroundColor: "#ffec99", fillStyle: "solid" },
    { id: "d", type: "diamond", backgroundColor: "#ffd8a8", fillStyle: "solid" }, { id: "dl", type: "text", containerId: "d", text: "Valid?" },
    { id: "db", type: "rectangle", backgroundColor: "#b2f2bb", fillStyle: "solid", roundness: { type: 3 } }, { id: "dbl", type: "text", containerId: "db", text: "DB: users" },
    { id: "a", type: "arrow", x: 0, y: 0, points: [[0, 0], [100, 0]] },
  ];
  assert.deepEqual(notationWarnings(ok, { framed: true }), []);
  const bad = [
    { id: "x", type: "rectangle", backgroundColor: "#123456", fillStyle: "solid" },
    { id: "u", type: "rectangle", backgroundColor: "#ffec99", fillStyle: "hachure" },
    { id: "d", type: "diamond", backgroundColor: "#ffd8a8", fillStyle: "solid" }, { id: "dl", type: "text", containerId: "d", text: "Valid" },
    { id: "db", type: "rectangle", backgroundColor: "#b2f2bb", fillStyle: "solid" }, { id: "dbl", type: "text", containerId: "db", text: "users" },
    { id: "a", type: "arrow", x: 0, y: 0, points: [[0, 0], [100, 80]] },
  ];
  const w = notationWarnings(bad).join("\n");
  for (const s of ["#123456 has no meaning", "must be a ellipse", 'fillStyle must be "solid"', 'ends with "?"', "roundness", '"DB: "', "arrow a is diagonal", "needs the frame param"]) assert.ok(w.includes(s), s);
  assert.deepEqual(notationWarnings([{ id: "a", type: "arrow", elbowed: true, x: 0, y: 0, points: [[0, 0], [100, 80]] }]), [], "an elbowed arrow is routed by the app");
});
