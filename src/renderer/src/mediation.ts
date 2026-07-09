// Parses the Mediator's structured reply. Pure — unit-tested in mediation.test.ts.
//
// Expected shape:
//   CONVERGED: YES | NO
//   GUIDANCE: <what the next debater should address>
//
// CONVERGED: YES ends the debate. Anything else (or missing) means keep going.

export interface Mediation {
  converged: boolean;
  guidance: string;
  raw: string;
}

export function parseMediation(raw: string): Mediation {
  const text = raw ?? "";

  const m = /converged\s*[:\-]?\s*(yes|no|true|false)/i.exec(text);
  const converged = m ? /^(yes|true)$/i.test(m[1]) : false; // default: not converged

  let guidance = "";
  const g = /guidance\s*[:\-]?\s*([\s\S]+?)\s*$/i.exec(text);
  if (g) guidance = g[1].trim();

  return { converged, guidance, raw: text };
}
