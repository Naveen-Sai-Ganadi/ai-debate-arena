import { describe, it, expect } from "vitest";
import type { Adapter } from "./adapters/types";
import {
  runDebate,
  AbortedError,
  type DebateEvent,
  type Panes,
  type RunHooks,
} from "./orchestrator";

// A mock model: each post() advances to the next scripted reply, returned
// immediately and "idle" (never mid-generation).
class MockPane implements Adapter {
  readonly name: string;
  readonly posts: string[] = []; // every message posted to this pane
  private cur = "";
  private i = 0;
  constructor(name: string, private script: string[]) {
    this.name = name;
  }
  async post(text: string): Promise<void> {
    this.posts.push(text);
    this.cur = this.script[Math.min(this.i, this.script.length - 1)];
    this.i++;
  }
  async latestReply(): Promise<string> {
    return this.cur;
  }
  async isIdle(): Promise<boolean> {
    return true;
  }
  async openLastChat() {
    return { ok: true };
  }
  async probe() {
    return { composer: true, send: true, generating: false, messages: this.i, sample: this.cur.slice(0, 80) };
  }
}

const fastTiming: RunHooks["timing"] = {
  sleep: async () => {},
  pollMs: 0,
  replyTimeoutMs: 5000,
};

function collect(): { hooks: RunHooks; events: DebateEvent[] } {
  const events: DebateEvent[] = [];
  return { events, hooks: { timing: fastTiming, onEvent: (e) => events.push(e) } };
}

describe("runDebate (mediated)", () => {
  it("until-converged: stops the turn the mediator says CONVERGED", async () => {
    const panes: Panes = {
      claude: new MockPane("Claude", ["c-open"]),
      chatgpt: new MockPane("ChatGPT", ["g1"]),
      gemini: new MockPane("Gemini", [
        "CONVERGED: NO\nGUIDANCE: challenge the mechanism",
        "CONVERGED: YES\nGUIDANCE: converged",
        "FINAL ANSWER",
      ]),
    };
    const { hooks, events } = collect();
    const res = await runDebate({ topic: "T", mode: "until-converged", rounds: 10 }, panes, hooks);

    expect(res.synthesis).toBe("FINAL ANSWER");
    const meds = events.filter((e) => e.type === "mediation");
    expect(meds).toHaveLength(2); // NO (guide GPT) then YES (stop)
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("n-turns: runs exactly N debater turns regardless of convergence", async () => {
    const panes: Panes = {
      claude: new MockPane("Claude", ["c-open", "c2"]),
      chatgpt: new MockPane("ChatGPT", ["g1"]),
      // 2 debater turns → 2 mediations + 1 synthesis = 3 Gemini posts.
      gemini: new MockPane("Gemini", [
        "CONVERGED: NO\nGUIDANCE: a",
        "CONVERGED: NO\nGUIDANCE: b",
        "SYNTH",
      ]),
    };
    const { hooks, events } = collect();
    const res = await runDebate({ topic: "T", mode: "n-turns", rounds: 2 }, panes, hooks);

    const meds = events.filter((e) => e.type === "mediation");
    expect(meds).toHaveLength(2);
    expect(res.synthesis).toBe("SYNTH");
  });

  it("extend + drainContext: continues the debate and folds in user context", async () => {
    const claude = new MockPane("Claude", ["c1", "c2"]);
    const chatgpt = new MockPane("ChatGPT", ["g1"]);
    const gemini = new MockPane("Gemini", ["CONVERGED: NO\nGUIDANCE: a", "SYNTH"]);
    const panes: Panes = { claude, chatgpt, gemini };

    let ctx: string[] = ["weigh the SECURITY angle"];
    const drainContext = () => {
      const c = ctx;
      ctx = [];
      return c.join("\n");
    };

    await runDebate({ topic: "T", mode: "n-turns", rounds: 1, extend: true }, panes, {
      timing: fastTiming,
      drainContext,
      onEvent: () => {},
    });

    // Extend continues (Claude's opener references continuing, not "opening").
    expect(claude.posts[0]).toContain("CONTINUING");
    // The queued context reached a pane (drained at the opening turn).
    const allPosts = [...claude.posts, ...chatgpt.posts, ...gemini.posts].join("\n");
    expect(allPosts).toContain("weigh the SECURITY angle");
  });

  it("propagates a pre-aborted signal as AbortedError", async () => {
    const panes: Panes = {
      claude: new MockPane("Claude", ["c1"]),
      chatgpt: new MockPane("ChatGPT", ["g1"]),
      gemini: new MockPane("Gemini", ["CONVERGED: YES", "S"]),
    };
    const ac = new AbortController();
    ac.abort();
    await expect(
      runDebate({ topic: "T", mode: "until-converged", rounds: 3 }, panes, {
        timing: fastTiming,
        signal: ac.signal,
      }),
    ).rejects.toBeInstanceOf(AbortedError);
  });
});
