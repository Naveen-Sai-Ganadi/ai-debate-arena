# 🧠 Debate Driver

**Make Claude and ChatGPT debate each other — with Gemini as the mediator — until they converge on the best answer.**

Debate Driver is a small desktop app that puts three AI chats side by side in one window: **Claude** and **ChatGPT** as the debaters, and **Gemini** as a neutral mediator. You type a topic, hit start, and watch a real, structured debate play out — each side attacking the other's reasoning, the mediator steering every turn and deciding when they've genuinely agreed. The full transcript saves to a file.

No API keys. You log into each pane with your own accounts, and the app drives the real web UIs.

> ⚠️ **Personal-use tool.** It automates the web interfaces of Claude, ChatGPT, and Gemini through your own logged-in sessions. That's a gray area under each provider's terms — use it for yourself, not at scale.

---

## Why it's a desktop app (and not a website)

It *has* to be. `claude.ai`, `chatgpt.com`, and `gemini.google.com` all block being embedded in an iframe, so a normal web page can't show them — let alone read and type into them. Debate Driver uses Electron `<webview>`s (real, isolated browser sessions) plus native text insertion to drive the actual sites. That's the only way this works without official APIs.

## How it works

```
You type a topic
      │
      ▼
   Claude  ── opens with its position
      │
      ▼
   Gemini  ── (mediator) reads it, writes guidance for the next side
      │
      ▼
  ChatGPT  ── rebuts, following the mediator's direction
      │
      ▼
   Gemini  ── converged? if not, guidance for Claude → repeat …
      │
      ▼
  Final answer both sides agree on  →  saved transcript
```

- **Three modes:** *Until they converge* (default), *N turns*, or *Manual relay*.
- **The mediator is strict** — politeness or partial overlap isn't convergence; it keeps the debate going until there's genuinely no disagreement left.
- **Live status** shows exactly what's happening each turn (`Claude: 1,240 chars…`, `Gemini reviewing…`).
- **Save** the complete transcript (every turn + every mediation + the final answer) to a Markdown file you choose.

## Requirements

- macOS (built and tested on macOS; Windows/Linux likely work but are untested)
- [Node.js](https://nodejs.org) 20+
- Accounts for Claude, ChatGPT, and Gemini (free tiers are fine)

## Run it

```bash
git clone https://github.com/<you>/debate-driver.git
cd debate-driver
npm install
npm run dev
```

On first launch, log into each of the three panes once — sessions persist, so you only do it again if you sign out. Then type a topic and press **▶ Start**.

## Build a distributable app

```bash
npm run build     # bundles main + preload + renderer
```

## Troubleshooting

The app drives three third-party UIs by their page structure, which changes over time. If a pane won't send or its replies aren't read:

- Click **⛭ Check** — reports whether each pane's composer / send / message elements resolve.
- Click **🔍 Dump** — prints the real DOM of the last messages so a selector can be updated.

All the selectors live in one file — [`src/renderer/src/adapters/index.ts`](src/renderer/src/adapters/index.ts) — so fixes are a one-line change, not a rewrite.

## Tech

Electron · React · TypeScript · Vite · Vitest. The debate logic (mediation parsing, the turn state machine) is pure and unit-tested; the browser panes are driven through small per-site adapters.

## License

[MIT](LICENSE) — do whatever you like. If it's useful, a ⭐ is appreciated.
