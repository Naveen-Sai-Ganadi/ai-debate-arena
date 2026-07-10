import type { Selectors } from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// SITE SELECTORS — the fragile bit. If a pane stops posting or reading replies,
// this is the ONLY file to touch. Open the pane's devtools, find the composer /
// send button / stop button / assistant-message node, and update below.
// (Best-effort as of authoring; vendors change markup often.)
// ─────────────────────────────────────────────────────────────────────────────

export interface SiteConfig {
  id: "claude" | "chatgpt" | "gemini";
  label: string;
  url: string;
  partition: string; // Electron persistent session → logins survive restarts
  selectors: Selectors;
}

export const SITES: Record<SiteConfig["id"], SiteConfig> = {
  claude: {
    id: "claude",
    label: "Claude",
    url: "https://claude.ai/new",
    partition: "persist:claude",
    selectors: {
      composer: [
        'div.ProseMirror[contenteditable="true"]',
        'fieldset div[contenteditable="true"]',
        '[contenteditable="true"]',
      ],
      sendButton: [
        'button[aria-label="Send message"]',
        'button[aria-label="Send Message"]',
        'button[aria-label*="Send" i]',
        'fieldset button[type="submit"]',
      ],
      stopButton: ['button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]'],
      // The assistant answer renders into `.standard-markdown` (verified via the
      // in-app DOM dump); older builds used `.font-claude-message`.
      message: [
        ".standard-markdown",
        "div.font-claude-message",
        ".font-claude-response-body",
        '[data-testid="assistant-message"]',
      ],
      recentChat: ['nav a[href*="/chat/"]', 'a[href*="/chat/"]'],
    },
  },
  chatgpt: {
    id: "chatgpt",
    label: "ChatGPT",
    url: "https://chatgpt.com/",
    partition: "persist:chatgpt",
    selectors: {
      composer: [
        "#prompt-textarea",
        'div#prompt-textarea[contenteditable="true"]',
        'main div[contenteditable="true"]',
        "textarea",
      ],
      sendButton: [
        'button[data-testid="send-button"]',
        'button[aria-label="Send prompt"]',
        'button[aria-label*="Send" i]',
      ],
      stopButton: [
        'button[data-testid="stop-button"]',
        'button[aria-label="Stop streaming"]',
        'button[aria-label*="Stop" i]',
      ],
      message: [
        '[data-message-author-role="assistant"] .markdown',
        '[data-message-author-role="assistant"] .prose',
        '[data-message-author-role="assistant"]',
      ],
      recentChat: ['nav a[href^="/c/"]', 'a[href^="/c/"]'],
    },
  },
  gemini: {
    id: "gemini",
    label: "Gemini (Judge)",
    url: "https://gemini.google.com/app",
    partition: "persist:gemini",
    selectors: {
      composer: [
        'div.ql-editor[contenteditable="true"]',
        "rich-textarea div[contenteditable='true']",
        '[contenteditable="true"]',
      ],
      sendButton: [
        "button.send-button",
        'button[aria-label="Send message"]',
        'button[aria-label*="Send" i]',
        'button[mattooltip*="Send" i]',
      ],
      stopButton: ['button[aria-label*="Stop" i]', "button.send-button.stop"],
      message: [
        ".model-response-text",
        "message-content .markdown",
        ".markdown-main-panel",
        "message-content",
      ],
      recentChat: [
        '[data-test-id="conversation"]',
        ".conversation-items-container [role='button']",
        "conversations-list a",
        'a[href*="/app/"]',
      ],
    },
  },
};

export type { Selectors } from "./types";
export { makeWebviewAdapter } from "./webview-adapter";
export type { Adapter } from "./types";
