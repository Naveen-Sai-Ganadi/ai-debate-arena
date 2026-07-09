# Debate Driver — spec

A desktop **driver** (Electron — a Chromium shell you control) that runs a debate
between **Claude** and **ChatGPT**, refereed by **Gemini**, until one excellent
outcome is reached. No API keys — all three are real, logged-in browser panes.

## Layout

```
┌─────────────────────────────────────────────────────────────┐
│ Topic […]   Mode ▾   Rounds […]   ▶ Start / ■ Stop          │  control bar
├──────────────────────┬──────────────────────┬───────────────┤
│  CLAUDE  (debater)   │  CHATGPT (debater)   │  GEMINI (judge)│
│  webview persist:… │  webview persist:… │  webview       │
│                      │                      │───────────────│
│                      │                      │ Verdict / log  │
└──────────────────────┴──────────────────────┴───────────────┘
```

## Roles

- **Claude / ChatGPT** — the two debaters. The orchestrator relays each one's
  latest reply into the other.
- **Gemini** — the **Judge only** (no steering). Each round it receives the
  running transcript and returns a verdict; at the end it writes the synthesis.

## Modes (selectable per session)

1. **N-round ping-pong** — run exactly N rounds, then ask Gemini to synthesize.
2. **Until they agree** — stop the round Gemini returns `CONVERGED` (hard cap).
3. **Manual relay** — no auto-loop; buttons relay each hop, `Judge now` on demand.

## How a pane is driven

Each site has an **adapter** (`adapters/{claude,chatgpt,gemini}.ts`) exposing:

- `post(text)` — focus composer, insert text, click send
- `latestReply()` — read the most recent assistant message text
- `isIdle()` — true when the model is not currently generating

All brittle CSS selectors live **only** in these adapter files — the single place
to fix when a site changes its markup. Logins persist via a per-pane Electron
session partition (`persist:claude`, `persist:chatgpt`, `persist:gemini`).

## Reply-completion detection

A reply is "done" when its text is non-empty and **unchanged across two polls**
(~1.2s apart) **and** the pane reports `isIdle()`. Guarded by a timeout.

## Judge protocol

Each round the app posts the transcript to Gemini with a fixed prompt asking for:

```
VERDICT: CONVERGED | CONTINUE
SCORE: n/10
REASON: …
```

The app keys off the `VERDICT:` line (`verdict.ts`, pure + unit-tested). On stop,
a final prompt asks Gemini to combine both sides into the single best answer — the
**outcome**, shown in the result panel and saved.

## Transcript

Every session is saved to `chat/transcripts/<timestamp>.md`.

## Testing

`verdict.ts` (parser) and `orchestrator.ts` (mode state machine) are pure and
unit-tested with vitest against mock adapters. Live panes are verified manually
(they need real logins).

## Known risks

- **DOM fragility** — drives three third-party UIs by their markup; expect
  occasional selector fix-ups (contained to the adapter files).
- **Google embedded-login** — Google may refuse sign-in inside an embedded
  webview ("browser may not be secure"). Mitigated with a real Chrome user-agent
  per pane; if it still blocks, log in via the pane's own Google flow once.
- **ToS** — automating these web UIs is a gray area; personal single-user use.
