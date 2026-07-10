import type { Adapter, JsRunner, PaneProbe, Selectors } from "./types";

// Serialize a function + args and run it inside the guest page. The injected
// function must be self-contained (it only sees its arguments, not this scope),
// so shared DOM helpers are re-declared inside each one.
async function run<T>(
  el: JsRunner,
  fn: (...args: never[]) => unknown,
  ...args: unknown[]
): Promise<T> {
  const code = `(${fn.toString()}).apply(null, ${JSON.stringify(args)})`;
  return el.executeJavaScript(code) as Promise<T>;
}

// --- injected page functions (run in the guest, not here) --------------------
/* eslint-disable */

// Focus the composer and clear whatever is in it. Returns whether one was found.
function focusClearFn(sels: Selectors): boolean {
  const vis = (el: Element | null): boolean => {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const pick = (list: string[]): HTMLElement | null => {
    for (const sel of list) {
      let all: Element[] = [];
      try {
        all = Array.from(document.querySelectorAll(sel));
      } catch (_e) {
        continue;
      }
      all = all.filter(vis);
      if (all.length) return all[all.length - 1] as HTMLElement;
    }
    return null;
  };
  const composer = pick(sels.composer);
  if (!composer) return false;
  composer.focus();
  const tag = composer.tagName;
  if (tag === "TEXTAREA" || tag === "INPUT") {
    const proto = tag === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
    setter.call(composer, "");
    composer.dispatchEvent(new Event("input", { bubbles: true }));
  } else {
    try {
      document.execCommand("selectAll", false);
      document.execCommand("delete", false);
    } catch (_e) {}
    if (composer.textContent) composer.textContent = "";
  }
  return true;
}

// How much text is currently in the composer (to verify an insert took).
function composerLenFn(sels: Selectors): number {
  const vis = (el: Element | null): boolean => {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  for (const sel of sels.composer) {
    let all: Element[] = [];
    try {
      all = Array.from(document.querySelectorAll(sel));
    } catch (_e) {
      continue;
    }
    all = all.filter(vis);
    if (all.length) {
      const el = all[all.length - 1] as HTMLElement;
      const tag = el.tagName;
      const v = tag === "TEXTAREA" || tag === "INPUT" ? (el as HTMLInputElement).value : el.innerText;
      return (v || "").trim().length;
    }
  }
  return -1; // no composer
}

// Fallback insertion via execCommand / paste, used only if native insert failed.
function execInsertFn(sels: Selectors, text: string): boolean {
  const vis = (el: Element | null): boolean => {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  let composer: HTMLElement | null = null;
  for (const sel of sels.composer) {
    let all: Element[] = [];
    try {
      all = Array.from(document.querySelectorAll(sel));
    } catch (_e) {
      continue;
    }
    all = all.filter(vis);
    if (all.length) {
      composer = all[all.length - 1] as HTMLElement;
      break;
    }
  }
  if (!composer) return false;
  composer.focus();
  let ok = false;
  try {
    ok = document.execCommand("insertText", false, text);
  } catch (_e) {}
  if (!ok || !(composer.innerText || "").trim()) composer.textContent = text;
  composer.dispatchEvent(
    new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }),
  );
  return true;
}

// Wait for a send button to appear + enable, then click it; else press Enter.
async function clickSendFn(sels: Selectors): Promise<boolean> {
  const vis = (el: Element | null): boolean => {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const pick = (list: string[]): HTMLElement | null => {
    for (const sel of list) {
      let all: Element[] = [];
      try {
        all = Array.from(document.querySelectorAll(sel));
      } catch (_e) {
        continue;
      }
      all = all.filter(vis);
      if (all.length) return all[0] as HTMLElement;
    }
    return null;
  };
  const composer = pick(sels.composer);
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const b = pick(sels.sendButton) as HTMLButtonElement | null;
    if (b && !b.disabled && b.getAttribute("aria-disabled") !== "true") {
      b.click();
      return true;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (composer) {
    for (const type of ["keydown", "keypress", "keyup"]) {
      composer.dispatchEvent(
        new KeyboardEvent(type, {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
        } as KeyboardEventInit),
      );
    }
  }
  return false;
}

function latestFn(sels: Selectors): string {
  for (const sel of sels.message) {
    let all: Element[] = [];
    try {
      all = Array.from(document.querySelectorAll(sel));
    } catch (_e) {
      continue;
    }
    if (all.length) {
      const el = all[all.length - 1] as HTMLElement;
      return (el.innerText || el.textContent || "").trim();
    }
  }
  return "";
}

function idleFn(sels: Selectors): boolean {
  const vis = (el: Element): boolean => {
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  for (const sel of sels.stopButton) {
    let all: Element[] = [];
    try {
      all = Array.from(document.querySelectorAll(sel));
    } catch (_e) {
      continue;
    }
    if (all.filter(vis).length) return false; // a visible stop control ⇒ generating
  }
  return true;
}

// Click the most recent conversation link in the sidebar to reopen it.
function openLastChatFn(sels: Selectors): { ok: boolean; href?: string } {
  const vis = (el: Element | null): boolean => {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  for (const sel of sels.recentChat) {
    let all: Element[] = [];
    try {
      all = Array.from(document.querySelectorAll(sel));
    } catch (_e) {
      continue;
    }
    for (const el of all) {
      if (!vis(el)) continue;
      const href = (el as HTMLElement).getAttribute?.("href") || "";
      (el as HTMLElement).click();
      return { ok: true, href };
    }
  }
  return { ok: false };
}

function probeFn(sels: Selectors): PaneProbe {
  const vis = (el: Element | null): boolean => {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const has = (list: string[]): boolean => {
    for (const sel of list) {
      try {
        if (Array.from(document.querySelectorAll(sel)).some(vis)) return true;
      } catch (_e) {}
    }
    return false;
  };
  let messages = 0;
  let sample = "";
  for (const sel of sels.message) {
    let all: Element[] = [];
    try {
      all = Array.from(document.querySelectorAll(sel));
    } catch (_e) {
      continue;
    }
    if (all.length) {
      messages = all.length;
      sample = ((all[all.length - 1] as HTMLElement).innerText || "").trim().slice(0, 80);
      break;
    }
  }
  return {
    composer: has(sels.composer),
    send: has(sels.sendButton),
    generating: has(sels.stopButton),
    messages,
    sample,
  };
}
/* eslint-enable */

// --- the adapter -------------------------------------------------------------

export function makeWebviewAdapter(name: string, el: JsRunner, selectors: Selectors): Adapter {
  return {
    name,
    async post(text: string): Promise<void> {
      // 1) focus + clear the composer
      const found = await run<boolean>(el, focusClearFn, selectors);
      if (!found) throw new Error(`[${name}] post failed: no composer matched`);
      // 2) native IME insert — reliable for long, multi-line prompts
      try {
        await el.insertText(text);
      } catch (_e) {
        /* fall through to execCommand below */
      }
      // 3) verify the text landed; fall back to execCommand if not
      let len = await run<number>(el, composerLenFn, selectors);
      if (len < Math.min(20, text.trim().length)) {
        await run<boolean>(el, execInsertFn, selectors, text);
        len = await run<number>(el, composerLenFn, selectors);
      }
      // 4) send
      const sent = await run<boolean>(el, clickSendFn, selectors);
      // eslint-disable-next-line no-console
      console.log(`[debate] ${name} post: wanted ${text.length} chars, composer had ${len}, sent=${sent}`);
      if (len <= 0) throw new Error(`[${name}] post failed: composer stayed empty after insert`);
    },
    latestReply: () => run<string>(el, latestFn, selectors),
    isIdle: () => run<boolean>(el, idleFn, selectors),
    openLastChat: () => run<{ ok: boolean; href?: string }>(el, openLastChatFn, selectors),
    probe: () => run<PaneProbe>(el, probeFn, selectors),
  };
}
