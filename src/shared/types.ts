export interface AppState {
  lastFile?: string;
  /** drawing file path -> creation time (ms); the atomic save replaces the inode, so the file system's birth time is useless */
  created?: Record<string, number>;
  /** drawing file path -> its public blob URL, for the drawings the user shared (ADR-0008) */
  shared?: Record<string, string>;
  /** true: the MCP bridge stays off (menu > Agent) */
  mcpOff?: boolean;
  /** true: the first-launch MCP onboarding was finished or skipped */
  onboarded?: boolean;
  /** name of the last MCP client that connected (its initialize clientInfo); unset = no client ever connected */
  mcpClient?: string;
}

export interface DrawingInfo {
  path: string;
  /** file name without the .excalidraw extension */
  name: string;
  /** subfolder of data/drawings, or null at the root */
  folder: string | null;
  mtime: number;
  ctime: number;
}

export interface DrawingList {
  folders: string[];
  files: DrawingInfo[];
}

export interface CanvasCall {
  callId: string;
  tool: string;
  args: any;
}

/** The localhost MCP bridge that Claude Code calls (menu > Agent, Settings page) */
export interface McpStatus {
  on: boolean;
  port: number;
  /** why the bridge did not start, e.g. the port is taken */
  error: string | null;
  /** the last MCP client that connected, e.g. "claude-code"; null = none yet */
  client: string | null;
}

export interface Api {
  invoke(ch: "state:get"): Promise<AppState>;
  invoke(ch: "state:set", patch: Partial<AppState>): Promise<AppState>;
  invoke(ch: "file:read", path: string): Promise<string | null>;
  invoke(ch: "image:read", src: { dataURL: string }): Promise<{ id: string; dataURL: string; mimeType: "image/png" | "image/jpeg"; width: number; height: number }>;
  invoke(ch: "file:write", path: string, text: string): Promise<void>;
  invoke(ch: "file:new", folder?: string | null): Promise<string>;
  invoke(ch: "drawings:list"): Promise<DrawingList>;
  invoke(ch: "drawings:rename", path: string, name: string): Promise<string>;
  invoke(ch: "drawings:move", path: string, folder: string | null): Promise<string>;
  invoke(ch: "drawings:delete", path: string): Promise<void>;
  invoke(ch: "drawings:newFolder", name: string): Promise<void>;
  invoke(ch: "drawings:create", name: string): Promise<{ path: string; name: string; created: boolean }>;
  invoke(ch: "drawings:renameFolder", name: string, next: string): Promise<void>;
  invoke(ch: "drawings:deleteFolder", name: string): Promise<void>;
  invoke(ch: "drawings:thumb", path: string, mtime: number): Promise<string | null>;
  invoke(ch: "drawings:thumbSet", path: string, mtime: number, dataUrl: string): Promise<void>;
  invoke(ch: "file:openDialog"): Promise<string | null>;
  invoke(ch: "file:saveAsDialog", currentPath: string): Promise<string | null>;
  invoke(ch: "share:post", json: string): Promise<{ url: string } | { error: string }>;
  invoke(ch: "share:publish", path: string, json: string): Promise<string>;
  invoke(ch: "share:unpublish", path: string): Promise<void>;
  invoke(ch: "share:enabled"): Promise<boolean>;
  invoke(ch: "mcp:get"): Promise<McpStatus>;
  invoke(ch: "mcp:set", on: boolean): Promise<McpStatus>;
  send(ch: "canvas:result", payload: { callId: string; result?: any; error?: string }): void;
  send(ch: "log:stall", where: string, ms: number): void;
  send(ch: "theme:set", dark: boolean): void;
  on(ch: "canvas:call", cb: (call: CanvasCall) => void): () => void;
  on(ch: "mcp:status", cb: (s: McpStatus) => void): () => void;
  on(ch: "settings:open", cb: () => void): () => void;
}

declare global {
  interface Window {
    api: Api;
  }
}
