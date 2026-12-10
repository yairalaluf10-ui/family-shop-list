import { describe, expect, it } from "vitest";
import { createOpenAIClassifier, parseCategoryAnswer, type AiClassifier } from "../src/aiClassify.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

const noBroadcast = { publish: async () => {} };
const reply = (content: unknown, status = 200) => async () => new Response(JSON.stringify(status === 200 ? { choices: [{ message: { content } }] } : { error: { code: "x" } }), { status });

describe("parseCategoryAnswer", () => {
  it("accepts only a known, non-other category key", () => {
    expect(parseCategoryAnswer('{"category":"pantry"}')).toBe("pantry");
    expect(parseCategoryAnswer('{"category":"other"}')).toBeNull();
    expect(parseCategoryAnswer('{"category":"weapons"}')).toBeNull();
    expect(parseCategoryAnswer('{"category":["pantry"]}')).toBeNull();
    expect(parseCategoryAnswer("pantry")).toBeNull();
    expect(parseCategoryAnswer("")).toBeNull();
  });
});

describe("createOpenAIClassifier", () => {
  it("returns the model's category and sends only the product name, with store:false and no key in the body", async () => {
    let sent: { url: string; init: RequestInit } | undefined;
    const ai = createOpenAIClassifier({ apiKey: "sk-test", fetchImpl: (async (u: string, i: RequestInit) => ((sent = { url: u, init: i }), reply('{"category":"pantry"}')())) as unknown as typeof fetch });
    expect(await ai("טחינה")).toBe("pantry");
    const body = JSON.parse(String(sent!.init.body));
    expect(body.store).toBe(false);
    expect(body.messages[1].content).toBe(JSON.stringify({ product: "טחינה" }));
    expect(String(sent!.init.body)).not.toContain("sk-test");
  });
  it("answers null on a bad answer, an HTTP error or a network error, and never throws", async () => {
    const codes: unknown[] = [];
    const mk = (f: typeof fetch) => createOpenAIClassifier({ apiKey: "k", fetchImpl: f, onFailure: (x) => codes.push(x) });
    expect(await mk(reply('{"category":"nope"}') as unknown as typeof fetch)("a")).toBeNull();
    expect(await mk(reply(null, 500) as unknown as typeof fetch)("b")).toBeNull();
    expect(await mk((async () => { throw new Error("boom"); }) as unknown as typeof fetch)("c")).toBeNull();
    expect(codes).toEqual([{ status: 500, code: "x" }, { code: "network_or_timeout" }]);
  });
  it("caches answers by normalized name (a cache hit costs no call and no budget)", async () => {
    let calls = 0;
    const ai = createOpenAIClassifier({ apiKey: "k", dailyLimit: 1, fetchImpl: (async () => (calls++, reply('{"category":"dairy"}')())) as unknown as typeof fetch });
    expect(await ai("קפיר")).toBe("dairy");
    expect(await ai("  קפיר ")).toBe("dairy");
    expect(calls).toBe(1);
  });
  it("stops calling after the daily limit and resumes the next day", async () => {
    let t = 0;
    let calls = 0;
    const ai = createOpenAIClassifier({ apiKey: "k", dailyLimit: 2, now: () => t, fetchImpl: (async () => (calls++, reply('{"category":"snacks"}')())) as unknown as typeof fetch });
    expect(await ai("a1")).toBe("snacks");
    expect(await ai("a2")).toBe("snacks");
    expect(await ai("a3")).toBeNull();
    expect(calls).toBe(2);
    t += 86_400_000;
    expect(await ai("a3")).toBe("snacks");
  });
});

describe("addItem with the AI classifier", () => {
  const setup = (ai?: AiClassifier) => {
    const svc = createService(new MemoryRepo(), noBroadcast, Date.now, undefined, ai);
    return svc.createGroup("g", "u").then((g: any) => ({ svc, token: g.token as string }));
  };
  const add = (svc: any, token: string, name: string, extra: object = {}) => svc.addItem(token, { name, displayName: "u", ...extra });

  it("asks the AI only for names the dictionary does not know", async () => {
    const asked: string[] = [];
    const { svc, token } = await setup(async (n) => (asked.push(n), "pantry"));
    expect((await add(svc, token, "חלב")).item.category).toBe("dairy");
    expect((await add(svc, token, "טחינה")).item.category).toBe("pantry");
    expect(asked).toEqual(["טחינה"]);
  });
  it("never overrides a category the user chose", async () => {
    const asked: string[] = [];
    const { svc, token } = await setup(async (n) => (asked.push(n), "pantry"));
    expect((await add(svc, token, "טחינה", { category: "snacks" })).item.category).toBe("snacks");
    expect(asked).toEqual([]);
  });
  it("keeps 'other' and still adds the item when the AI has no answer or fails", async () => {
    const none = await setup(async () => null);
    expect((await add(none.svc, none.token, "טחינה")).item.category).toBe("other");
    const boom = await setup(async () => { throw new Error("x"); });
    expect((await add(boom.svc, boom.token, "טחינה")).item.category).toBe("other");
  });
  it("behaves as before without an AI classifier", async () => {
    const { svc, token } = await setup();
    expect((await add(svc, token, "טחינה")).item.category).toBe("other");
  });
});
