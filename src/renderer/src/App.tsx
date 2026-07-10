import { useMemo, useRef, useState } from "react";
import {
  Play,
  Square,
  Brain,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Home,
  CheckCircle2,
  Search,
  Save as SaveIcon,
  RefreshCw,
  ExternalLink,
  X,
  Plus,
  FastForward,
  History,
} from "lucide-react";
import { Pane, type WebviewElement } from "./Pane";
import { SITES, makeWebviewAdapter, type Adapter } from "./adapters";
import {
  runDebate,
  relayLatest,
  mediateNow,
  AbortedError,
  type DebateEvent,
  type Mode,
  type Panes,
  type Turn,
} from "./orchestrator";
import { toMarkdown, transcriptFilename } from "./transcript";

const MODES: { value: Mode; label: string }[] = [
  { value: "until-converged", label: "Until they converge" },
  { value: "n-turns", label: "N turns" },
  { value: "manual", label: "Manual relay" },
];

// Injected into a pane to list the last dozen substantial text blocks with their
// tag/class/data-attrs — used to find the real assistant-message selector.
const DUMP_CODE = `(function(){
  var arr = Array.prototype.slice.call(document.querySelectorAll('div,article,section,message-content,p,li'));
  var out = [], seen = {};
  for (var i = arr.length - 1; i >= 0 && out.length < 12; i--) {
    var el = arr[i]; var t = (el.innerText || '').trim();
    if (t.length < 40) continue;
    var cls = (typeof el.className === 'string' && el.className) ? ('.' + el.className.trim().split(/\\s+/).slice(0,4).join('.')) : '';
    var data = Array.prototype.filter.call(el.attributes, function(a){return a.name.indexOf('data-')===0;}).map(function(a){return a.name+'='+a.value.slice(0,24);}).join(' ');
    var sig = el.tagName + cls + data;
    if (seen[sig]) continue; seen[sig] = 1;
    out.push(el.tagName.toLowerCase() + cls + (data ? (' [' + data + ']') : '') + '  ::' + t.length + 'ch:: ' + t.slice(0,50).replace(/\\n/g,' '));
  }
  return out.join('\\n');
})()`;

const ICON_BTN =
  "h-8 w-8 grid place-items-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors disabled:opacity-40 disabled:pointer-events-none";
const FIELD =
  "h-9 bg-muted/50 border border-hairline rounded-md px-3 text-sm outline-none focus:ring-1 focus:ring-ring text-foreground";

export default function App() {
  const [topic, setTopic] = useState("");
  const [mode, setMode] = useState<Mode>("until-converged");
  const [rounds, setRounds] = useState(8);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("Log in to all three panes, then set a topic.");
  const [events, setEvents] = useState<DebateEvent[]>([]);
  const [synthesis, setSynthesis] = useState("");
  const [savedPath, setSavedPath] = useState("");
  const [diag, setDiag] = useState("");
  const [contextInput, setContextInput] = useState("");
  const [pending, setPending] = useState(0);
  const transcriptRef = useRef<Turn[]>([]);
  const pendingContextRef = useRef<string[]>([]);

  // Drained once at the top of each turn by the orchestrator (see RunHooks).
  const drainContext = () => {
    const c = pendingContextRef.current;
    if (c.length) {
      pendingContextRef.current = [];
      setPending(0);
    }
    return c.join("\n\n");
  };

  function onAddContext() {
    const c = contextInput.trim();
    if (!c) return;
    pendingContextRef.current.push(c);
    setPending((n) => n + 1);
    setContextInput("");
    setStatus(
      running
        ? "Context queued — the debate will factor it into the next turn."
        : "Context added — press Extend to continue the debate with it.",
    );
  }

  const claudeRef = useRef<WebviewElement>(null);
  const chatgptRef = useRef<WebviewElement>(null);
  const geminiRef = useRef<WebviewElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const panes = (): Panes => {
    const mk = (ref: React.RefObject<WebviewElement>, id: keyof typeof SITES): Adapter => {
      if (!ref.current) throw new Error(`${SITES[id].label} pane not ready`);
      return makeWebviewAdapter(SITES[id].label, ref.current, SITES[id].selectors);
    };
    return { claude: mk(claudeRef, "claude"), chatgpt: mk(chatgptRef, "chatgpt"), gemini: mk(geminiRef, "gemini") };
  };

  const pushEvent = (e: DebateEvent) => setEvents((prev) => [...prev, e]);

  // Fresh chat in every pane so a previous debate's history can't bleed into this
  // one. Navigate each pane to its new-chat URL, then wait for its composer.
  async function resetPanes() {
    const refs: [keyof typeof SITES, React.RefObject<WebviewElement>][] = [
      ["claude", claudeRef],
      ["chatgpt", chatgptRef],
      ["gemini", geminiRef],
    ];
    for (const [id, ref] of refs) {
      const el = ref.current;
      if (!el) continue;
      try {
        await el.loadURL(SITES[id].url);
      } catch {
        el.setAttribute("src", SITES[id].url);
      }
    }
    const p = panes();
    const waitReady = async (a: Adapter) => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        try {
          if ((await a.probe()).composer) return true;
        } catch {
          /* still navigating */
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      return false;
    };
    await Promise.all([waitReady(p.claude), waitReady(p.chatgpt), waitReady(p.gemini)]);
  }

  async function onCheckPanes() {
    setDiag("Checking…");
    const p = panes();
    const lines: string[] = [];
    for (const [id, a] of [
      ["Claude", p.claude],
      ["ChatGPT", p.chatgpt],
      ["Gemini", p.gemini],
    ] as const) {
      try {
        const r = await a.probe();
        lines.push(
          `${id}: composer ${r.composer ? "✓" : "✗"} · send ${r.send ? "✓" : "✗"} · ` +
            `generating ${r.generating ? "yes" : "no"} · messages ${r.messages}` +
            (r.sample ? ` · last: "${r.sample}"` : ""),
        );
      } catch (err) {
        lines.push(`${id}: probe error — ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setDiag(lines.join("\n"));
  }

  async function onDump() {
    setDiag("Dumping DOM…");
    const refs: [string, React.RefObject<WebviewElement>][] = [
      ["Claude", claudeRef],
      ["ChatGPT", chatgptRef],
      ["Gemini", geminiRef],
    ];
    const parts: string[] = [];
    for (const [name, ref] of refs) {
      try {
        const r = ref.current ? await ref.current.executeJavaScript(DUMP_CODE) : "(no pane)";
        parts.push(`━━ ${name} ━━\n${r}`);
      } catch (err) {
        parts.push(`━━ ${name} ━━\nerror: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setDiag(parts.join("\n\n"));
  }

  // Reopen the most recent conversation in each pane (e.g. after restarting the
  // app), so a prior debate can be retrieved and extended.
  async function onLoadLastChats() {
    setStatus("Loading the last chat in each pane…");
    const p = panes();
    const order = [
      ["Claude", p.claude],
      ["ChatGPT", p.chatgpt],
      ["Gemini", p.gemini],
    ] as const;
    const results = await Promise.all(
      order.map(([, a]) => a.openLastChat().catch(() => ({ ok: false }))),
    );
    await Promise.all(
      order.map(async ([, a]) => {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          try {
            if ((await a.probe()).composer) return;
          } catch {
            /* still loading */
          }
          await new Promise((r) => setTimeout(r, 500));
        }
      }),
    );
    const summary = results.map((r, i) => `${order[i][0]} ${r.ok ? "✓" : "✗"}`).join(" · ");
    const anyOk = results.some((r) => r.ok);
    setStatus(
      `Last chats: ${summary}. ` +
        (anyOk
          ? "Add context if you like, then press Extend to continue."
          : "Couldn't find recent chats — use Check/Dump to tune the sidebar selector."),
    );
  }

  // The four per-pane nav controls (Back / Forward / Reload / Home).
  function navButtons(ref: React.RefObject<WebviewElement>, homeUrl: string) {
    const safe = (fn: (el: WebviewElement) => void) => () => {
      const el = ref.current;
      if (!el) return;
      try {
        fn(el);
      } catch {
        /* not dom-ready yet */
      }
    };
    const go = (url: string) =>
      safe((el) => {
        try {
          void el.loadURL(url);
        } catch {
          el.setAttribute("src", url);
        }
      });
    return (
      <div className="flex items-center gap-0.5">
        <button className={ICON_BTN + " h-7 w-7"} title="Back" onClick={safe((el) => el.goBack())}>
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button className={ICON_BTN + " h-7 w-7"} title="Forward" onClick={safe((el) => el.goForward())}>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button className={ICON_BTN + " h-7 w-7"} title="Reload" onClick={safe((el) => el.reload())}>
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <button className={ICON_BTN + " h-7 w-7"} title="Home / sign-in page" onClick={go(homeUrl)}>
          <Home className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  async function saveIfDone(turns: Turn[], finalSynthesis: string) {
    try {
      const md = toMarkdown(topic, mode, turns, finalSynthesis);
      const path = await window.api.saveTranscript(transcriptFilename(topic), md);
      setSavedPath(path);
    } catch (err) {
      pushEvent({ type: "error", error: `save failed: ${String(err)}` });
    }
  }

  // Shared runner. `extend=false` starts fresh (resets the panes); `extend=true`
  // continues the existing debate in place (panes keep their conversation), so a
  // debate can be extended with new context after it has ended.
  async function runWith(extend: boolean) {
    if (running) return;
    if (!topic.trim()) {
      setStatus("Enter a topic first.");
      return;
    }
    if (!extend) {
      setEvents([]);
      transcriptRef.current = [];
    }
    setSynthesis("");
    setSavedPath("");
    setRunning(true);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      if (!extend) {
        setStatus("Starting fresh chats in all three panes…");
        await resetPanes();
      }
      const result = await runDebate({ topic: topic.trim(), mode, rounds, extend }, panes(), {
        signal: ac.signal,
        drainContext,
        onEvent: (e) => {
          pushEvent(e);
          if (e.type === "status") setStatus(e.message);
          if (e.type === "turn") transcriptRef.current.push(e.turn);
          if (e.type === "mediation") {
            for (let i = transcriptRef.current.length - 1; i >= 0; i--) {
              const tr = transcriptRef.current[i];
              if (tr.speaker === "gemini" && !tr.mediation) {
                tr.mediation = e.mediation;
                break;
              }
            }
          }
          if (e.type === "done") {
            setSynthesis(e.synthesis);
            setStatus(extend ? "Extended — new answer ready." : "Done — the debate converged.");
          }
          if (e.type === "error") setStatus(`Error: ${e.error}`);
        },
      });
      await saveIfDone(transcriptRef.current, result.synthesis);
    } catch (err) {
      if (err instanceof AbortedError) setStatus("Stopped.");
      else setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  const onStart = () => runWith(false);
  const onExtend = () => runWith(true);

  function onStop() {
    abortRef.current?.abort();
  }

  async function onManual(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err) {
      setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function onSaveTranscript() {
    if (!transcriptRef.current.length && !synthesis) {
      setStatus("Nothing to save yet — run a debate first.");
      return;
    }
    const md = toMarkdown(topic, mode, transcriptRef.current, synthesis);
    const path = await window.api.saveTranscriptAs(transcriptFilename(topic), md);
    if (path) {
      setSavedPath(path);
      setStatus(`Saved transcript → ${path}`);
    }
  }

  const mediations = useMemo(
    () => events.filter((e): e is Extract<DebateEvent, { type: "mediation" }> => e.type === "mediation"),
    [events],
  );

  const paneHeader = (title: string, subtitle: string, accentVar: string, ref: React.RefObject<WebviewElement>, homeUrl: string) => (
    <div className="flex items-center justify-between px-4 py-2.5 border-b border-hairline">
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className="h-2 w-2 rounded-full shrink-0"
          style={{ background: `var(${accentVar})`, boxShadow: `0 0 12px var(${accentVar})` }}
        />
        <div className="min-w-0">
          <div className="text-sm font-semibold tracking-tight truncate">{title}</div>
          <div className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{subtitle}</div>
        </div>
      </div>
      {navButtons(ref, homeUrl)}
    </div>
  );

  return (
    <div className="dark h-screen w-screen flex flex-col overflow-hidden text-foreground">
      {/* Top control bar */}
      <header className="glass-bar sticky top-0 z-20 border-b border-hairline">
        <div className="flex items-center gap-3 px-4 h-14">
          <div className="flex items-center gap-2.5 pr-3 mr-1 border-r border-hairline h-8">
            <div className="h-7 w-7 rounded-full grid place-items-center" style={{ background: "var(--gradient-primary)" }}>
              <Brain className="h-3.5 w-3.5 text-primary-foreground" />
            </div>
            <div className="leading-tight">
              <div className="text-[13px] font-semibold tracking-tight">AI Debate Arena</div>
              <div className="text-[9.5px] uppercase tracking-[0.16em] text-muted-foreground">Multi-agent</div>
            </div>
          </div>

          <input
            className={FIELD + " flex-1 min-w-0"}
            placeholder="Enter a topic to debate…"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            disabled={running}
          />

          <select
            className={FIELD + " w-[180px] cursor-pointer"}
            value={mode}
            onChange={(e) => setMode(e.target.value as Mode)}
            disabled={running}
          >
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>

          {mode !== "manual" && (
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted-foreground whitespace-nowrap">
                {mode === "n-turns" ? "Turns" : "Max turns"}
              </label>
              <input
                type="number"
                min={1}
                max={30}
                value={rounds}
                onChange={(e) => setRounds(Number(e.target.value) || 1)}
                disabled={running}
                className={FIELD + " w-16 text-center"}
              />
            </div>
          )}

          {mode === "manual" ? (
            <div className="flex items-center gap-1.5">
              <button
                className={FIELD + " px-3 hover:bg-accent cursor-pointer"}
                onClick={() => onManual(async () => void (await relayLatest(panes().claude, panes().chatgpt, topic)))}
              >
                Claude → GPT
              </button>
              <button
                className={FIELD + " px-3 hover:bg-accent cursor-pointer"}
                onClick={() => onManual(async () => void (await relayLatest(panes().chatgpt, panes().claude, topic)))}
              >
                GPT → Claude
              </button>
              <button
                className={FIELD + " px-3 hover:bg-accent cursor-pointer"}
                onClick={() =>
                  onManual(async () => {
                    const m = await mediateNow(panes(), topic);
                    pushEvent({ type: "mediation", index: mediations.length + 1, mediation: m });
                  })
                }
              >
                Mediate now
              </button>
            </div>
          ) : running ? (
            <button
              onClick={onStop}
              className="h-9 px-4 gap-1.5 inline-flex items-center rounded-md text-sm font-medium bg-destructive text-destructive-foreground hover:brightness-110"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop
            </button>
          ) : (
            <button
              onClick={onStart}
              className="h-9 px-4 gap-1.5 inline-flex items-center rounded-md text-sm font-medium btn-primary-gradient hover:brightness-110"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Start
            </button>
          )}

          <div className="flex items-center gap-0.5 pl-1 ml-1 border-l border-hairline h-8">
            <button className={ICON_BTN} title="Check panes" onClick={onCheckPanes} disabled={running}>
              <CheckCircle2 className="h-4 w-4" />
            </button>
            <button className={ICON_BTN} title="Dump DOM" onClick={onDump} disabled={running}>
              <Search className="h-4 w-4" />
            </button>
            <button
              className={ICON_BTN}
              title="New chats in all panes"
              disabled={running}
              onClick={() =>
                onManual(async () => {
                  setStatus("Starting fresh chats…");
                  await resetPanes();
                  setStatus("Fresh chats ready.");
                })
              }
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              className={ICON_BTN}
              title="Load the last chat into each pane (then Extend)"
              disabled={running}
              onClick={() => onManual(onLoadLastChats)}
            >
              <History className="h-4 w-4" />
            </button>
            <button className={ICON_BTN} title="Save transcript" onClick={onSaveTranscript}>
              <SaveIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Status strip */}
        <div className="flex items-center gap-2.5 px-4 h-7 text-[11.5px] text-muted-foreground border-t border-hairline bg-background/40">
          <span
            className="pulse-dot inline-block h-1.5 w-1.5 rounded-full"
            style={{ color: "var(--color-gemini)", background: "var(--color-gemini)" }}
          />
          <span className="truncate">{status}</span>
          {mediations.length > 0 && (
            <>
              <span className="text-hairline">·</span>
              <span className="font-mono">{mediations.length} mediations</span>
            </>
          )}
        </div>

        {/* Add-context bar — inject extra context at any point, or extend a
            finished debate with it. */}
        <div className="flex items-center gap-2 px-4 h-11 border-t border-hairline bg-background/30">
          <input
            className={FIELD + " flex-1 min-w-0"}
            placeholder="Add context to steer the debate — folded into the next turn…"
            value={contextInput}
            onChange={(e) => setContextInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onAddContext();
            }}
          />
          <button
            className={FIELD + " px-3 hover:bg-accent cursor-pointer inline-flex items-center gap-1.5"}
            onClick={onAddContext}
            title="Queue this context for the next turn"
          >
            <Plus className="h-3.5 w-3.5" /> Add context{pending > 0 ? ` (${pending})` : ""}
          </button>
          {!running && (
            <button
              className="h-9 px-4 gap-1.5 inline-flex items-center rounded-md text-sm font-medium btn-primary-gradient hover:brightness-110"
              onClick={onExtend}
              title="Continue the debate that's currently in the panes (with any added context)"
            >
              <FastForward className="h-3.5 w-3.5 fill-current" /> Extend
            </button>
          )}
        </div>

        {diag && (
          <div className="relative max-h-[38vh] overflow-auto border-t border-hairline bg-background/60">
            <button
              className={ICON_BTN + " sticky top-1.5 float-right mr-2 h-6 w-6"}
              title="Close"
              onClick={() => setDiag("")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <pre className="m-0 px-4 py-2 pr-9 text-[12px] leading-relaxed font-mono whitespace-pre-wrap">{diag}</pre>
          </div>
        )}
      </header>

      {/* Main columns */}
      <main className="flex-1 min-h-0 grid gap-3 p-3" style={{ gridTemplateColumns: "1fr 1fr 0.8fr" }}>
        <section className="panel rounded-2xl flex flex-col min-h-0 overflow-hidden">
          {paneHeader("Claude", "Debater · A", "--color-claude", claudeRef, SITES.claude.url)}
          <div className="flex-1 min-h-0">
            <Pane ref={claudeRef} src={SITES.claude.url} partition={SITES.claude.partition} />
          </div>
        </section>

        <section className="panel rounded-2xl flex flex-col min-h-0 overflow-hidden">
          {paneHeader("ChatGPT", "Debater · B", "--color-gpt", chatgptRef, SITES.chatgpt.url)}
          <div className="flex-1 min-h-0">
            <Pane ref={chatgptRef} src={SITES.chatgpt.url} partition={SITES.chatgpt.partition} />
          </div>
        </section>

        <section className="flex flex-col gap-3 min-h-0">
          <div className="panel rounded-2xl flex flex-col min-h-0 overflow-hidden flex-1">
            {paneHeader("Gemini", "Mediator", "--color-gemini", geminiRef, SITES.gemini.url)}
            <div className="flex-1 min-h-0">
              <Pane ref={geminiRef} src={SITES.gemini.url} partition={SITES.gemini.partition} />
            </div>
          </div>

          <div className="panel rounded-2xl flex flex-col min-h-0 overflow-hidden" style={{ height: "38%" }}>
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-hairline">
              <div className="flex items-center gap-2">
                <div className="text-sm font-semibold tracking-tight">Mediation log</div>
                <span className="text-[10px] font-mono text-muted-foreground px-1.5 py-0.5 rounded bg-muted">
                  {mediations.length}
                </span>
              </div>
              <span className="text-[10.5px] text-muted-foreground uppercase tracking-[0.14em]">live</span>
            </div>
            <div className="flex-1 overflow-auto p-3 space-y-1.5">
              {mediations.length === 0 && (
                <div className="text-xs text-muted-foreground px-1">No mediation yet.</div>
              )}
              {mediations.map((m, i) => {
                const converged = m.mediation.converged;
                return (
                  <div
                    key={i}
                    className="flex items-start gap-2.5 px-2.5 py-2 rounded-lg hover:bg-muted/40 transition-colors"
                    style={
                      converged
                        ? {
                            background: "color-mix(in oklab, var(--color-success) 12%, transparent)",
                            border: "1px solid color-mix(in oklab, var(--color-success) 30%, transparent)",
                          }
                        : undefined
                    }
                  >
                    <span className="text-[10.5px] font-mono text-muted-foreground w-6 pt-0.5">#{m.index}</span>
                    <div className="min-w-0 flex-1">
                      <span
                        className="text-[9.5px] uppercase tracking-[0.14em] font-semibold px-1.5 py-0.5 rounded"
                        style={
                          converged
                            ? { color: "var(--color-success)", background: "color-mix(in oklab, var(--color-success) 15%, transparent)" }
                            : { color: "var(--color-muted-foreground)", background: "var(--color-muted)" }
                        }
                      >
                        {converged ? "CONVERGED" : "continue"}
                      </span>
                      {m.mediation.guidance && (
                        <div className="text-[12.5px] text-foreground/85 leading-snug mt-1">{m.mediation.guidance}</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* Final answer */}
      {synthesis && (
        <footer className="panel border-t border-hairline mx-3 mb-3 rounded-2xl overflow-hidden max-h-[32vh] flex flex-col">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-hairline">
            <div className="flex items-center gap-2.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: "var(--color-success)", boxShadow: "0 0 10px var(--color-success)" }}
              />
              <div className="text-sm font-semibold tracking-tight">Final answer</div>
              <span className="text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">converged</span>
            </div>
            <div className="flex items-center gap-3">
              {savedPath && (
                <button
                  className="flex items-center gap-1.5 text-[11.5px] font-mono text-muted-foreground hover:text-foreground transition-colors"
                  title="Reveal in Finder"
                  onClick={() => window.api.reveal(savedPath)}
                >
                  saved → {savedPath}
                  <ExternalLink className="h-3 w-3" />
                </button>
              )}
              <button
                className="h-7 px-2 gap-1.5 inline-flex items-center text-xs rounded-md hover:bg-accent text-muted-foreground hover:text-foreground"
                onClick={onSaveTranscript}
              >
                <SaveIcon className="h-3.5 w-3.5" />
                Save
              </button>
            </div>
          </div>
          <div className="px-4 py-3 text-[13px] leading-relaxed text-foreground/85 overflow-auto whitespace-pre-wrap">
            {synthesis}
          </div>
        </footer>
      )}
    </div>
  );
}
