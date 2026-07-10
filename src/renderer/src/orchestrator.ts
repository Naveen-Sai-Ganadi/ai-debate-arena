import type { Adapter } from "./adapters/types";
import { parseMediation, type Mediation } from "./mediation";

export type Mode = "until-converged" | "n-turns" | "manual";
export type Speaker = "claude" | "chatgpt" | "gemini";

export interface DebateConfig {
  topic: string;
  mode: Mode;
  rounds: number; // number of debater turns for n-turns; also the safety cap
  extend?: boolean; // continue an existing debate (don't re-open) instead of starting fresh
}

export interface Turn {
  speaker: Speaker;
  round: number;
  text: string;
  mediation?: Mediation;
}

export interface Panes {
  claude: Adapter;
  chatgpt: Adapter;
  gemini: Adapter;
}

export type DebateEvent =
  | { type: "status"; message: string }
  | { type: "turn"; turn: Turn }
  | { type: "mediation"; index: number; mediation: Mediation }
  | { type: "done"; synthesis: string; transcript: Turn[] }
  | { type: "error"; error: string };

export interface Timing {
  pollMs: number; // gap between reply polls
  replyTimeoutMs: number; // give up on a single reply after this
  sleep: (ms: number) => Promise<void>;
}

const defaultTiming: Timing = {
  pollMs: 2000,
  replyTimeoutMs: 600_000, // 10 minutes — long answers stream slowly
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export interface RunHooks {
  onEvent?: (e: DebateEvent) => void;
  signal?: AbortSignal;
  timing?: Partial<Timing>;
  // Return (and clear) any extra context the user has queued. Called once at the
  // top of each turn so mid-debate context is folded into the next prompt.
  drainContext?: () => string;
}

export class AbortedError extends Error {
  constructor() {
    super("aborted");
    this.name = "AbortedError";
  }
}

// Keep Gemini's input bounded — oversized input makes it error ("Something went
// wrong"). The debaters (Claude/ChatGPT) can take the full text.
function cap(s: string, n = 3000): string {
  return s.length > n ? s.slice(0, n) + "\n…[truncated]" : s;
}

const NAME: Record<Speaker, string> = { claude: "CLAUDE", chatgpt: "CHATGPT", gemini: "GEMINI" };

// ── prompts ──────────────────────────────────────────────────────────────────

function contextBlock(extra: string): string {
  return extra ? `NEW CONTEXT from the user — factor this in:\n"""\n${extra}\n"""\n\n` : "";
}

function openingPrompt(topic: string, extra = ""): string {
  return (
    `You are CLAUDE, opening a rigorous debate against ChatGPT that is overseen by ` +
    `a neutral MEDIATOR. The goal is to reach the single best, correct answer ` +
    `through hard argument.\n\n` +
    `TOPIC: ${topic}\n\n` +
    contextBlock(extra) +
    `State your initial position and argue it clearly, specifically, and concretely. ` +
    `Stay strictly on this topic.`
  );
}

// Continue an existing debate — the pane still holds the prior conversation.
function extendPrompt(topic: string, extra: string): string {
  return (
    `We are CONTINUING the same ongoing debate on TOPIC: ${topic}. You (CLAUDE) and ` +
    `ChatGPT have already been arguing, overseen by a MEDIATOR.\n\n` +
    contextBlock(extra) +
    `Continue the debate: update, defend, or sharpen your position in light of the ` +
    `discussion so far${extra ? " and the new context above" : ""}. Be specific and ` +
    `rigorous. Stay on topic.`
  );
}

// The mediator's dynamic instruction replaces any static "attack the flaws"
// wrapper — Gemini decides what the next speaker should tackle.
function debaterPrompt(
  topic: string,
  otherName: string,
  other: string,
  guidance: string,
  extra = "",
): string {
  return (
    `This is a rigorous debate, overseen by a MEDIATOR.\n\n` +
    `TOPIC: ${topic}\n\n` +
    `${otherName} just argued:\n"""\n${other}\n"""\n\n` +
    contextBlock(extra) +
    `The MEDIATOR directs your next response:\n${guidance || "Respond to their argument."}\n\n` +
    `Follow the mediator's direction${extra ? " and address the new context" : ""}. Engage ` +
    `the disagreements head-on — be specific and rigorous. Do NOT agree unless you are ` +
    `genuinely convinced by their reasoning; if you are fully convinced, say so ` +
    `explicitly and state the answer you now share. Stay on topic.`
  );
}

function mediatorPrompt(
  topic: string,
  lastName: string,
  lastMsg: string,
  otherName: string,
  otherMsg: string,
  nextName: string,
  newContext = "",
): string {
  return (
    `You are the MEDIATOR of a rigorous debate between CLAUDE and CHATGPT. You are ` +
    `NOT a participant — no role-play, no flourish.\n\n` +
    `TOPIC: ${topic}\n\n` +
    `${lastName} just argued:\n"""\n${cap(lastMsg)}\n"""\n\n` +
    (otherMsg ? `Earlier, ${otherName} argued:\n"""\n${cap(otherMsg)}\n"""\n\n` : "") +
    (newContext
      ? `The user has just introduced NEW CONTEXT:\n"""\n${cap(newContext)}\n"""\n` +
        `Because new context just arrived, set CONVERGED: NO and direct ${nextName} to ` +
        `address it.\n\n`
      : "") +
    `Your job:\n` +
    `1. Decide if CLAUDE and CHATGPT have GENUINELY CONVERGED — no substantive ` +
    `disagreement remains and both would endorse the SAME best answer to the topic. ` +
    `Be STRICT: politeness, partial overlap, or one side merely conceding a minor ` +
    `point is NOT convergence. If only one side has argued so far, they have NOT ` +
    `converged.\n` +
    `2. If they have not converged, write specific GUIDANCE telling ${nextName} ` +
    `exactly which unresolved disagreement, flaw, or gap to address next to drive ` +
    `the debate toward the truth.\n\n` +
    `Reply with EXACTLY these two lines and nothing else:\n` +
    `CONVERGED: YES or NO\n` +
    `GUIDANCE: <one or two specific sentences directing ${nextName}; write "converged" if CONVERGED is YES>`
  );
}

function synthPrompt(topic: string, claudeMsg: string, gptMsg: string): string {
  return (
    `You are the MEDIATOR. The debate has ended.\n\n` +
    `TOPIC: ${topic}\n\n` +
    `CLAUDE's final position:\n"""\n${cap(claudeMsg)}\n"""\n\n` +
    `CHATGPT's final position:\n"""\n${cap(gptMsg)}\n"""\n\n` +
    `Write the final answer to the topic that both sides converged on. If they did ` +
    `not fully converge, write the strongest synthesis of their positions and note ` +
    `the one point still unresolved. Be clear, correct, and self-contained.`
  );
}

// ── low-level helpers ────────────────────────────────────────────────────────

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortedError();
}

/**
 * Post `message` to `pane`, then wait for a NEW reply to finish. Done when the
 * reply is non-empty, differs from the pre-post baseline, has held steady across
 * polls, and the pane reports idle (or the text stopped changing long enough).
 */
async function turn(
  pane: Adapter,
  speaker: Speaker,
  round: number,
  message: string,
  t: Timing,
  hooks: RunHooks,
): Promise<Turn> {
  throwIfAborted(hooks.signal);
  const emit = (m: string) => hooks.onEvent?.({ type: "status", message: m });
  const baseline = await pane.latestReply();
  // eslint-disable-next-line no-console
  console.log(`[debate] → posting to ${pane.name} (baseline ${baseline.length} chars)`);
  emit(`Posting to ${pane.name}…`);
  await pane.post(message);

  const deadline = Date.now() + t.replyTimeoutMs;
  let last = baseline;
  let stable = 0;
  while (Date.now() < deadline) {
    throwIfAborted(hooks.signal);
    await t.sleep(t.pollMs);
    const cur = await pane.latestReply();
    const idle = await pane.isIdle();
    const settled = !!cur && cur !== baseline && cur === last;
    stable = settled ? stable + 1 : 0;
    emit(
      `${pane.name}: ${cur.length ? `${cur.length} chars` : "waiting for reply"}` +
        (idle ? "" : " (generating…)"),
    );
    if (settled && (idle || stable >= 3)) {
      // eslint-disable-next-line no-console
      console.log(`[debate] ✓ ${pane.name} reply done (${cur.length} chars, idle=${idle})`);
      const turnObj: Turn = { speaker, round, text: cur };
      hooks.onEvent?.({ type: "turn", turn: turnObj });
      return turnObj;
    }
    last = cur;
  }
  throw new Error(
    `[${pane.name}] timed out after ${Math.round(t.replyTimeoutMs / 1000)}s ` +
      `(saw ${last.length} chars, baseline ${baseline.length}). If it stayed at ` +
      `"generating…" the Stop-button selector is wrong; if it stayed at 0 chars the ` +
      `message selector is wrong — run "Check panes".`,
  );
}

async function mediate(
  gemini: Adapter,
  topic: string,
  last: Speaker,
  lastMsg: string,
  otherMsg: string,
  next: Speaker,
  index: number,
  t: Timing,
  hooks: RunHooks,
  newContext = "",
): Promise<{ mediation: Mediation; turn: Turn }> {
  const prompt = mediatorPrompt(topic, NAME[last], lastMsg, NAME[next], otherMsg, NAME[next], newContext);
  const turnObj = await turn(gemini, "gemini", index, prompt, t, hooks);
  const mediation = parseMediation(turnObj.text);
  hooks.onEvent?.({ type: "mediation", index, mediation });
  return { mediation, turn: { ...turnObj, mediation } };
}

// ── the run loop ─────────────────────────────────────────────────────────────

export interface DebateResult {
  transcript: Turn[];
  synthesis: string;
}

export async function runDebate(
  config: DebateConfig,
  panes: Panes,
  hooks: RunHooks = {},
): Promise<DebateResult> {
  const t: Timing = { ...defaultTiming, ...hooks.timing };
  const maxTurns = Math.max(1, Math.min(config.rounds, 30));
  const transcript: Turn[] = [];
  const emit = (e: DebateEvent) => hooks.onEvent?.(e);

  try {
    // Claude opens (or continues, when extending an existing debate).
    const openCtx = hooks.drainContext?.() ?? "";
    emit({
      type: "status",
      message: config.extend ? "Claude is continuing the debate…" : "Claude is opening the debate…",
    });
    const openPrompt = config.extend
      ? extendPrompt(config.topic, openCtx)
      : openingPrompt(config.topic, openCtx);
    const open = await turn(panes.claude, "claude", 1, openPrompt, t, hooks);
    transcript.push(open);

    let claudeMsg = open.text;
    let gptMsg = "";
    let last: Speaker = "claude";
    let debaterTurns = 0;
    let medIndex = 0;

    // Alternate: mediator guides the next speaker, that speaker responds.
    while (debaterTurns < maxTurns) {
      const next: Speaker = last === "claude" ? "chatgpt" : "claude";
      const lastMsg = last === "claude" ? claudeMsg : gptMsg;
      const otherMsg = last === "claude" ? gptMsg : claudeMsg;

      // Fold in any context the user queued since the last turn.
      const injected = hooks.drainContext?.() ?? "";
      if (injected) emit({ type: "status", message: "New context added — factoring it in…" });

      emit({ type: "status", message: `Gemini (mediator) reviewing ${NAME[last]}…` });
      const { mediation, turn: medTurn } = await mediate(
        panes.gemini,
        config.topic,
        last,
        lastMsg,
        otherMsg,
        next,
        ++medIndex,
        t,
        hooks,
        injected,
      );
      transcript.push(medTurn);

      if (config.mode === "until-converged" && mediation.converged) break;

      emit({ type: "status", message: `${NAME[next]} responding…` });
      const reply = await turn(
        next === "claude" ? panes.claude : panes.chatgpt,
        next,
        debaterTurns + 1,
        debaterPrompt(config.topic, NAME[last], lastMsg, mediation.guidance, injected),
        t,
        hooks,
      );
      transcript.push(reply);

      if (next === "claude") claudeMsg = reply.text;
      else gptMsg = reply.text;
      last = next;
      debaterTurns++;

      if (config.mode === "n-turns" && debaterTurns >= config.rounds) break;
    }

    emit({ type: "status", message: "Gemini writing the final answer…" });
    const synth = await turn(
      panes.gemini,
      "gemini",
      0,
      synthPrompt(config.topic, claudeMsg, gptMsg),
      t,
      hooks,
    );
    const synthesis = synth.text;
    emit({ type: "done", synthesis, transcript });
    return { transcript, synthesis };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit({ type: "error", error: message });
    throw err;
  }
}

// ── manual mode helpers ──────────────────────────────────────────────────────

/** Read the latest reply from `from` and post it into `to`, with mediator guidance. */
export async function relayLatest(
  from: Adapter,
  to: Adapter,
  topic = "",
  guidance = "",
): Promise<string> {
  const text = await from.latestReply();
  if (!text) throw new Error(`[${from.name}] has no reply to relay yet`);
  const fromName = from.name.toUpperCase().includes("CLAUDE") ? "CLAUDE" : "CHATGPT";
  await to.post(debaterPrompt(topic, fromName, text, guidance));
  return text;
}

/** Run the mediator on the two panes' current replies, on demand (manual mode). */
export async function mediateNow(
  panes: Panes,
  topic: string,
  hooks: RunHooks = {},
): Promise<Mediation> {
  const t: Timing = { ...defaultTiming, ...hooks.timing };
  const [c, g] = await Promise.all([panes.claude.latestReply(), panes.chatgpt.latestReply()]);
  const { mediation } = await mediate(panes.gemini, topic, "chatgpt", g, c, "claude", 0, t, hooks);
  return mediation;
}
