/**
 * Where open_drawing create: true puts a drawing (ADR-0011): name rules only, pure. The caller (src/main/index.ts) makes the folder and file.
 * An existing drawing is found without letter case and never replaced.
 */

export const EXT = ".excalidraw";
/** One part of a name as the gallery stores it: no path or drive separators, no extension. */
export const safeName = (n: string) => n.replace(/[\/\\:]/g, "-").replace(/\.excalidraw$/i, "").trim();

export type Plan = { folder: string | null; name: string; exists: boolean };

/** `name`: "Name" or "Folder/Name". `list`: what the gallery holds now. Throws on a name the gallery cannot hold. */
export function planDrawing(name: string, list: { folders: string[]; files: { name: string; folder: string | null }[] }): Plan {
  const parts = String(name ?? "").replace(/\.excalidraw$/i, "").split(/[\/\\]/).map((p) => p.trim());
  if (parts.length > 2) throw new Error("Only one folder level is supported: use Folder/Name");
  const [rawFolder, rawName] = parts.length === 2 ? parts : [null, parts[0]];
  const clean = (p: string, what: string) => {
    const s = safeName(p);
    if (!s || s.startsWith(".")) throw new Error(`${what} "${p}" is empty or reserved`);
    return s;
  };
  const file = clean(rawName, "drawing name");
  const want = rawFolder === null ? null : clean(rawFolder, "folder name");
  const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
  const folder = want === null ? null : (list.folders.find((f) => same(f, want)) ?? want);
  const hit = list.files.find((f) => (f.folder === null ? folder === null : folder !== null && same(f.folder, folder)) && same(f.name, file));
  return hit ? { folder: hit.folder, name: hit.name, exists: true } : { folder, name: file, exists: false };
}
