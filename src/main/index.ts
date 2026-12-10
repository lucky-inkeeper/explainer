import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { insideDir, originOf, sameOrigin } from "./guard";
import { serveMcp } from "./mcp";
import { agentInstructions } from "../shared/tools";
import { diagramRules } from "./rules";
import { backupSuffix, historyName, toPrune } from "./lib/history";
import { EXT, planDrawing, safeName } from "./lib/names";
import { shareScene } from "./share";
import { del, put } from "@vercel/blob";
import type { AppState, DrawingInfo, DrawingList, McpStatus } from "../shared/types";

declare const __DATA_DIR__: string;
const isMac = process.platform === "darwin";
const DATA = process.env.EXPLAINER_DATA ?? (__DATA_DIR__ || path.join(app.getPath("userData"), "data"));
// the diagram rules ship with the app (electron-builder.yml extraResources); dev reads the repo's agent/
const AGENT_DIR = app.isPackaged ? path.join(process.resourcesPath, "agent") : path.join(__dirname, "../../agent");
const DIRS = { drawings: path.join(DATA, "drawings"), app: path.join(DATA, "app") };
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });
const STATE_FILE = path.join(DIRS.app, "state.json");
const DEFAULTS: AppState = {};
const readState = (): AppState => { try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) }; } catch { return { ...DEFAULTS }; } };
const writeState = (s: AppState) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
const MCP_PORT = Number(process.env.EXPLAINER_MCP_PORT ?? 7331); // `claude mcp add --transport http explainer http://127.0.0.1:7331/mcp --scope user`
const FILTERS = [{ name: "Excalidraw", extensions: ["excalidraw", "json"] }];
// the UI ships in the app (out/renderer) at app://explainer, so it opens offline (ADR-0010); dev uses the Vite server
const UI_DIR = path.join(__dirname, "../renderer");
const UI_URL = process.env.ELECTRON_RENDERER_URL ?? process.env.EXPLAINER_UI_URL ?? "app://explainer/";
const UI_ORIGIN = originOf(UI_URL);
// standard + secure: the page gets a real origin (localStorage, fetch, CSP 'self') like an https site
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);
app.whenReady().then(() => protocol.handle("app", (req) => {
  const p = path.join(UI_DIR, decodeURIComponent(new URL(req.url).pathname));
  const file = p === UI_DIR + path.sep ? path.join(UI_DIR, "index.html") : p;
  return insideDir(UI_DIR, file) ? net.fetch(pathToFileURL(file).toString()) : new Response("not found", { status: 404 });
}));

app.setName("Explainer"); // menu bar and About; the Dock label of the dev binary stays "Electron" until the app is packaged
// Dock icon follows the app theme (light/dark toggle). Packaged: icons ship as extraResources (electron-builder.yml).
// ponytail: only the running Dock icon changes; Finder/Launchpad keep the bundle icon (light)
const dockIcon = (dark: boolean) => { try { app.dock?.setIcon(path.join(app.isPackaged ? path.join(process.resourcesPath, "icons") : path.join(__dirname, "../../build"), dark ? "icon-dark.png" : "icon.png")); } catch { /* keep the current icon */ } };
app.whenReady().then(() => { if (!app.isPackaged) dockIcon(false); }); // dev binary has the Electron icon
if (process.env.EXPLAINER_DEBUG_PORT) app.commandLine.appendSwitch("remote-debugging-port", process.env.EXPLAINER_DEBUG_PORT);

let win: BrowserWindow;
/** Windows caption buttons: colors follow the tab bar (style.css .tabs), height = tab bar height. */
const overlay = (dark: boolean) => ({ color: dark ? "#1b1b21" : "#f1f1f4", symbolColor: dark ? "#b9b9c2" : "#4a4b52", height: 40 });
const pendingCanvas = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, title: "Explainer",
    // the tab bar is the title bar, Figma style. Windows: the system draws min/max/close over its right end (titleBarOverlay)
    ...(isMac ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 12 } } : { titleBarStyle: "hidden" as const, titleBarOverlay: overlay(false) }),
    webPreferences: { preload: path.join(__dirname, "../preload/index.js"), contextIsolation: true, sandbox: true },
  });
  win.maximize(); // Excalidraw docks the sidebar only above ~1229px editor width
  // page zoom stays fixed: pinch and Cmd+wheel must zoom the canvas (Excalidraw), not the UI
  win.webContents.setVisualZoomLevelLimits(1, 1);
  win.webContents.on("did-finish-load", () => win.webContents.setZoomFactor(1));
  // the page may only be the UI; every other link opens in the browser
  win.webContents.on("will-navigate", (e, url) => { if (!sameOrigin(url, UI_ORIGIN)) { e.preventDefault(); if (url.startsWith("https://")) shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  win.loadURL(UI_URL);
}

// ---- ipc: every call must come from the UI origin (see guard.ts)
type Handler = (e: IpcMainInvokeEvent, ...args: any[]) => unknown;
const handle = (ch: string, fn: Handler) => ipcMain.handle(ch, (e, ...args) => {
  if (!sameOrigin(e.senderFrame?.url, UI_ORIGIN)) throw new Error(`${ch}: blocked, the caller is not the Explainer UI`);
  return fn(e, ...args);
});
const listen = (ch: string, fn: (e: IpcMainEvent, ...args: any[]) => void) => ipcMain.on(ch, (e, ...args) => { if (sameOrigin(e.senderFrame?.url, UI_ORIGIN)) fn(e, ...args); });
// drawings live in data/drawings; a file outside it is reachable only after the user picked it in a dialog this session
const picked = new Set<string>();
const pick = (p: string | null | undefined) => { if (p) picked.add(path.resolve(p)); return p ?? null; };
const mayUse = (p: unknown) => insideDir(DIRS.drawings, p) || (typeof p === "string" && picked.has(path.resolve(p)));
const mustBeDrawing = (p: unknown) => { if (!insideDir(DIRS.drawings, p)) throw new Error(`not a drawing in ${DIRS.drawings}`); };

listen("theme:set", (_e, dark: unknown) => { dockIcon(dark === true); if (!isMac) win?.setTitleBarOverlay(overlay(dark === true)); });
handle("state:get", () => readState());
handle("state:set", (_e, patch: Partial<AppState>) => {
  const cur = readState();
  const next = { ...cur, ...patch };
  writeState(next);
  return next;
});
handle("file:read", (_e, p: string) => (mayUse(p) && fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null));
const IMAGE_MAX = 4 * 1024 * 1024; // the dataURL is stored inside the .excalidraw file for good
/** Pixel size from the header: PNG IHDR, or the first JPEG SOF segment. */
function imageSize(b: Buffer): { mimeType: "image/png" | "image/jpeg"; width: number; height: number } {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { mimeType: "image/png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) {
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mimeType: "image/jpeg", width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    }
    throw new Error("JPEG without a size header");
  }
  throw new Error("not a PNG or JPEG (checked the file header)");
}
const checkSize = (b: Buffer) => { if (b.length > IMAGE_MAX) throw new Error(`image is ${(b.length / 1024 / 1024).toFixed(1)} MB; the limit is 4 MB (it is stored inside the drawing). Downscale or crop it first.`); };
/** draw_image paths come from the MCP client, which may read local files; the UI may not, so the main process reads them and hands the UI bytes. */
function withImageData(args: any) {
  return { ...args, images: (args?.images ?? []).map((im: any) => {
    if (!im?.path) return im;
    if (!fs.existsSync(im.path)) throw new Error(`no file at ${im.path}`);
    const b = fs.readFileSync(im.path);
    checkSize(b);
    imageSize(b); // fail on a non-image before its bytes reach the UI
    return { ...im, path: undefined, dataURL: `data:application/octet-stream;base64,${b.toString("base64")}` };
  }) };
}
/** An image for the canvas, from a dataURL: validated, measured, id = sha1 of the bytes so one picture is stored once. */
handle("image:read", (_e, src: { dataURL?: string }) => {
  if (!src?.dataURL) throw new Error("give dataURL");
  const b = Buffer.from(src.dataURL.slice(src.dataURL.indexOf(",") + 1), "base64");
  checkSize(b);
  const { mimeType, width, height } = imageSize(b);
  return { id: createHash("sha1").update(b).digest("hex"), dataURL: `data:${mimeType};base64,${b.toString("base64")}`, mimeType, width, height };
});
const lastBackup = new Map<string, number>();
/** Atomic write; the previous version is kept in .history when the scene shrinks by more than 30 percent or is emptied, and at most every 5 min otherwise. */
handle("file:write", (_e, p: string, text: string) => {
  if (!mayUse(p)) throw new Error(`file:write: ${p} is outside ${DIRS.drawings} and was not picked in a dialog`);
  writeDrawing(p, text);
});
function writeDrawing(p: string, text: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (fs.existsSync(p)) {
    const prev = fs.readFileSync(p, "utf8");
    const now = Date.now(), suffix = backupSuffix(prev, text, now - (lastBackup.get(p) ?? 0));
    if (suffix !== null) {
      const dir = path.join(path.dirname(p), ".history"), base = path.basename(p, ".excalidraw");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, historyName(base, now, suffix)), prev);
      lastBackup.set(p, now);
      for (const f of toPrune(base, fs.readdirSync(dir))) fs.unlinkSync(path.join(dir, f));
    }
  }
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, p);
}
handle("file:new", (_e, folder?: string | null) => {
  const dir = folder ? path.join(DIRS.drawings, safeName(folder)) : DIRS.drawings;
  fs.mkdirSync(dir, { recursive: true });
  let p = "", i = 0;
  do { p = path.join(dir, `Untitled${i ? "-" + i : ""}.excalidraw`); i++; } while (fs.existsSync(p));
  fs.writeFileSync(p, JSON.stringify({ type: "excalidraw", version: 2, source: "explainer", elements: [], appState: {}, files: {} }));
  const st = readState();
  writeState({ ...st, created: { ...(st.created ?? {}), [p]: Date.now() } });
  return p;
});

// ---- drawings gallery: data/drawings/<folder?>/<name>.excalidraw, thumbnails in data/drawings/.thumbs
const THUMBS = path.join(DIRS.drawings, ".thumbs");
/** A gallery folder: one level under data/drawings, never "", "." or "..". */
const folderDir = (name: string) => { const d = path.join(DIRS.drawings, safeName(String(name))); if (!insideDir(DIRS.drawings, d) || path.dirname(d) !== DIRS.drawings) throw new Error(`bad folder name: ${name}`); return d; };
const thumbFile = (p: string, mtime: number) => path.join(THUMBS, `${createHash("md5").update(p).digest("hex")}-${Math.round(mtime)}.jpg`);
/** A drawing moved: its creation time, the last-file pointer and its shared link follow it. A trashed drawing stops being shared. */
function retarget(from: string, to: string | null) {
  const st = readState();
  const created = { ...(st.created ?? {}) }, shared = { ...(st.shared ?? {}) };
  const born = created[from], url = shared[from];
  delete created[from]; delete shared[from];
  if (to && born) created[to] = born;
  if (to && url) shared[to] = url;
  if (!to && url) unpublish(url);
  writeState({ ...st, created, shared, lastFile: st.lastFile === from ? to ?? undefined : st.lastFile });
}
/** Time of the oldest .history copy of a drawing: the atomic save replaces the inode, so this beats the file's birth time. */
function oldestBackup(p: string): number | null {
  const dir = path.join(path.dirname(p), ".history"), base = path.basename(p, EXT) + "-";
  if (!fs.existsSync(dir)) return null;
  const stamps = fs.readdirSync(dir).filter((f) => f.startsWith(base)).map((f) => Date.parse(f.slice(base.length, base.length + 24).replace(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, "$1T$2:$3:$4.$5Z"))).filter((t) => !Number.isNaN(t));
  return stamps.length ? Math.min(...stamps) : null;
}
function listDrawings(): DrawingList {
  const st = readState();
  const created = { ...(st.created ?? {}) };
  let learned = false;
  const info = (p: string, folder: string | null): DrawingInfo => {
    const st2 = fs.statSync(p);
    if (!created[p]) { created[p] = Math.min(st2.birthtimeMs || st2.mtimeMs, oldestBackup(p) ?? Infinity); learned = true; }
    return { path: p, name: path.basename(p, EXT), folder, mtime: st2.mtimeMs, ctime: created[p] };
  };
  const files: DrawingInfo[] = [], folders: string[] = [];
  for (const e of fs.readdirSync(DIRS.drawings, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    if (e.isDirectory()) {
      folders.push(e.name);
      for (const f of fs.readdirSync(path.join(DIRS.drawings, e.name))) if (f.endsWith(EXT)) files.push(info(path.join(DIRS.drawings, e.name, f), e.name));
    } else if (e.name.endsWith(EXT)) files.push(info(path.join(DIRS.drawings, e.name), null));
  }
  files.sort((a, b) => b.mtime - a.mtime);
  folders.sort((a, b) => a.localeCompare(b));
  if (learned) writeState({ ...readState(), created });
  return { folders, files };
}
const moveDrawing = (from: string, to: string) => {
  if (from === to) return to;
  if (fs.existsSync(to)) throw new Error(`${path.basename(to, EXT)} already exists there`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  retarget(from, to);
  return to;
};
handle("drawings:list", () => listDrawings());
handle("drawings:rename", (_e, p: string, name: string) => { mustBeDrawing(p); return moveDrawing(p, path.join(path.dirname(p), safeName(name) + EXT)); });
handle("drawings:move", (_e, p: string, folder: string | null) => { mustBeDrawing(p); return moveDrawing(p, path.join(folder ? folderDir(folder) : DIRS.drawings, path.basename(p))); });
handle("drawings:delete", async (_e, p: string) => { mustBeDrawing(p); await shell.trashItem(p); retarget(p, null); });
// open_drawing create: true. An existing drawing (any letter case) is returned untouched, never replaced.
handle("drawings:create", (_e, name: string) => {
  const plan = planDrawing(name, listDrawings());
  const p = path.join(plan.folder ? folderDir(plan.folder) : DIRS.drawings, plan.name + EXT);
  const shown = plan.folder ? `${plan.folder}/${plan.name}` : plan.name;
  if (plan.exists) return { path: p, name: shown, created: false };
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ type: "excalidraw", version: 2, source: "explainer", elements: [], appState: {}, files: {} }), { flag: "wx" });
  const st = readState();
  writeState({ ...st, created: { ...(st.created ?? {}), [p]: Date.now() } });
  return { path: p, name: shown, created: true };
});
handle("drawings:newFolder", (_e, name: string) => { fs.mkdirSync(folderDir(name), { recursive: true }); });
const folderFiles = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith(EXT)).map((f) => path.join(dir, f));
handle("drawings:renameFolder", (_e, name: string, next: string) => {
  const from = folderDir(name), to = folderDir(next);
  if (from === to) return;
  if (fs.existsSync(to)) throw new Error(`${safeName(next)} already exists`);
  const files = folderFiles(from);
  fs.renameSync(from, to);
  for (const f of files) retarget(f, path.join(to, path.basename(f)));
});
handle("drawings:deleteFolder", async (_e, name: string) => {
  const dir = folderDir(name);
  const files = folderFiles(dir);
  await shell.trashItem(dir);
  for (const f of files) retarget(f, null);
});
handle("drawings:thumb", (_e, p: string, mtime: number) => {
  const f = thumbFile(p, mtime);
  return fs.existsSync(f) ? `data:image/jpeg;base64,${fs.readFileSync(f).toString("base64")}` : null;
});
handle("drawings:thumbSet", (_e, p: string, mtime: number, dataUrl: string) => {
  fs.mkdirSync(THUMBS, { recursive: true });
  const f = thumbFile(p, mtime), prefix = path.basename(f).split("-")[0];
  for (const old of fs.readdirSync(THUMBS)) if (old.startsWith(prefix + "-")) fs.unlinkSync(path.join(THUMBS, old)); // one thumbnail per file
  fs.writeFileSync(f, Buffer.from(dataUrl.split(",")[1], "base64"));
});
handle("file:openDialog", async () => pick((await dialog.showOpenDialog(win, { defaultPath: DIRS.drawings, filters: FILTERS, properties: ["openFile"] })).filePaths[0]));
handle("file:saveAsDialog", async (_e, cur: string) => pick((await dialog.showSaveDialog(win, { defaultPath: mayUse(cur) ? cur : DIRS.drawings, filters: FILTERS })).filePath));

// ---- shared drawings (ADR-0008): a drawing goes to the public Blob store only when the user shares it, and only on a click
function blobToken() {
  try { return process.env.EXPLAINER_BLOB_TOKEN ?? JSON.parse(fs.readFileSync(path.join(DIRS.app, "sync.json"), "utf8")).blobToken as string; } catch { return undefined; }
}
const unpublish = (url: string) => { const token = blobToken(); if (token) del(url, { token }).catch((e) => console.error(`[share] delete ${url}: ${e?.message ?? e}`)); };
/** Upload the scene to its blob (the same URL on every update) and return the blob URL. */
handle("share:publish", async (_e, p: string, text: string) => {
  if (!mayUse(p)) throw new Error(`share: ${p} is not a drawing`);
  const token = blobToken();
  if (!token) throw new Error("Sharing is off: run `pnpm sync:setup` once on this computer, then restart Explainer.");
  const st = readState(), old = st.shared?.[p];
  const id = old ? /\/shared\/([\w-]+)\.excalidraw$/.exec(new URL(old).pathname)?.[1] ?? randomUUID() : randomUUID(); // random: the URL is public but not guessable
  const r = await put(`shared/${id}.excalidraw`, text, { token, access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
  writeState({ ...readState(), shared: { ...(readState().shared ?? {}), [p]: r.url } });
  return r.url;
});
/** Share with link needs a Blob token (pnpm sync:setup); without one the menu item is hidden. */
handle("share:enabled", () => !!blobToken());
handle("share:unpublish", (_e, p: string) => {
  const st = readState(), url = st.shared?.[p];
  if (!url) return;
  const shared = { ...st.shared };
  delete shared[p];
  writeState({ ...st, shared });
  unpublish(url);
});

const callCanvas = (tool: string, args: any) => new Promise<any>((resolve, reject) => {
  const callId = randomUUID();
  pendingCanvas.set(callId, { resolve, reject });
  win.webContents.send("canvas:call", { callId, tool, args });
  setTimeout(() => { if (pendingCanvas.delete(callId)) reject(new Error(`canvas did not answer ${tool} within 60s (window reloaded?)`)); }, 60_000);
});
listen("canvas:result", (_e, { callId, result, error }: { callId: string; result?: any; error?: string }) => {
  const p = pendingCanvas.get(callId);
  if (!p) return;
  pendingCanvas.delete(callId);
  error ? p.reject(new Error(error)) : p.resolve(result);
});
handle("share:post", (_e, json: string) => shareScene(json));

// no zoomIn/zoomOut/resetZoom roles: Cmd+= Cmd+- Cmd+0 belong to Excalidraw's canvas zoom
// MCP bridge: on by default; menu > Agent and the Settings page turn it off and on, and the choice persists in state.json
let mcp: ReturnType<typeof serveMcp> | null = null;
let mcpError: string | null = null;
const mcpStatus = (): McpStatus => ({ on: !!mcp, port: MCP_PORT, error: mcpError, client: readState().mcpClient ?? null });
/** A client sent initialize: remember it, so the onboarding and the connect banner know a client is set up. */
const clientSeen = (client: string) => { if (readState().mcpClient !== client) writeState({ ...readState(), mcpClient: client }); buildMenu(); };
function setMcp(on: boolean) {
  mcp?.close(); mcp = null; mcpError = null;
  if (on) {
    mcp = serveMcp(MCP_PORT, async (tool, args) =>
      tool === "get_diagram_rules" ? diagramRules(path.join(AGENT_DIR, "diagram-design/skills/diagram-design"), args?.name, agentInstructions())
      : callCanvas(tool, tool === "draw_image" ? withImageData(args) : args), agentInstructions(), clientSeen);
    mcp.on("error", (e: Error) => { mcp = null; mcpError = e.message; buildMenu(); });
  }
  buildMenu();
}
function saveMcp(on: boolean) { writeState({ ...readState(), mcpOff: !on }); setMcp(on); }
handle("mcp:get", () => mcpStatus());
handle("mcp:set", (_e, on: boolean) => { saveMcp(on === true); return mcpStatus(); });
function buildMenu() {
  if (win && !win.isDestroyed()) win.webContents.send("mcp:status", mcpStatus()); // the Settings page follows the menu
  const status = mcp ? `MCP: on, 127.0.0.1:${MCP_PORT}` : mcpError ? `MCP: failed (${mcpError})` : "MCP: off";
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: "appMenu" as const }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    { label: "View", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { label: "Agent", submenu: [
      { label: status, enabled: false },
      { label: "MCP Bridge", type: "checkbox", checked: !!mcp, click: (item) => saveMcp(item.checked) },
      { type: "separator" },
      { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => win?.webContents.send("settings:open") },
    ] },
    { role: "windowMenu" },
  ]));
}

// heartbeat: a stalled event loop in either process shows up in the log with its length
let beat = Date.now();
setInterval(() => { const now = Date.now(), lag = now - beat - 1000; if (lag > 300) console.error(`[main] event loop stalled ${lag}ms`); beat = now; }, 1000);
listen("log:stall", (_e, where: string, ms: number) => console.error(`[${where}] stalled ${ms}ms`));

app.whenReady().then(() => { createWindow(); setMcp(!readState().mcpOff); });
app.on("window-all-closed", () => app.quit());
