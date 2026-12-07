import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const backend = new URL("../../../backend/src/domain/", import.meta.url);
const files = ["normalize", "duplicates", "categories", "classify", "limits"];

describe.skipIf(!existsSync(new URL("normalize.ts", backend)))("domain copies stay identical to the backend", () => {
  for (const f of files) {
    it(`${f}.ts`, () => {
      const norm = (s: string) => s.replace(/\r\n/g, "\n");
      expect(norm(readFileSync(new URL(`./${f}.ts`, import.meta.url), "utf8"))).toBe(norm(readFileSync(new URL(`${f}.ts`, backend), "utf8")));
    });
  }
});
