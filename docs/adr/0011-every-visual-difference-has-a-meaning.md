# ADR-0011: Every visual difference carries a stated meaning

Date: 2026-12-05. Status: accepted. Partly replaces ADR-0002 and ADR-0003.

## Context

A pricing diagram showed one box with an orange border. The legend said only "Focal", so the reader could not tell why. The same legend listed "System / process" for boxes where the kind meant nothing. Each box had a color, but the colors explained nothing.

## Decision

1. A color difference (fill or border) is allowed only with a meaning in words. No meaning, no difference.
2. **Item** (`#ffffff`) is the plain box. Kinds are used only when the kind difference means something in that diagram. The app warns when every box is one kind.
3. **Meanings** live on the element: `fillReason` for a picked fill, `focalReason` for a focus border, both in `customData`. A `fillReason` on a kind color replaces the kind meaning in that diagram.
4. **Borders:** a plain box gets a darker shade of its own fill. A focus box gets the color the agent picks for its reason. Label text always keeps the ink color.
5. **Focus:** the agent decides from the conversation; there is no fixed test and no fixed count. The default is no focus. The agent's own concerns start with "💡". When the goal changes, the agent re-checks old focus.
6. **Checks** (warnings, never refusals): a colored border without a reason; one color with 2 meanings; one meaning with 2 colors; focus colors that look alike to normal vision or under a protan, deutan or tritan simulation (Machado 2009, ΔE < 10); a focus border with contrast < 3:1 against its fill or like a kind fill; neon or strong fills; vibrating pairs; more than half of the boxes in focus; notes larger than the rest of the content. The old "at most 2 focal" and "at most 2 notes" rules are gone.
7. **Legend:** built from meanings only (`legendItems()`), labeled with the meaning text, never "Focal". Fill items only when 2+ fill groups exist (Item never listed); arrow items only when solid and dashed both appear. Nothing to explain means no legend. It is rebuilt as the last step after every change to its frame: draw, update, delete and hand edits (debounced in `Pane.tsx`).
8. **Goal:** optional `goal` param, one grey line under the frame title. Focus does not need a goal.
9. **Old diagrams** stay unchanged until someone edits them; then the new rules and warnings apply to that frame.
10. **Mermaid** is a placement helper: `<br>` becomes a line break, arrows are routed by the app, the result goes through the `draw_elements` path with `reasons` keyed by node name. A picture result is refused. A Mermaid picture already on a canvas gets a warning on read and edit.
11. **Drawings:** `open_drawing` with `create: true` creates a missing drawing and its folder (one folder level, cleaned name). An existing drawing, matched without letter case, opens unchanged with `created: false` and its frame list. Reserved or empty names are refused.
12. Tree fan-out: 3+ unlabeled elbowed arrows from one shape to targets all below (or all right) share one trunk. Arrows that share a start or an end are not reported as "runs along".

## Consequences

- The legend answers "why is this colored?" in the reader's words.
- Agents must state reasons; a diagram with no meanings is plain and has no legend.
- Color checks are heuristics with thresholds in `src/shared/tools.ts`; tune them there when a pleasant color gets flagged.
