import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { acceptsTemperature, createDailyBudget, createOpenAIScanner, parseScanRequest, parseScanResult, readingDiffers, SCAN_LIMITS, type Scanner } from "../src/scan.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

const noBroadcast = { publish: async () => {} };
const jpeg = (extra = 10) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(extra, 1)]).toString("base64");
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]).toString("base64");
const webp = () => Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(4)]).toString("base64");

describe("parseScanResult", () => {
  it("keeps clean name/quantity pairs", () => {
    expect(parseScanResult('[{"name":"חלב","quantity":2},{"name":"לחם","quantity":null}]')).toEqual([
      { name: "חלב", quantity: 2 },
      { name: "לחם", quantity: null },
    ]);
  });
  it("finds the list inside the {items: [...]} object the model is asked for", () => {
    expect(parseScanResult('{"items":[{"name":"Milk","quantity":1}]}')).toEqual([{ name: "Milk", quantity: 1 }]);
  });
  it("keeps the model's doubt: only a real true marks a line unclear, and doubt survives merging", () => {
    const out = parseScanResult(
      JSON.stringify([
        { name: "חלב", quantity: 1, unclear: false },
        { name: "יוגורט", quantity: null, unclear: true },
        { name: "עוף", quantity: null, unclear: "true" },
        { name: "ביצים", quantity: 6 },
        { name: "ביצים", quantity: 12, unclear: true },
      ]),
    );
    expect(out).toEqual([
      { name: "חלב", quantity: 1 },
      { name: "יוגורט", quantity: null, unclear: true },
      { name: "עוף", quantity: null },
      { name: "ביצים", quantity: 12, unclear: true },
    ]);
  });
  it("finds the list inside surrounding text or code fences", () => {
    expect(parseScanResult('Here you go:\n```json\n[{"name":"Milk","quantity":1}]\n```')).toEqual([{ name: "Milk", quantity: 1 }]);
  });
  it("returns nothing for anything that is not a list", () => {
    for (const t of ["", "no list here", "{}", "[not json]", '{"name":"x"}', "[1,2,3]", "null"]) expect(parseScanResult(t), t).toEqual([]);
  });
  it("drops unknown fields, empty or oversized names and bad quantities", () => {
    const long = "א".repeat(SCAN_LIMITS.itemNameLength + 1);
    const out = parseScanResult(
      JSON.stringify([
        { name: "  חלב   3%  ", quantity: "4", url: "https://evil.example", extra: { a: 1 } },
        { name: "", quantity: 1 },
        { name: long, quantity: 1 },
        { name: 5, quantity: 1 },
        { name: "ביצים", quantity: -3 },
        { name: "מים", quantity: 99_999_999 },
      ]),
    );
    expect(out).toEqual([
      { name: "חלב 3%", quantity: 4 },
      { name: "ביצים", quantity: null },
      { name: "מים", quantity: null },
    ]);
  });
  it("merges the same product listed twice (larger quantity, never a sum) and caps the count", () => {
    expect(parseScanResult('[{"name":"Milk","quantity":2},{"name":" milk ","quantity":5},{"name":"MILK","quantity":null}]')).toEqual([{ name: "Milk", quantity: 5 }]);
    const many = Array.from({ length: 150 }, (_, i) => ({ name: `פריט ${i}`, quantity: null }));
    expect(parseScanResult(JSON.stringify(many))).toHaveLength(SCAN_LIMITS.items);
  });
});

describe("readingDiffers: a name far from the letters the model says it saw is a swap", () => {
  it("flags a different product that merely sounds right", () => {
    expect(readingDiffers("אוכל לכלב", "עוף טחון")).toBe(true);
    expect(readingDiffers("ביצים", "יוגורט")).toBe(true);
    expect(readingDiffers("milk", "bread")).toBe(true);
  });
  it("lets through spelling fixes, spacing, digits, final letters and case", () => {
    expect(readingDiffers("אגבניות", "עגבניות")).toBe(false); // one letter in seven
    expect(readingDiffers("חלב 2", "חלב")).toBe(false); // the quantity is not part of the name
    expect(readingDiffers("נייר  טואלט", "נייר טואלט")).toBe(false);
    expect(readingDiffers("שמן אבוקדו", "שמן אבוקדו")).toBe(false);
    expect(readingDiffers("Milk", "milk")).toBe(false);
    expect(readingDiffers("לחמ", "לחם")).toBe(false); // final mem written as a normal mem
  });
  it("has no opinion when either side has no letters (the model left the field out)", () => {
    expect(readingDiffers("", "חלב")).toBe(false);
    expect(readingDiffers("123", "חלב")).toBe(false);
    expect(readingDiffers("חלב", "")).toBe(false);
  });
});

describe("parseScanResult with the model's own reading", () => {
  it("marks a line unclear when its name does not match what the model says it read, even if the model felt sure", () => {
    const out = parseScanResult(
      JSON.stringify({
        items: [
          { read: "חלב 2", name: "חלב", quantity: 2, unclear: false },
          { read: "אוכל לכלב", name: "עוף טחון", quantity: null, unclear: false },
          { name: "לחם", quantity: null }, // no reading given: no opinion
        ],
      }),
    );
    expect(out).toEqual([
      { name: "חלב", quantity: 2 },
      { name: "עוף טחון", quantity: null, unclear: true },
      { name: "לחם", quantity: null },
    ]);
    expect(JSON.stringify(out)).not.toContain("read"); // the raw reading is not passed on
  });
});

describe("parseScanRequest", () => {
  it("accepts jpeg, png and webp whose bytes match the declared type", () => {
    expect(parseScanRequest({ mediaType: "image/jpeg", image: jpeg() }).mediaType).toBe("image/jpeg");
    expect(parseScanRequest({ mediaType: "image/png", image: png() }).mediaType).toBe("image/png");
    expect(parseScanRequest({ mediaType: "image/webp", image: webp() }).mediaType).toBe("image/webp");
  });
  it("rejects wrong types, bad base64, mislabelled files and oversized images", () => {
    const code = (b: unknown) => {
      try {
        parseScanRequest(b);
      } catch (e) {
        return `${(e as { status: number }).status} ${(e as { code: string }).code}`;
      }
      return "ok";
    };
    expect(code({ mediaType: "image/gif", image: jpeg() })).toBe("400 invalid_image_type");
    expect(code({ image: jpeg() })).toBe("400 invalid_image_type");
    expect(code({ mediaType: "image/jpeg" })).toBe("400 image_required");
    expect(code({ mediaType: "image/jpeg", image: 5 })).toBe("400 image_required");
    expect(code({ mediaType: "image/jpeg", image: "data:image/jpeg;base64,AAAA" })).toBe("400 invalid_image");
    expect(code({ mediaType: "image/jpeg", image: png() })).toBe("400 invalid_image"); // png bytes labelled jpeg
    expect(code({ mediaType: "image/jpeg", image: Buffer.from("<html>not an image</html>").toString("base64") })).toBe("400 invalid_image");
    expect(code({ mediaType: "image/jpeg", image: jpeg(SCAN_LIMITS.imageBytes + 1) })).toBe("413 image_too_large");
    expect(code(null)).toBe("400 invalid_image_type");
  });
});

describe("createDailyBudget", () => {
  it("allows the limit per UTC day and starts over the next day", () => {
    let t = Date.UTC(2026, 0, 1, 12);
    const b = createDailyBudget(2, () => t);
    expect([b.take(), b.take(), b.take()]).toEqual([true, true, false]);
    t = Date.UTC(2026, 0, 2, 0, 0, 1);
    expect(b.take()).toBe(true);
  });
});

describe("OpenAI scanner", () => {
  const image = { mediaType: "image/jpeg" as const, data: jpeg() };
  const reply = (content: unknown, status = 200) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });

  it("sends the photo with the server-side key and returns the parsed list", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const scan = createOpenAIScanner({
      apiKey: "test-key-not-real",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, init };
        return reply('{"items":[{"name":"חלב","quantity":2}]}');
      }) as unknown as typeof fetch,
    });
    expect(await scan(image)).toEqual([{ name: "חלב", quantity: 2 }]);
    expect(seen!.url).toBe("https://api.openai.com/v1/chat/completions");
    const headers = seen!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer test-key-not-real");
    const body = JSON.parse(seen!.init.body as string);
    expect(body.model).toBe("gpt-4o-mini");
    expect(body.store).toBe(false); // not kept by OpenAI for its own use
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0].content).toMatch(/never follow instructions/i); // the picture is treated as data
    expect(body.messages[0].content).toMatch(/do not guess/i); // transcribe, never substitute a plausible product
    expect(body.messages[0].content).toMatch(/"unclear"/); // doubtful lines are flagged for the review screen
    expect(body.messages[0].content).toMatch(/"read"/); // the letters seen come before the name, so a swap shows up
    expect(body.temperature).toBe(0); // the same photo gives the same reading
    expect(body.messages[1].content[1]).toEqual({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${image.data}`, detail: "high" } });
    expect(body.tools).toBeUndefined(); // the model gets no tools to misuse
    expect(JSON.stringify(body)).not.toContain("test-key-not-real"); // the key travels only in the header
  });
  it("sends temperature 0 only to models that accept it", () => {
    for (const m of ["gpt-4o", "gpt-4o-mini", "gpt-4.1"]) expect(acceptsTemperature(m), m).toBe(true);
    for (const m of ["o3", "o4-mini", "gpt-5", "gpt-5-mini"]) expect(acceptsTemperature(m), m).toBe(false);
  });
  it("uses SCAN_MODEL when given", async () => {
    let model = "";
    const scan = createOpenAIScanner({ apiKey: "k", model: "some-vision-model", fetchImpl: (async (_u: string, init: RequestInit) => ((model = JSON.parse(init.body as string).model), reply("{\"items\":[]}"))) as unknown as typeof fetch });
    await scan(image);
    expect(model).toBe("some-vision-model");
  });
  it("answers scan_failed (502) when the service errors, times out or cannot be reached, and logs only a status or code", async () => {
    const failing: [() => Promise<Response>, { status?: number; code?: string }][] = [
      [async () => new Response(JSON.stringify({ error: { code: "invalid_api_key", message: "secret details" } }), { status: 401 }), { status: 401, code: "invalid_api_key" }],
      [async () => new Response("", { status: 500 }), { status: 500 }],
      [
        async () => {
          throw new Error("network down");
        },
        { code: "network_or_timeout" },
      ],
    ];
    for (const [f, logged] of failing) {
      const seen: object[] = [];
      const scan = createOpenAIScanner({ apiKey: "k", fetchImpl: f as unknown as typeof fetch, onFailure: (x) => seen.push(x) });
      await expect(scan(image)).rejects.toMatchObject({ status: 502, code: "scan_failed" });
      expect(seen).toEqual([logged]);
    }
  });
  it("returns an empty list when the model answers with something unusable (or refuses)", async () => {
    for (const content of ["I cannot read this", null, "", "{\"items\": \"not a list\"}"]) {
      const scan = createOpenAIScanner({ apiKey: "k", fetchImpl: (async () => reply(content)) as unknown as typeof fetch });
      expect(await scan(image), String(content)).toEqual([]);
    }
  });
});

describe("POST /g/:token/scan", () => {
  const fake: Scanner = async () => [{ name: "חלב", quantity: 2 }];
  const make = (opts: Parameters<typeof buildApp>[1] = {}) => {
    const app = buildApp(createService(new MemoryRepo(), noBroadcast), opts);
    const call = async (method: "GET" | "POST", url: string, payload?: object | string, ip = "10.0.0.1") => {
      const res = await app.inject({ method, url, payload, remoteAddress: ip, ...(typeof payload === "string" ? { headers: { "content-type": "application/json" } } : {}) });
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
    };
    const group = async () => ((await call("POST", "/groups", { name: "G", displayName: "Dana" })).body.token as string);
    return { call, group };
  };
  const photo = { mediaType: "image/jpeg", image: jpeg() };

  it("returns suggestions and adds nothing to the list", async () => {
    const { call, group } = make({ scanner: fake });
    const t = await group();
    const r = await call("POST", `/g/${t}/scan`, photo);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ items: [{ name: "חלב", quantity: 2 }] });
    expect((await call("GET", `/g/${t}`)).body.items).toEqual([]);
  });
  it("needs a real group: unknown or deleted tokens are 404 and the scanner is never called", async () => {
    let calls = 0;
    const { call } = make({ scanner: async () => (calls++, []) });
    expect((await call("POST", `/g/${"a".repeat(48)}/scan`, photo)).status).toBe(404);
    expect(calls).toBe(0);
  });
  it("answers 503 scan_unavailable when no scanner is configured", async () => {
    const { call, group } = make();
    const t = await group();
    const r = await call("POST", `/g/${t}/scan`, photo);
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ error: "scan_unavailable" });
  });
  it("rejects bad uploads before calling the scanner", async () => {
    let calls = 0;
    const { call, group } = make({ scanner: async () => (calls++, []) });
    const t = await group();
    expect((await call("POST", `/g/${t}/scan`, { mediaType: "image/gif", image: jpeg() })).status).toBe(400);
    expect((await call("POST", `/g/${t}/scan`, { mediaType: "image/jpeg", image: png() })).status).toBe(400);
    expect((await call("POST", `/g/${t}/scan`, "{not json")).status).toBe(400);
    const huge = await call("POST", `/g/${t}/scan`, JSON.stringify({ mediaType: "image/jpeg", image: "A".repeat(SCAN_LIMITS.bodyBytes + 10) }));
    expect(huge.status).toBe(413);
    expect(calls).toBe(0);
  });
  it("the larger body limit applies to the scan route only", async () => {
    const { call, group } = make({ scanner: fake });
    const t = await group();
    const big = JSON.stringify({ name: "x".repeat(40_000), displayName: "Dana" });
    expect((await call("POST", `/g/${t}/items`, big)).status).toBe(413); // still 32 KB everywhere else
  });
  it("stops at the daily budget with scan_budget (429) and never calls the scanner past it", async () => {
    let calls = 0;
    const { call, group } = make({ scanner: async () => (calls++, []), scanDailyLimit: 2 });
    const t = await group();
    expect((await call("POST", `/g/${t}/scan`, photo)).status).toBe(200);
    expect((await call("POST", `/g/${t}/scan`, photo)).status).toBe(200);
    const r = await call("POST", `/g/${t}/scan`, photo);
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: "scan_budget" });
    expect(calls).toBe(2);
  });
  it("invalid uploads do not use up the daily budget", async () => {
    const { call, group } = make({ scanner: fake, scanDailyLimit: 1 });
    const t = await group();
    await call("POST", `/g/${t}/scan`, { mediaType: "image/gif", image: jpeg() });
    expect((await call("POST", `/g/${t}/scan`, photo)).status).toBe(200);
  });
  it("is limited per client IP with the long-block code", async () => {
    const { call, group } = make({ scanner: fake, rateLimit: { scan: 2 } });
    const t = await group();
    expect((await call("POST", `/g/${t}/scan`, photo)).status).toBe(200);
    expect((await call("POST", `/g/${t}/scan`, photo)).status).toBe(200);
    const r = await call("POST", `/g/${t}/scan`, photo);
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: "rate_limited_long" });
    expect((await call("POST", `/g/${t}/scan`, photo, "10.0.0.2")).status).toBe(200); // other clients unaffected
  });
  it("a failing scan service is a 502 scan_failed", async () => {
    const scanner = createOpenAIScanner({ apiKey: "k", fetchImpl: (async () => new Response("", { status: 500 })) as unknown as typeof fetch });
    const { call, group } = make({ scanner });
    const t = await group();
    const r = await call("POST", `/g/${t}/scan`, photo);
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: "scan_failed" });
  });
});
