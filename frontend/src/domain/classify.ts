import { CATEGORY_KEYWORDS, OTHER } from "./categories.js";
import { normalizeName } from "./normalize.js";

const tokenize = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Hebrew definite article prefix: "החלב" should match "חלב". */
const stripHe = (t: string) => (t.length > 2 && t.startsWith("ה") ? t.slice(1) : t);

/**
 * Keyword-based classifier. Returns a category key, or "other" when nothing matches.
 * Longer (multi-word) keywords are tried first so "תפוח אדמה" wins over "תפוח".
 */
export function classify(name: string): string {
  const normalized = normalizeName(name);
  const tokens = tokenize(normalized);
  const tokenSet = new Set(tokens.flatMap((t) => [t, stripHe(t)]));
  const padded = ` ${tokens.join(" ")} `;

  const entries = Object.entries(CATEGORY_KEYWORDS)
    .flatMap(([cat, kws]) => kws.map((kw) => ({ cat, kw })))
    .sort((a, b) => b.kw.length - a.kw.length);

  for (const { cat, kw } of entries) {
    if (kw.includes(" ")) {
      if (padded.includes(` ${kw} `) || padded.includes(` ה${kw} `)) return cat;
    } else if (tokenSet.has(kw)) {
      return cat;
    }
  }
  return OTHER;
}
