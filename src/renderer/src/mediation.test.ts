import { describe, it, expect } from "vitest";
import { parseMediation } from "./mediation";

describe("parseMediation", () => {
  it("parses CONVERGED: YES with guidance", () => {
    const m = parseMediation("CONVERGED: YES\nGUIDANCE: converged");
    expect(m.converged).toBe(true);
    expect(m.guidance).toBe("converged");
  });

  it("parses CONVERGED: NO with a direction", () => {
    const m = parseMediation("CONVERGED: NO\nGUIDANCE: Challenge the claim that X causes Y.");
    expect(m.converged).toBe(false);
    expect(m.guidance).toBe("Challenge the claim that X causes Y.");
  });

  it("is case- and whitespace-insensitive", () => {
    expect(parseMediation("  converged : yes ").converged).toBe(true);
    expect(parseMediation("converged: no").converged).toBe(false);
  });

  it("defaults to NOT converged when unstated", () => {
    const m = parseMediation("They still disagree about the mechanism.");
    expect(m.converged).toBe(false);
  });
});
