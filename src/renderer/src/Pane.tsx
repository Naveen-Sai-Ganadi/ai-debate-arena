import React, { forwardRef } from "react";

// The minimal shape we use off an Electron <webview> element.
export interface WebviewElement extends HTMLElement {
  executeJavaScript(code: string): Promise<unknown>;
  insertText(text: string): Promise<void>;
  reload(): void;
  getURL(): string;
  loadURL(url: string): Promise<void>;
  goBack(): void;
  goForward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  stop(): void;
}

interface PaneProps {
  src: string;
  partition: string;
}

// Rendered via createElement so we don't need a JSX intrinsic declaration for
// the non-standard <webview> tag. No `useragent` attribute here on purpose — the
// user-agent is owned entirely by the main process (session + guest webContents)
// so there is a single, consistent identity with no chance of mismatch.
export const Pane = forwardRef<WebviewElement, PaneProps>(function Pane(
  { src, partition },
  ref,
) {
  return React.createElement("webview", {
    ref,
    src,
    partition,
    allowpopups: "true",
    style: { width: "100%", height: "100%", border: "0", background: "#fff" },
  });
});
