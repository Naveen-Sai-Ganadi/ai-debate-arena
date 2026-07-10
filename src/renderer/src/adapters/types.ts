// The contract the orchestrator depends on. Real panes implement it via the
// webview factory; tests implement it with in-memory mocks.
export interface Adapter {
  readonly name: string;
  /** Focus the composer, insert `text`, and send it. */
  post(text: string): Promise<void>;
  /** Text of the most recent assistant message ("" if none yet). */
  latestReply(): Promise<string>;
  /** True when the model is NOT currently generating. */
  isIdle(): Promise<boolean>;
  /** Open the most recent existing conversation in this pane's sidebar. */
  openLastChat(): Promise<{ ok: boolean; href?: string }>;
  /** Diagnostic: which selectors currently resolve in this pane. */
  probe(): Promise<PaneProbe>;
}

// Site-specific selectors. Each field is a PRIORITY LIST — the first candidate
// that resolves (to a visible element) wins. This is the one place to fix when a
// vendor changes markup; add a new candidate to the front of the relevant list.
export interface Selectors {
  /** The input box: a <textarea>/<input> or a [contenteditable] element. */
  composer: string[];
  /** The send button. */
  sendButton: string[];
  /** A control that exists ONLY while the model is generating (e.g. Stop). */
  stopButton: string[];
  /** Assistant message containers; the LAST match is treated as the newest. */
  message: string[];
  /** Sidebar links to existing conversations; the FIRST match = most recent. */
  recentChat: string[];
}

// What the "Check panes" diagnostic reports back for one pane.
export interface PaneProbe {
  composer: boolean;
  send: boolean;
  generating: boolean;
  messages: number;
  sample: string;
}

// The methods we need off an Electron <webview> element — kept minimal so the
// renderer doesn't hard-depend on electron types. `insertText` performs an
// IME-level insertion (reliable for long, multi-line prompts; won't submit).
export interface JsRunner {
  executeJavaScript(code: string): Promise<unknown>;
  insertText(text: string): Promise<void>;
}
