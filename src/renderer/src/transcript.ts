import type { Mode, Turn } from "./orchestrator";

// Pure formatting — turns a finished debate into a saveable Markdown document.

export function toMarkdown(
  topic: string,
  mode: Mode,
  turns: Turn[],
  synthesis: string,
): string {
  const lines: string[] = [];
  lines.push(`# Debate: ${topic || "(untitled)"}`);
  lines.push("");
  lines.push(`- **Mode:** ${mode}`);
  lines.push(`- **Turns:** ${turns.length}`);
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const t of turns) {
    const who = t.speaker === "gemini" ? "Gemini (Mediator)" : t.speaker;
    lines.push(`### ${who} — turn ${t.round}`);
    if (t.mediation) {
      const m = t.mediation;
      lines.push(`> **CONVERGED:** ${m.converged ? "YES" : "NO"}`);
      if (m.guidance) lines.push(`> **GUIDANCE:** ${m.guidance}`);
    } else {
      lines.push(t.text);
    }
    lines.push("");
  }

  lines.push("---");
  lines.push("");
  lines.push("## Final answer (Gemini synthesis)");
  lines.push("");
  lines.push(synthesis || "(none)");
  lines.push("");
  return lines.join("\n");
}

/** A filesystem-safe, timestamped filename. (App runtime — Date is fine here.) */
export function transcriptFilename(topic: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const slug =
    topic
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "debate";
  return `${stamp}_${slug}.md`;
}
