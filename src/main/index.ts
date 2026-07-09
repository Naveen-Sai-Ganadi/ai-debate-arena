import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { mkdir, writeFile } from "fs/promises";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Identity: present as the REAL bundled Chromium with only the "Electron" token
// removed. Because the version is genuine, the UA, the Sec-CH-UA client hints,
// the TLS fingerprint, and navigator.userAgentData all agree on the SAME Chrome
// version — which is what both Cloudflare-protected sites (ChatGPT, Claude) and
// Google's OAuth expect. A faked/mismatched version (e.g. claiming 131 while the
// engine is 130, or claiming Safari over a Chromium TLS handshake) is exactly
// what tripped detection before.
const CHROME_MAJOR = process.versions.chrome.split(".")[0];
const CLEAN_UA = app.userAgentFallback.replace(/ Electron\/[\d.]+/g, "");
const SEC_CH_UA = `"Chromium";v="${CHROME_MAJOR}", "Google Chrome";v="${CHROME_MAJOR}", "Not?A_Brand";v="99"`;
const SEC_CH_PLATFORM = '"macOS"';

// Hosts we let "Continue with Google/Apple/Microsoft…" open as a real popup
// window (sharing the pane's session), so OAuth completes instead of being
// blocked. Everything else that tries to pop a window goes to the system
// browser. Matched by exact host or a subdomain suffix.
const AUTH_HOSTS = [
  "accounts.google.com",
  "accounts.youtube.com",
  "content.googleapis.com",
  "appleid.apple.com",
  "login.microsoftonline.com",
  "login.live.com",
  "github.com",
  "auth.openai.com",
  "auth0.openai.com",
  "openai.com",
  "chatgpt.com",
  "claude.ai",
  "anthropic.com",
  "google.com",
];

function isAuthUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return AUTH_HOSTS.some((h) => host === h || host.endsWith("." + h));
  } catch {
    return false;
  }
}

// The real fix for "Google won't let me sign in": OAuth uses a popup window.
// Inside a <webview> those popups are denied by default, so the flow dead-ends.
// Here we ALLOW auth popups as genuine top-level windows (which Google accepts)
// that share the opener pane's session, so the resulting login lands in the
// right partition. Non-auth window.open calls are sent to the system browser.
function wireGuestPopups(): void {
  app.on("web-contents-created", (_e, contents) => {
    if (contents.getType() !== "webview") return;
    contents.setUserAgent(CLEAN_UA);
    // The OAuth popup shares this pane's session; make sure it carries the same
    // clean identity for its navigator.userAgent too.
    contents.on("did-create-window", (win) => win.webContents.setUserAgent(CLEAN_UA));
    contents.setWindowOpenHandler(({ url }) => {
      if (isAuthUrl(url)) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 520,
            height: 700,
            autoHideMenuBar: true,
            title: "Sign in",
            webPreferences: { sandbox: false, contextIsolation: true },
          },
        };
      }
      shell.openExternal(url);
      return { action: "deny" };
    });
  });
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1600,
    height: 950,
    title: "Debate Driver",
    backgroundColor: "#0b1120",
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // ESM preload (package is "type": "module") needs the sandbox off.
      sandbox: false,
      // The three debate panes are <webview> tags.
      webviewTag: true,
    },
  });

  if (process.env["ELECTRON_RENDERER_URL"]) {
    win.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    win.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

// Make a session look like a consistent, real desktop Chrome — UA *and* the
// Sec-CH-UA client hints together — so Google's OAuth accepts the sign-in. The
// header rewrite is the crucial part: setUserAgent alone leaves the client hints
// advertising Electron, which is exactly what trips the "not secure" block.
function normalizeSession(sess: Electron.Session): void {
  sess.setUserAgent(CLEAN_UA);
  sess.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    headers["User-Agent"] = CLEAN_UA;
    // Repair the client hints to a clean Chrome of the SAME real version — drops
    // any leaked "Electron" brand while keeping UA/hints consistent.
    for (const key of Object.keys(headers)) {
      const lk = key.toLowerCase();
      if (lk === "sec-ch-ua") headers[key] = SEC_CH_UA;
      else if (lk === "sec-ch-ua-mobile") headers[key] = "?0";
      else if (lk === "sec-ch-ua-platform") headers[key] = SEC_CH_PLATFORM;
    }
    callback({ requestHeaders: headers });
  });
}

function brandPartitions(): void {
  for (const part of ["persist:claude", "persist:chatgpt", "persist:gemini"]) {
    normalizeSession(session.fromPartition(part));
  }
}

// Auto-save a finished transcript to a writable folder (Documents) — works in a
// packaged app, unlike the app bundle which is read-only.
ipcMain.handle(
  "save-transcript",
  async (_evt, fileName: string, content: string): Promise<string> => {
    const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const dir = join(app.getPath("documents"), "DebateDriver");
    await mkdir(dir, { recursive: true });
    const full = join(dir, safe);
    await writeFile(full, content, "utf8");
    return full;
  },
);

// Explicit "Save transcript" — opens a native Save dialog so the user picks the
// location. Returns the chosen path, or "" if cancelled.
ipcMain.handle(
  "save-transcript-as",
  async (_evt, fileName: string, content: string): Promise<string> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const result = await dialog.showSaveDialog(win!, {
      title: "Save debate transcript",
      defaultPath: join(app.getPath("downloads"), safe),
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (result.canceled || !result.filePath) return "";
    await writeFile(result.filePath, content, "utf8");
    return result.filePath;
  },
);

// Reveal a saved file in Finder/Explorer.
ipcMain.handle("reveal", async (_evt, filePath: string): Promise<void> => {
  if (filePath) shell.showItemInFolder(filePath);
});

app.whenReady().then(() => {
  brandPartitions();
  wireGuestPopups();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
