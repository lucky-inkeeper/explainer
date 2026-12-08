/** Canvas MCP tools. Served in-process over claude's stdio control channel; executed in the renderer. */
export const CANVAS_SERVER = "canvas";

/**
 * The Notation: one symbol per kind, fixed in every diagram. The NOTATION block of the system prompt, the legend strip, the layout
 * checks and the eval metrics all read this table; a color lives nowhere else.
 */
export const KINDS: { color: string; label: string; type: "rectangle" | "ellipse" | "diamond"; strokeStyle?: "dashed"; rounded?: boolean; strokeWidth?: number; prompt: string; colorName: string; hint?: string; mermaid?: string }[] = [
  { color: "#ffec99", label: "User action", type: "ellipse", prompt: "User action", colorName: "yellow", mermaid: "user" },
  { color: "#a5d8ff", label: "System / process", type: "rectangle", prompt: "System / process", colorName: "blue", mermaid: "sys" },
  { color: "#ffd8a8", label: "Decision", type: "diamond", prompt: "Decision", colorName: "orange", hint: 'label ends with "?"', mermaid: "dec" },
  { color: "#d0bfff", label: "Data", type: "rectangle", strokeStyle: "dashed", prompt: "Input / output data", colorName: "purple", mermaid: "data" },
  { color: "#b2f2bb", label: "Database", type: "rectangle", rounded: true, prompt: "Database / storage", colorName: "green", hint: 'label starts with "DB: "', mermaid: "db" },
  { color: "#ffc9c9", label: "External service", type: "rectangle", strokeWidth: 2, prompt: "External service", colorName: "red", mermaid: "ext" },
  { color: "#e9ecef", label: "Module / file", type: "rectangle", prompt: "Module / file / component (code maps)", colorName: "grey" },
];
/** A plain box: no kind, no meaning, never in the legend (ADR-0011). */
export const ITEM = "#ffffff";
/** The border Excalidraw and older diagrams use; still accepted as a plain border. */
export const INK = "#1e1e1e";
export const NOTATION = {
  kinds: KINDS,
  item: { color: ITEM },
  section: { color: "#f8f9fa" },
  note: { color: "#868e96", fontFamily: 102, fontSize: 16, maxWidth: 320 },
  /** Focus colors the agent may pick: Okabe-Ito blue and vermillion stay apart for color-blind readers and pass 3:1 on white. Examples, not a list. */
  focusExamples: ["#0072B2", "#D55E00"],
  legendGroup: "legend-",
};
const SHAPE_TYPES = ["rectangle", "ellipse", "diamond", "image"];
const lc = (c?: string | null) => (c ?? "").toLowerCase();

// ---- color math (ADR-0011): borders, contrast, color-blind simulation, harsh colors
type RGB = [number, number, number];
const rgb = (hex: string): RGB | null => {
  let h = lc(hex).replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/.test(h) ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB : null;
};
const hex = ([r, g, b]: RGB) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
function hsl([r, g, b]: RGB): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255], max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}
function fromHsl(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
/** The default border of a filled box: the same hue, calmer and darker. White (Item) gets a mid grey. */
export function borderFor(fill?: string | null): string {
  const c = fill && rgb(fill);
  if (!c) return INK;
  const [h, s, l] = hsl(c);
  return hex(fromHsl(h, Math.min(s, 0.55), l * 0.45));
}
const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = rgb(a), y = rgb(b);
  if (!x || !y) return 21;
  const [l1, l2] = [luminance(x), luminance(y)].sort((m, n) => n - m);
  return (l1 + 0.05) / (l2 + 0.05);
}
function lab(c: RGB): RGB {
  const [r, g, b] = c.map(lin);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const [x, y, z] = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883].map(f);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const deltaE = (a: RGB, b: RGB) => { const [p, q] = [lab(a), lab(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
/** Machado 2009, full severity, applied in linear RGB. */
const CVD: Record<string, number[][]> = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const unlin = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
const simulate = (c: RGB, m: number[][]): RGB => { const l = c.map(lin); return m.map((row) => unlin(Math.max(0, Math.min(1, row[0] * l[0] + row[1] * l[1] + row[2] * l[2])))) as RGB; };
/** Two colors that look alike: to everyone (delta E < 10) or under one color-blind simulation. Returns the vision type, or null. */
export function confusable(a: string, b: string): string | null {
  const x = rgb(a), y = rgb(b);
  if (!x || !y) return null;
  if (deltaE(x, y) < 10) return "normal vision";
  for (const [name, m] of Object.entries(CVD)) if (deltaE(simulate(x, m), simulate(y, m)) < 10) return name;
  return null;
}
/**
 * Colors that hurt the eye. ponytail: HSL thresholds, not a perceptual model; tune here when a pleasant color gets flagged.
 * neon: near-full saturation at mid lightness (#ff0000, #00ff00). strong fill: a saturated, dark-ish background behind text.
 */
export function harsh(color: string, as: "fill" | "border"): string | null {
  const c = rgb(color);
  if (!c) return null;
  const [, s, l] = hsl(c);
  if (s >= 0.95 && l >= 0.48 && l <= 0.62) return "neon"; // #ff0000, #00ff00, #ff00ff; Okabe-Ito #E69F00 (l 0.45) stays out
  if (as === "fill" && s > 0.6 && l < 0.7) return "strong fill (use a soft tint, lightness >= 70%)";
  return null;
}
/** A fill and its border that vibrate where they touch: both saturated, mid lightness, hues far apart. */
export function vibrates(fill: string, border: string): boolean {
  const a = rgb(fill), b = rgb(border);
  if (!a || !b) return false;
  const [h1, s1, l1] = hsl(a), [h2, s2, l2] = hsl(b), dh = Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2));
  return s1 > 0.8 && s2 > 0.8 && l1 > 0.35 && l1 < 0.65 && l2 > 0.35 && l2 < 0.65 && dh > 120;
}

type Classifiable = { type: string; backgroundColor?: string | null; strokeColor?: string | null; containerId?: string | null; fontSize?: number; customData?: Record<string, any> | null; focalReason?: string; fillReason?: string };
/** What an element is in the Notation: a kind label, "Item", "section", "note", or null. Shapes match on fill only (Mermaid renders a stadium as a rounded rectangle). */
export function classify(e: Classifiable): string | null {
  if (e.type === "text") return !e.containerId && lc(e.strokeColor) === NOTATION.note.color && (e.fontSize ?? 0) >= NOTATION.note.fontSize ? "note" : null;
  if (!SHAPE_TYPES.includes(e.type)) return null;
  if (lc(e.backgroundColor) === NOTATION.section.color) return "section";
  if (lc(e.backgroundColor) === ITEM) return "Item";
  return KINDS.find((k) => k.color === lc(e.backgroundColor))?.label ?? null;
}
/** The stated meanings of an element (customData after conversion, top-level props on a skeleton). */
export const reasons = (e: Classifiable) => ({ focal: (e.customData?.focalReason ?? e.focalReason ?? "").trim(), fill: (e.customData?.fillReason ?? e.fillReason ?? "").trim() });
/** A focus box: a shape with a stated focalReason. Its border color is the agent's pick. */
export const isFocal = (e: Classifiable) => SHAPE_TYPES.includes(e.type) && !!reasons(e).focal;
/** What a fill means in this diagram: its reason, else its kind; Item and sections mean nothing. undefined = a custom fill with no stated meaning. */
const fillMeaning = (e: Classifiable): string | null | undefined => {
  const r = reasons(e).fill, k = classify(e);
  if (r) return r;
  if (k === "Item" || k === "section") return null;
  return k ?? undefined;
};
const isLegendEl = (e: { groupIds?: string[] }) => (e.groupIds?.[0] ?? "").startsWith(NOTATION.legendGroup);
/** A box the meaning rules apply to: a drawn shape (not a marker dot <= 24 px, not a legend swatch, not an image). */
const meaningShapes = <T extends Classifiable & { isDeleted?: boolean; groupIds?: string[]; width?: number; height?: number }>(els: T[]) =>
  els.filter((e) => !e.isDeleted && !isLegendEl(e) && ["rectangle", "ellipse", "diamond"].includes(e.type) && Math.max(e.width ?? 99, e.height ?? 99) > 24);

export type LegendItem = { label: string; swatch?: { type: string; backgroundColor: string; strokeColor: string; strokeWidth: number; strokeStyle: string; rounded?: boolean } } | { label: string; arrow: { strokeStyle: string } };
/**
 * Legend items from meanings only (ADR-0011): a fill item when the diagram has 2+ fill groups (Item never listed), one item per focus
 * color with its reason, arrow styles only when solid and dashed both appear. Empty = no legend.
 */
export function legendItems(els: (Classifiable & { isDeleted?: boolean; groupIds?: string[]; width?: number; height?: number; strokeStyle?: string })[]): LegendItem[] {
  const shapes = meaningShapes(els).filter((e) => classify(e) !== "section");
  const items: LegendItem[] = [];
  const groups = new Map<string, string | null | undefined>();
  for (const e of shapes) { const f = lc(e.backgroundColor); if (f && f !== "transparent" && !groups.has(f)) groups.set(f, fillMeaning(e)); }
  if (groups.size >= 2) for (const [fill, meaning] of groups) {
    if (!meaning) continue;
    const k = KINDS.find((k) => k.color === fill);
    items.push({ label: meaning, swatch: { type: k?.type ?? "rectangle", backgroundColor: fill, strokeColor: borderFor(fill), strokeWidth: k?.strokeWidth ?? 1, strokeStyle: k?.strokeStyle ?? "solid", rounded: k?.rounded } });
  }
  const focus = new Map<string, string>();
  for (const e of shapes) { const r = reasons(e).focal, s = lc(e.strokeColor); if (r && !focus.has(s)) focus.set(s, r); }
  for (const [stroke, r] of focus) items.push({ label: r, swatch: { type: "rectangle", backgroundColor: "transparent", strokeColor: stroke, strokeWidth: 2, strokeStyle: "solid" } });
  const arrows = els.filter((e) => e.type === "arrow" && !e.isDeleted && !isLegendEl(e));
  const solid = arrows.some((a) => a.strokeStyle === "solid" || !a.strokeStyle), dashed = arrows.some((a) => a.strokeStyle === "dashed" || a.strokeStyle === "dotted");
  if (solid && dashed) items.push({ label: "Flow / call", arrow: { strokeStyle: "solid" } }, { label: "Async / optional / return", arrow: { strokeStyle: "dashed" } });
  return items;
}

type Lintable = Classifiable & { id: string; text?: string; width?: number; height?: number; endArrowhead?: string | null; startArrowhead?: string | null; strokeStyle?: string; strokeWidth?: number; fillStyle?: string; roundness?: unknown; groupIds?: string[]; isDeleted?: boolean; elbowed?: boolean; x?: number; y?: number; points?: number[][] };
/**
 * Notation warnings for a converted batch: the same feedback for every agent, whatever its client shows it.
 * `complete`: the batch is a new diagram (3+ shapes), so it needs the frame param.
 * Meaning rules (ADR-0011): every fill and border either is plain or has a stated reason; one color, one meaning; readable colors.
 * ponytail: checks fill, shape, label rules, meanings, colors and diagonals; spacing quality stays with the layout warnings.
 */
export function notationWarnings(els: Lintable[], opts: { framed?: boolean } = {}): string[] {
  const out: string[] = [];
  const live = els.filter((e) => !e.isDeleted && !isLegendEl(e));
  const label = (id: string) => live.find((t) => t.type === "text" && t.containerId === id)?.text?.trim() ?? "";
  const shapes = meaningShapes(live);
  for (const e of shapes) {
    const fill = lc(e.backgroundColor), stroke = lc(e.strokeColor), r = reasons(e);
    const filled = !!fill && fill !== "transparent" && fill !== NOTATION.section.color;
    // a border is plain (the darker shade of its fill, or the old ink) or it is a focus color with a reason
    if (!r.focal && stroke && stroke !== "transparent" && stroke !== INK && stroke !== lc(borderFor(filled ? fill : null)) && classify(e) !== "section")
      out.push(`${e.type} ${e.id}: border ${stroke} has no meaning; omit strokeColor (the app uses a darker shade of the fill) or give focalReason`);
    if (r.focal) {
      if (stroke === INK || (filled && stroke === lc(borderFor(fill)))) out.push(`${e.type} ${e.id}: focalReason needs a strokeColor you pick (e.g. ${NOTATION.focusExamples.join(" or ")})`);
      else {
        if (filled && contrast(stroke, fill) < 3) out.push(`${e.type} ${e.id}: focus border ${stroke} is too close to its fill ${fill} (contrast < 3:1)`);
        const like = KINDS.find((k) => confusable(stroke, k.color) === "normal vision");
        if (like) out.push(`${e.type} ${e.id}: focus border ${stroke} looks like the ${like.label} fill`);
        if (harsh(stroke, "border")) out.push(`${e.type} ${e.id}: focus border ${stroke} is ${harsh(stroke, "border")}; pick a softer color`);
        if (filled && vibrates(fill, stroke)) out.push(`${e.type} ${e.id}: fill ${fill} and border ${stroke} vibrate; pick a calmer pair`);
      }
    }
    if (!filled) continue;
    if (harsh(fill, "fill")) out.push(`${e.type} ${e.id}: fill ${fill} is ${harsh(fill, "fill")}`);
    const k = KINDS.find((k) => k.color === fill);
    if (!k && fill !== ITEM && !r.fill) { out.push(`${e.type} ${e.id}: fill ${fill} has no meaning; give fillReason, or use a kind or Item (${ITEM})`); continue; }
    if (e.fillStyle && e.fillStyle !== "solid") out.push(`${e.type} ${e.id}: fillStyle must be "solid"`);
    if (!k || r.fill) continue; // a stated reason replaces the kind rules
    if (e.type !== k.type) out.push(`${e.type} ${e.id}: ${k.label} must be a ${k.type}`);
    if (k.strokeStyle && e.strokeStyle !== k.strokeStyle) out.push(`${e.type} ${e.id}: ${k.label} must be ${k.strokeStyle}`);
    if (k.rounded && !e.roundness) out.push(`${e.type} ${e.id}: ${k.label} needs roundness {type: 3}`);
    if (k.strokeWidth && (e.strokeWidth ?? 1) < k.strokeWidth) out.push(`${e.type} ${e.id}: ${k.label} needs strokeWidth ${k.strokeWidth}`);
    if (k.label === "Decision" && !label(e.id).endsWith("?")) out.push(`diamond ${e.id}: a decision label ends with "?"`);
    if (k.label === "Database" && !label(e.id).startsWith("DB: ")) out.push(`${e.type} ${e.id}: a database label starts with "DB: "`);
  }
  // one color, one meaning; one meaning, one color (fills and focus borders alike)
  // ponytail: the kind palette is fixed and kinds also differ in shape, so for fills only pairs with a picked color get the look-alike check
  const oneToOne = (pairs: [string, string][], what: string, picked: (c: string) => boolean) => {
    const byColor = new Map<string, Set<string>>(), byMeaning = new Map<string, Set<string>>();
    for (const [c, m] of pairs) { (byColor.get(c) ?? byColor.set(c, new Set()).get(c)!).add(m); (byMeaning.get(m) ?? byMeaning.set(m, new Set()).get(m)!).add(c); }
    for (const [c, ms] of byColor) if (ms.size > 1) out.push(`${what} ${c} has ${ms.size} meanings (${[...ms].join(" / ")}); one color, one meaning`);
    for (const [m, cs] of byMeaning) if (cs.size > 1) out.push(`"${m}" uses ${cs.size} ${what} colors (${[...cs].join(", ")}); one meaning, one color`);
    const colors = [...byColor.keys()];
    for (let i = 0; i < colors.length; i++) for (let j = i + 1; j < colors.length; j++) {
      if (!picked(colors[i]) && !picked(colors[j])) continue;
      const v = confusable(colors[i], colors[j]);
      if (v) out.push(`${what} colors ${colors[i]} and ${colors[j]} look alike (${v}); pick colors further apart`);
    }
  };
  oneToOne(shapes.filter(isFocal).map((e) => [lc(e.strokeColor), reasons(e).focal]), "focus border", () => true);
  const fills = shapes.map((e) => [lc(e.backgroundColor), fillMeaning(e)] as [string, string | null | undefined]).filter((p): p is [string, string] => !!p[1] && p[0] !== "transparent" && p[0] !== NOTATION.section.color);
  oneToOne(fills, "fill", (c) => !KINDS.some((k) => k.color === c));
  // a kind color on every box separates nothing
  const kinds = shapes.filter((e) => classify(e) !== "section");
  const kindNames = new Set(kinds.map((e) => (reasons(e).fill ? "reason" : classify(e))));
  if (kinds.length >= 3 && kindNames.size === 1 && KINDS.some((k) => k.label === [...kindNames][0])) out.push(`every box is ${[...kindNames][0]}: one color separates nothing; use Item (${ITEM}) or kinds that differ`);
  const focal = kinds.filter(isFocal).length;
  if (kinds.length >= 3 && focal > kinds.length / 2) out.push(`${focal} of ${kinds.length} boxes are focus: this looks like a group, not a focus; use a section or a fill with fillReason`);
  const area = (e: Lintable) => (e.width ?? 0) * (e.height ?? 0);
  // the rest of the content counts here, free text and marker dots too: a timeline or journey is dots plus text labels by design
  // ponytail: box areas, not ink; good enough to catch a diagram that became a page of notes
  const noteArea = live.filter((e) => classify(e) === "note").reduce((s, e) => s + area(e), 0);
  const shapeArea = live.filter((e) => classify(e) !== "note" && !e.containerId && e.type !== "arrow" && e.type !== "line").reduce((s, e) => s + area(e), 0);
  if (noteArea > 0 && noteArea > shapeArea) out.push(`notes take more space than the shapes; let boxes and arrows carry the meaning`);
  for (const a of live) {
    if (a.type !== "arrow" || a.elbowed || !a.points) continue;
    if (a.endArrowhead === "dot" || a.startArrowhead === "dot") continue; // a note's leader may slant
    // ponytail: a slope under 24 px on the short axis reads as straight (shapes of different heights on one row)
    if (a.points.slice(1).some((p, i) => Math.min(Math.abs(p[0] - a.points![i][0]), Math.abs(p[1] - a.points![i][1])) > 24)) out.push(`arrow ${a.id} is diagonal: put its ends on one row or column, or use elbowed: true`);
  }
  if (!opts.framed && shapes.length >= 3) out.push(`a complete diagram (${shapes.length} shapes) needs the frame param`);
  return out;
}

const kindLine = (k: (typeof KINDS)[number]) => {
  const extra = k.strokeStyle ? `, ${k.strokeStyle}` : k.rounded ? ", roundness {type: 3}" : k.strokeWidth ? `, strokeWidth ${k.strokeWidth}` : "";
  return `- ${k.prompt}: ${k.type} ${k.color}${extra}${k.hint ? `, ${k.hint}` : ""}`;
};
const { note, section, item, focusExamples } = NOTATION;
const MERMAID_MAP = `Mermaid mapping: ([User action]) stadium, [System step] rectangle, {Decision?} diamond, [(DB: name)] cylinder, [/Input/] for data, plus classDef lines with the notation fills: ${KINDS.filter((k) => k.mermaid).map((k) => `classDef ${k.mermaid} fill:${k.color};`).join(" ")} then assign with ":::user" etc.`;

/**
 * Sent in the MCP initialize result: the only channel that reaches every agent since the in-app sidebar was removed.
 * Claude Code silently cuts server instructions at 2048 chars (test/notation.test.mjs guards the length).
 */
export const agentInstructions = () => `Explainer canvas: you answer by drawing; chat gets one status line.
DRAWINGS: a canvas the user names goes in \`drawing\` on every call. open_drawing lists them; create: true makes one.
New complete diagram: call get_diagram_rules, then get_diagram_rules with the type it names.
TEXT: labels 1-6 words, notes 1-2 lines; boxes, arrows, groups carry meaning. Never drop a fact the reader needs.
ICONS: one emoji first in a label when it names the thing faster (👤 🗄️ ☁️ 🔒 ⚙️ 📄 🌐); keep the words. Logos, screenshots: draw_image.
NOTATION: every visual difference has a stated meaning, else none (fillStyle "solid").
- Item (no kind): ${item.color}. Kinds only when the kind difference means something here:
${KINDS.map(kindLine).join("\n")}
- Other fill: fillReason ("Within budget"). One color, one meaning per diagram.
- Border: omit strokeColor (the app darkens the fill).
- Focus: focalReason ("Biggest cost item") + a soft, color-blind-safe strokeColor you pick (e.g. ${focusExamples.join(", ")}); one color per reason. Mark what matters in this conversation or your concern ("💡 ..."). None is fine.
- Note: text, strokeColor ${note.color}, fontFamily ${note.fontFamily}, fontSize ${note.fontSize}, width <= ${note.maxWidth}, no box, within 40px of its element or a dashed dot-end leader arrow.
- Section (lane, layer, group): rectangle ${section.color}, dashed, roughness 0, before its members, title fontSize 14 top-left, shared groupIds, 24px padding.
- Frame: one per diagram via the frame param, never nested.
- Arrows: solid = flow/call, dashed = async/optional/event; short verb labels; no diagonals.
- Legend: built by the app; never draw one. goal param (optional): the goal, when the conversation makes it clear.
- Fix every notation and overlap warning before you answer.`;

const skeletonDoc = `Element skeleton (Excalidraw convertToExcalidrawElements format). Types: rectangle, ellipse, diamond, text, arrow, line, frame.
Common props: id (string, give one so you can bind/update later), x, y, width, height, strokeColor (hex), backgroundColor (hex or "transparent"), fillStyle ("hachure"|"solid"|"cross-hatch"), strokeWidth (1|2|4), strokeStyle ("solid"|"dashed"|"dotted"), roughness (0|1|2), opacity (0-100), groupIds (string[]), frameId, link.
rectangle/ellipse/diamond: label: {text, fontSize?, textAlign?, verticalAlign?}. Text inside a shape auto-centers. fillReason / focalReason (string): the meaning of a picked fill or focus border; the legend shows it.
text: text, fontSize (16-28 typical), textAlign ("left"|"center"|"right"), width (the text wraps to it; x stays the left edge whatever the alignment). Omit fontFamily for hand-drawn font.
arrow: start: {id: "<shape id>"} and end: {id: "<shape id>"} to bind to shapes (no x/y/points needed), or x, y, points: [[0,0],[dx,dy]]. label: {text}. endArrowhead ("arrow"|"triangle"|"bar"|"dot"|null), startArrowhead. elbowed: true on a bound arrow = right-angle connector (the app routes it: leaves and enters through the facing sides, one bend pair).
line: x, y, points: [[0,0],[dx,dy],...].
frame: children: ["<id>", ...], name: "title".
Bind arrows to shapes in the SAME call (bindings need the shape in the same batch). Keep width >= 140 for labeled boxes, height >= 60. Leave 60-120px gaps.`;

const GOAL = { type: "string", description: "Optional: the diagram's goal in a few words, shown as one grey line under the title. Give it when the conversation makes the goal clear; skip it for a brainstorm." };

export const TOOLS = [
  {
    name: "draw_elements",
    description: `Draw new elements on the shared Excalidraw canvas. Before a new complete diagram, call get_diagram_rules (it returns the notation and the layout rules). Coordinates in your batch are relative to the batch; by default the app places the whole batch in the nearest free space (right of or below existing content, or next to the user's attached selection). ${skeletonDoc}`,
    inputSchema: {
      type: "object",
      properties: {
        elements: { type: "array", description: "Element skeletons", items: { type: "object" } },
        placement: {
          type: "string",
          enum: ["auto", "selection", "exact"],
          description: "auto (default): nearest free space, right of or below existing content. selection: right of the user's selected elements. exact: use your x/y as absolute scene coordinates (use read_canvas first).",
        },
        frame: { type: "string", description: "Diagram title. The app wraps the whole batch in one frame with this name. Use it for every complete diagram; do not add your own outer frame then." },
        goal: GOAL,
      },
      required: ["elements"],
    },
  },
  {
    name: "draw_mermaid",
    description:
      `Automatic layout for a diagram written in Mermaid (flowchart, sequence, class). Mermaid only places the boxes: the result becomes the same elements draw_elements makes, with the same checks, borders and legend. A diagram Mermaid can only render as a picture is refused: draw it with draw_elements. Best for structure: architecture, call flow, data flow, dependency graphs. Placed in free space like draw_elements. Returns created element ids (a node's id is its Mermaid name unless already on the canvas). ${MERMAID_MAP}`,
    inputSchema: {
      type: "object",
      properties: {
        definition: { type: "string", description: "Mermaid source, e.g. 'flowchart LR\\n A[Client] --> B[API]'. <br> in a label becomes a line break." },
        reasons: { type: "object", description: 'Meanings keyed by Mermaid node name, e.g. {"R": {"focalReason": "Your local rate"}} with that node\'s border color in a classDef stroke, or {"P1": {"fillReason": "Within budget"}}.', additionalProperties: { type: "object", properties: { focalReason: { type: "string" }, fillReason: { type: "string" } } } },
        placement: { type: "string", enum: ["auto", "selection"] },
        frame: { type: "string", description: "Diagram title. The app wraps the result in one frame with this name. Use it for every complete diagram." },
        goal: GOAL,
      },
      required: ["definition"],
    },
  },
  {
    name: "draw_image",
    description:
      "Put pictures (PNG or JPEG) on the canvas: screenshots, mockups, photos. Each image becomes an image element, with an optional caption text next to it. Give a path on disk (absolute; the app reads it) or a dataURL. Default size is half the pixel size (retina screenshots); pass width and/or height to override, the aspect ratio is kept. Max 4 MB per image; the picture is stored inside the drawing. Placed in free space like draw_elements. Returns the element ids and the file ids (sha1 of the bytes: the same picture twice shares one file). To swap a picture later: draw_image is not needed, call update_elements with the image element id and a new fileId from an earlier draw_image, or just draw_image again. Tip for browser screenshots: an element screenshot of some components comes back blank; take a viewport screenshot and crop it by getBoundingClientRect() x devicePixelRatio.",
    inputSchema: {
      type: "object",
      properties: {
        images: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Element id; generated (img-<hash8>) when omitted" },
              path: { type: "string", description: "Absolute path of a PNG or JPEG on disk" },
              dataURL: { type: "string", description: "data:image/png;base64,... when you already have one" },
              caption: { type: "string", description: "Short text drawn next to the picture" },
              width: { type: "number" },
              height: { type: "number" },
            },
          },
        },
        layout: { type: "string", enum: ["column", "row"], description: "column (default): pictures stacked, caption to the right of each. row: side by side, caption below (left-aligned)." },
        placement: { type: "string", enum: ["auto", "selection", "exact"], description: "Same as draw_elements. exact uses x/y you pass on each image." },
        frame: { type: "string", description: "Title: the app wraps the batch in one frame with this name." },
        goal: GOAL,
      },
      required: ["images"],
    },
  },
  {
    name: "read_canvas",
    description:
      "Read the canvas: compact list of elements (id, type, x, y, width, height, text, colors, bindings, groups, frames) plus the ids the user currently has selected and the list of frames. Scope it: pass frame (the diagram title or frame id) or ids; an unscoped read of a large canvas returns only the frame list. Use before editing, placing exactly, or answering questions about the drawing.",
    inputSchema: {
      type: "object",
      properties: {
        selection_only: { type: "boolean", description: "Only return selected elements" },
        frame: { type: "string", description: "Only the elements of this frame (its name or id), e.g. the diagram you just drew" },
        ids: { type: "array", items: { type: "string" }, description: "Only these element ids (a frame id includes its children)" },
      },
    },
  },
  {
    name: "update_elements",
    description:
      "Update existing elements by id. Each update is {id, ...props}: any skeleton prop (x, y, width, height, strokeColor, backgroundColor, text for text elements, label text via text on the bound text element, opacity, strokeStyle...). focalReason / fillReason set a meaning (null removes it; removing focus restores the plain border). A new fill without strokeColor gets its darker border. The legend follows every change. Moving a shape re-routes its bound arrows; the result lists any overlap or arrow crossing in the touched frames (\"warnings\") - fix those before answering.",
    inputSchema: {
      type: "object",
      properties: { updates: { type: "array", items: { type: "object" } } },
      required: ["updates"],
    },
  },
  {
    name: "delete_elements",
    description: "Delete elements by id, or a whole diagram by its frame. Deleting a frame deletes everything inside it; bound labels go with their element. To clear several diagrams, call this once per frame with `frame`; never read the .excalidraw file from disk to collect ids.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Element ids to delete" },
        frame: { type: "string", description: "A frame name or id: delete the frame and all its contents" },
      },
    },
  },
  {
    name: "open_drawing",
    description: "Without name: list every drawing (folder/name) and what is on screen. With name: show that drawing, like a tab click; split: true opens it beside the drawing shown alone. create: true makes the drawing (and its folder) when it does not exist; an existing one opens unchanged and the result says created: false and lists its diagrams. Names match without letter case. One folder level only. You rarely need it to open: every other tool takes `drawing` and opens it itself.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Drawing name, folder/name, or full path" }, split: { type: "boolean" }, create: { type: "boolean", description: "Make it when missing: name or folder/name" } } },
  },
  {
    name: "get_diagram_rules",
    description: "The diagram-design rules. Without name: the notation (shape and color per kind), how to pick a diagram type, the layout rules for all types, and the names of the type references. With name (e.g. \"flowchart\", \"architecture\", \"semantic-patterns\"): that reference. Call it before a new complete diagram.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "A type or reference name from the list" } } },
  },
];
/** Tools the main process answers itself; every other tool runs in the canvas. */
export const MAIN_TOOLS = new Set(["get_diagram_rules"]);
// every canvas tool can name its drawing; not on screen, the app opens it first. Without it the call goes to the focused pane
for (const t of TOOLS) if (t.name !== "open_drawing" && !MAIN_TOOLS.has(t.name)) (t.inputSchema.properties as Record<string, unknown>).drawing = {
  type: "string",
  description: "The drawing to act on: name, folder/name or path (open_drawing lists them). Not on screen: the app opens it first. Omit for the focused drawing.",
};
