import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
const resolveSecret = vi.fn();
const fetchMock = vi.fn();

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send(...args: unknown[]) {
      return send(...args);
    }
  },
  GetObjectCommand: class {
    constructor(public input: unknown) {}
  },
  DeleteObjectCommand: class {
    constructor(public input: unknown) {}
  },
}));

vi.mock("../../lib/runtimeSecrets.js", () => ({
  resolvePlainOrSecretArn: (...args: unknown[]) => resolveSecret(...args),
}));

vi.mock("../../lib/env.js", () => ({
  env: { enableNexiqSignalsS3Ingest: true },
}));

vi.stubGlobal("fetch", fetchMock);

import { classifyStatus, extractSignalItems, handler } from "./signalsIngest.js";

const VALID_ITEM = {
  title: "County CAD RFP",
  vertical: "core_psap",
  agencyName: "Forsyth County 911",
  geography: { state: "NC" },
  confidenceScore: 82,
  confidenceTier: "high",
  dedupeHash: "0123456789abcdef",
};

function s3Event(key: string, bucket = "intake-bucket") {
  return {
    id: "evt-1",
    region: "us-east-1",
    time: "2026-11-24T00:00:00Z",
    detail: { bucket: { name: bucket }, object: { key } },
  } as never;
}

function givenObjectBody(payload: unknown) {
  send.mockResolvedValueOnce({
    Body: { transformToString: async () => JSON.stringify(payload) },
  });
}

function isDelete(cmd: unknown): boolean {
  return cmd != null && cmd.constructor.name === "DeleteObjectCommand";
}

describe("extractSignalItems", () => {
  it("accepts a top-level array, a signals wrapper, and rejects other shapes", () => {
    expect(extractSignalItems([VALID_ITEM])).toHaveLength(1);
    expect(extractSignalItems({ signals: [VALID_ITEM, VALID_ITEM] })).toHaveLength(2);
    expect(extractSignalItems({ items: [] })).toHaveLength(0);
    expect(extractSignalItems("nope")).toHaveLength(0);
  });
});

describe("classifyStatus", () => {
  it("maps 201 → created, other 2xx → duplicate, 4xx → rejected", () => {
    expect(classifyStatus(201)).toBe("created");
    expect(classifyStatus(200)).toBe("duplicate");
    expect(classifyStatus(400)).toBe("rejected");
    expect(classifyStatus(422)).toBe("rejected");
  });

  it("treats 5xx, 401/403, and 429 as transient so the file is kept", () => {
    expect(classifyStatus(500)).toBe("transient");
    expect(classifyStatus(503)).toBe("transient");
    expect(classifyStatus(401)).toBe("transient");
    expect(classifyStatus(403)).toBe("transient");
    expect(classifyStatus(429)).toBe("transient");
  });
});

describe("handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXIQ_SIGNALS_API_BASE_URL = "https://api.test";
    process.env.NEXIQ_SIGNALS_INGEST_API_KEY_SECRET_ARN = "arn:aws:secretsmanager:us-east-1:1:secret:x";
    delete process.env.NEXIQ_SIGNALS_INGEST_MOCK;
    resolveSecret.mockResolvedValue("test-key");
    fetchMock.mockResolvedValue({ status: 201 });
  });

  it("skips non-json keys without touching S3", async () => {
    await handler(s3Event("nexiq_signals_2026-11-24.csv"), {} as never, () => undefined);
    expect(send).not.toHaveBeenCalled();
  });

  it("posts each item with the ingest key and deletes the file on success", async () => {
    givenObjectBody([VALID_ITEM, VALID_ITEM]);
    fetchMock
      .mockResolvedValueOnce({ status: 201 })
      .mockResolvedValueOnce({ status: 200 }); // duplicate
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test/api/signals");
    expect((init.headers as Record<string, string>)["x-nexcort-signals-key"]).toBe("test-key");
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(true);
  });

  it("accepts the { signals: [...] } wrapper shape", async () => {
    givenObjectBody({ signals: [VALID_ITEM] });
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(true);
  });

  it("rejects invalid items but still deletes when nothing is transient", async () => {
    givenObjectBody([VALID_ITEM, { title: "missing everything" }]);
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the valid item posts
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(true);
  });

  it("keeps the file when any item hits a transient failure", async () => {
    givenObjectBody([VALID_ITEM, VALID_ITEM]);
    fetchMock
      .mockResolvedValueOnce({ status: 201 })
      .mockResolvedValueOnce({ status: 503 });
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(false);
  });

  it("keeps the file on 401 (auth misconfig is not an item failure)", async () => {
    givenObjectBody([VALID_ITEM]);
    fetchMock.mockResolvedValueOnce({ status: 401 });
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(false);
  });

  it("keeps the file when fetch throws (network error)", async () => {
    givenObjectBody([VALID_ITEM]);
    fetchMock.mockRejectedValueOnce(new Error("ECONNRESET"));
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(false);
  });

  it("keeps an unparseable file for operator inspection", async () => {
    send.mockResolvedValueOnce({
      Body: { transformToString: async () => "not json{{" },
    });
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(false);
  });

  it("deletes an empty-signals file (vacuous success)", async () => {
    givenObjectBody([]);
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(true);
  });

  it("decodes URL-encoded object keys", async () => {
    givenObjectBody([VALID_ITEM]);
    await handler(s3Event("drops/nexiq_signals_2026-11-24+%281%29.json"), {} as never, () => undefined);
    const getCall = send.mock.calls.find(([cmd]) => cmd.constructor.name === "GetObjectCommand");
    expect((getCall?.[0] as { input: { Key: string } }).input.Key).toBe(
      "drops/nexiq_signals_2026-11-24 (1).json",
    );
  });

  it("mock mode skips HTTP and secrets, still deletes the file", async () => {
    process.env.NEXIQ_SIGNALS_INGEST_MOCK = "1";
    delete process.env.NEXIQ_SIGNALS_API_BASE_URL;
    delete process.env.NEXIQ_SIGNALS_INGEST_API_KEY_SECRET_ARN;
    givenObjectBody([VALID_ITEM, VALID_ITEM]);
    await handler(s3Event("nexiq_signals_2026-11-24.json"), {} as never, () => undefined);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(resolveSecret).not.toHaveBeenCalled();
    expect(send.mock.calls.some(([cmd]) => isDelete(cmd))).toBe(true);
  });
});
