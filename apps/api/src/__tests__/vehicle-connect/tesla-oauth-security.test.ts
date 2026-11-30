/**
 * Tesla OAuth security regression (simulated; `fetch` is always a mock). Covers directive section 3 + 10:
 * forbidden / unexpected / missing scopes at callback and refresh, expired / revoked authorization, refresh-token
 * rotation, concurrent refresh, state tampering, callback replay, wrong participant, no secrets in logs/audit.
 */
import { describe, expect, it } from "vitest";
import {
  PARTICIPANT,
  DEFAULT_SCOPES,
  accessTokenWithScopes,
  flagsFrom,
  httpResponse,
  makeOAuthHarness,
  tokenResponse,
} from "./tesla-test-helpers.js";

const CODE = "auth_code_simulated_0001";

function expectNoSecrets(h: ReturnType<typeof makeOAuthHarness>, secrets: string[]) {
  const blob = JSON.stringify(h.auditSink.events);
  for (const s of secrets) expect(blob).not.toContain(s);
}

describe("callback scope policy", () => {
  const forbidden = ["vehicle_cmds", "vehicle_charging_cmds", "energy_cmds", "energy_device_data", "user_data"];

  it.each(forbidden)("rejects a token whose scp claim carries %s and persists nothing", async (bad) => {
    const h = makeOAuthHarness({ fetchImpl: async () => tokenResponse({ scopes: [...DEFAULT_SCOPES, bad], access: accessTokenWithScopes([...DEFAULT_SCOPES, bad]), refresh: "rt_secret_value_zzz" }) });
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "SCOPE_POLICY_VIOLATION" });
    expect(await h.connectionStore.getConnection(PARTICIPANT)).toBeNull();
    expect(h.auditTypes()).toContain("vehicle_connect.tesla.scope_policy_violation");
    expectNoSecrets(h, ["rt_secret_value_zzz", CODE]);
  });

  it("rejects an unexpected additional scope", async () => {
    const scopes = [...DEFAULT_SCOPES, "some_future_scope"];
    const h = makeOAuthHarness({ fetchImpl: async () => tokenResponse({ scopes }) });
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "SCOPE_POLICY_VIOLATION" });
    expect(await h.connectionStore.getConnection(PARTICIPANT)).toBeNull();
  });

  it("rejects a token missing a required scope (participant unticked location)", async () => {
    const h = makeOAuthHarness({ fetchImpl: async () => tokenResponse({ scopes: ["openid", "offline_access", "vehicle_device_data"] }) });
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "SCOPE_POLICY_VIOLATION" });
    expect(await h.connectionStore.getConnection(PARTICIPANT)).toBeNull();
  });

  it("fails closed when scopes are undeterminable (opaque token, no scope field)", async () => {
    const h = makeOAuthHarness({ fetchImpl: async () => tokenResponse({ access: "opaque-token-without-claims" }) });
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "SCOPE_POLICY_VIOLATION" });
    expect(await h.connectionStore.getConnection(PARTICIPANT)).toBeNull();
  });

  it("a benign response-body scope cannot mask a forbidden scp claim (union is judged)", async () => {
    const h = makeOAuthHarness({
      fetchImpl: async () => tokenResponse({ access: accessTokenWithScopes([...DEFAULT_SCOPES, "vehicle_cmds"]), bodyScope: DEFAULT_SCOPES.join(" ") }),
    });
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "SCOPE_POLICY_VIOLATION" });
  });

  it("accepts the exact approved set and tolerates benign identity scopes without persisting them", async () => {
    const h = makeOAuthHarness({ fetchImpl: async () => tokenResponse({ scopes: [...DEFAULT_SCOPES, "email", "profile"] }) });
    await h.link();
    const conn = await h.connectionStore.getConnection(PARTICIPANT);
    expect(conn?.scopes.sort()).toEqual([...DEFAULT_SCOPES].sort());
    expect(conn?.scopes).not.toContain("vehicle_cmds");
    // Audit detail keys survive redaction; no token material is present.
    expect(h.auditSink.events.find((e) => e.eventType === "vehicle_connect.tesla.oauth_linked")?.details).toMatchObject({ generation: 1 });
  });

  it("the authorization URL requests only approved scopes and demands them", async () => {
    const h = makeOAuthHarness();
    const { url } = await h.start();
    expect(url.searchParams.get("scope")!.split(" ")).toEqual(DEFAULT_SCOPES);
    expect(url.searchParams.get("scope")).not.toContain("vehicle_cmds");
    expect(url.searchParams.get("prompt_missing_scopes")).toBe("true");
    expect(url.searchParams.get("require_requested_scopes")).toBe("true");
    expect(url.host).toBe("auth.tesla.com");
  });
});

describe("callback state, replay and participant binding", () => {
  it("rejects replayed state with no second token exchange", async () => {
    const h = makeOAuthHarness();
    const s = await h.start();
    await h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie });
    const calls = h.fetchMock.mock.calls.length;
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });
    expect(h.fetchMock.mock.calls.length).toBe(calls);
  });

  it("rejects tampered, missing and unknown state with zero network calls", async () => {
    const h = makeOAuthHarness();
    const s = await h.start();
    for (const state of [`${s.state}x`, s.state.slice(1), "unknown-state-value-abcdefghijklmnop"]) {
      await expect(h.service.handleOAuthCallback({ query: { code: CODE, state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });
    }
    await expect(h.service.handleOAuthCallback({ query: { code: CODE }, browserBindingCookieValue: s.cookie })).rejects.toBeDefined();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: undefined })).rejects.toBeDefined();
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it("rejects expired state (> TTL) with zero network calls", async () => {
    const h = makeOAuthHarness();
    const s = await h.start();
    h.advanceMs(60 * 60 * 1000);
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a callback completed in a different participant's session before any exchange", async () => {
    const h = makeOAuthHarness();
    const s = await h.start("participant-victim-0001");
    await expect(
      h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie, expectedParticipantId: "participant-attacker-0002" }),
    ).rejects.toMatchObject({ code: "PARTICIPANT_MISMATCH", statusCode: 403 });
    expect(h.fetchMock).not.toHaveBeenCalled();
    expect(await h.connectionStore.getConnection("participant-victim-0001")).toBeNull();
    expect(await h.connectionStore.getConnection("participant-attacker-0002")).toBeNull();
  });

  it("a participant mismatch burns the state (attacker cannot retry it)", async () => {
    const h = makeOAuthHarness();
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie, expectedParticipantId: "someone-else-00000001" })).rejects.toMatchObject({ code: "PARTICIPANT_MISMATCH" });
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });
  });

  it("Tesla authorization errors consume state, surface a generic denial, and never exchange", async () => {
    const h = makeOAuthHarness();
    const s = await h.start();
    await expect(
      h.service.handleOAuthCallback({ query: { error: "access_denied", state: s.state }, browserBindingCookieValue: s.cookie }),
    ).rejects.toMatchObject({ code: "UPSTREAM_OAUTH_DENIED" });
    expect(h.fetchMock).not.toHaveBeenCalled();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });
  });

  it("an expired authorization code (invalid_auth_code) fails the exchange without storing a connection", async () => {
    const h = makeOAuthHarness({ fetchImpl: async () => httpResponse(400, { error: "invalid_auth_code", error_description: "Authorization code secret-ish-123" }) });
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "TOKEN_EXCHANGE_FAILED" });
    expect(await h.connectionStore.getConnection(PARTICIPANT)).toBeNull();
    expectNoSecrets(h, ["secret-ish-123", CODE]);
  });

  it("maps Tesla 429 on exchange to a retryable error", async () => {
    const h = makeOAuthHarness({ fetchImpl: async () => httpResponse(429, { error: "rate_limited" }) });
    const s = await h.start();
    await expect(h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie })).rejects.toMatchObject({ code: "UPSTREAM_RATE_LIMITED" });
  });

  it("a stale step-up authentication cannot start linking", async () => {
    const h = makeOAuthHarness();
    await expect(
      h.service.startOAuthLinking({ participantId: PARTICIPANT, authTimeEpochSeconds: Math.floor(Date.now() / 1000) - 99_999 }),
    ).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
  });
});

describe("gating: denied OAuth operations make zero external requests", () => {
  const denied: Array<[string, Parameters<typeof makeOAuthHarness>[0]]> = [
    ["TESLA_LIVE_HTTP_ENABLED off", { flags: flagsFrom({}, ["TESLA_LIVE_HTTP_ENABLED"]) }],
    ["linking flag off", { flags: flagsFrom({}, ["VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED"]) }],
    ["tesla manufacturer flag off", { flags: flagsFrom({}, ["VEHICLE_CONNECT_TESLA_ENABLED"]) }],
    ["parent flag off", { flags: flagsFrom({}, ["VEHICLE_CONNECT_ENABLED"]) }],
    ["global kill switch", { gate: { killSwitches: { global: true } } }],
    ["tesla kill switch", { gate: { killSwitches: { manufacturers: { tesla: true } } } }],
    ["dev stage without production approval", { gate: { deploymentStage: "dev" } }],
  ];

  it.each(denied)("%s", async (_name, opts) => {
    const h = makeOAuthHarness(opts);
    // start() may itself be denied; either way no outbound request is allowed.
    try {
      const s = await h.start();
      await h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie });
      throw new Error("expected denial");
    } catch (err) {
      expect((err as Error).message).not.toBe("expected denial");
    }
    expect(h.fetchMock).not.toHaveBeenCalled();
    expect(await h.connectionStore.getConnection(PARTICIPANT)).toBeNull();
  });

  it("an unavailable registry state (default pending_investigation) denies linking", async () => {
    const h = makeOAuthHarness({ gate: { registry: undefined } });
    await expect(h.start()).rejects.toBeDefined();
    expect(h.fetchMock).not.toHaveBeenCalled();
  });
});

describe("refresh: rotation, concurrency, expiry, revocation, scope drift", () => {
  function refreshHarness(onRefresh: (n: number, refreshToken: string) => ReturnType<typeof httpResponse>) {
    let n = 0;
    const seen: string[] = [];
    const h = makeOAuthHarness({
      fetchImpl: async (_u, init) => {
        const body = new URLSearchParams(String(init?.body ?? ""));
        if (body.get("grant_type") === "authorization_code") return tokenResponse({ refresh: "rt_gen1_value" });
        n += 1;
        seen.push(body.get("refresh_token") ?? "");
        return onRefresh(n, body.get("refresh_token") ?? "");
      },
    });
    return { h, seen };
  }

  it("rotates BOTH tokens, uses each single-use refresh token exactly once, never logs them", async () => {
    const { h, seen } = refreshHarness((n) => tokenResponse({ refresh: `rt_gen${n + 1}_value` }));
    await h.link();
    h.advanceMs(2 * 60 * 60 * 1000);
    expect((await h.service.getValidAccessToken(PARTICIPANT)).tokenGeneration).toBe(2);
    h.advanceMs(2 * 60 * 60 * 1000);
    expect((await h.service.getValidAccessToken(PARTICIPANT)).tokenGeneration).toBe(3);
    expect(seen).toEqual(["rt_gen1_value", "rt_gen2_value"]);
    expectNoSecrets(h, ["rt_gen1_value", "rt_gen2_value", "rt_gen3_value"]);
  });

  it("concurrent refresh: only one upstream call, the loser gets conflict or the rotated token", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const seen: string[] = [];
    const slow = makeOAuthHarness({
      fetchImpl: async (_u, init) => {
        const body = new URLSearchParams(String(init?.body ?? ""));
        if (body.get("grant_type") === "authorization_code") return tokenResponse({ refresh: "rt_gen1_value" });
        seen.push(body.get("refresh_token") ?? "");
        await gate;
        return tokenResponse({ refresh: "rt_gen2_value" });
      },
    });
    await slow.link();
    slow.advanceMs(2 * 60 * 60 * 1000);
    const settled = Promise.allSettled([
      slow.service.getValidAccessToken(PARTICIPANT),
      slow.service.getValidAccessToken(PARTICIPANT),
      slow.service.getValidAccessToken(PARTICIPANT),
    ]);
    await new Promise((r) => setTimeout(r, 10));
    release();
    const results = await settled;
    expect(seen).toEqual(["rt_gen1_value"]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "TOKEN_REFRESH_CONFLICT" });
    }
    expect((await slow.connectionStore.getConnection(PARTICIPANT))?.tokenGeneration).toBe(2);
  });

  it.each([
    ["invalid_grant", 400],
    ["login_required", 401],
    ["invalid_token", 400],
  ])("expired/revoked/cycled authorization (%s) marks the connection reauth_required", async (error, status) => {
    const { h } = refreshHarness(() => httpResponse(status, { error }));
    await h.link();
    h.advanceMs(2 * 60 * 60 * 1000);
    await expect(h.service.getValidAccessToken(PARTICIPANT)).rejects.toMatchObject({ code: "TOKEN_REFRESH_REAUTH_REQUIRED" });
    expect((await h.connectionStore.getConnection(PARTICIPANT))?.status).toBe("reauth_required");
    // Subsequent use makes no more upstream calls.
    const before = h.fetchMock.mock.calls.length;
    await expect(h.service.getValidAccessToken(PARTICIPANT)).rejects.toMatchObject({ code: "TOKEN_REFRESH_REAUTH_REQUIRED" });
    expect(h.fetchMock.mock.calls.length).toBe(before);
  });

  it("429 and 5xx during refresh are transient and never mark the connection", async () => {
    for (const status of [429, 500, 503]) {
      const { h } = refreshHarness(() => httpResponse(status, { error: "temporarily_unavailable" }));
      await h.link();
      h.advanceMs(2 * 60 * 60 * 1000);
      await expect(h.service.getValidAccessToken(PARTICIPANT)).rejects.toBeDefined();
      expect((await h.connectionStore.getConnection(PARTICIPANT))?.status).toBe("active");
    }
  });

  it("a refresh that returns forbidden / missing / unexpected scopes discards the tokens and forces re-link", async () => {
    for (const scopes of [
      [...DEFAULT_SCOPES, "vehicle_cmds"],
      ["openid", "offline_access", "vehicle_device_data"],
      [...DEFAULT_SCOPES, "mystery_scope"],
    ]) {
      const { h } = refreshHarness(() => tokenResponse({ scopes, refresh: "rt_gen2_value" }));
      await h.link();
      h.advanceMs(2 * 60 * 60 * 1000);
      await expect(h.service.getValidAccessToken(PARTICIPANT)).rejects.toMatchObject({ code: "SCOPE_POLICY_VIOLATION" });
      const conn = await h.connectionStore.getConnection(PARTICIPANT);
      expect(conn?.status).toBe("reauth_required");
      expect(conn?.scopes).toEqual(expect.not.arrayContaining(["vehicle_cmds"]));
      expect(h.auditTypes()).toContain("vehicle_connect.tesla.scope_policy_violation");
    }
  });

  it("a revoked participant connection is unusable and makes no network call", async () => {
    const { h } = refreshHarness(() => tokenResponse());
    await h.link();
    await h.service.revokeParticipantConnection(PARTICIPANT);
    const before = h.fetchMock.mock.calls.length;
    await expect(h.service.getValidAccessToken(PARTICIPANT)).rejects.toMatchObject({ code: "CONNECTION_NOT_FOUND" });
    await expect(h.service.refreshRotatingTokens(PARTICIPANT)).rejects.toBeDefined();
    expect(h.fetchMock.mock.calls.length).toBe(before);
  });

  it("refresh is denied (no lease, no decrypt, no network) when live HTTP is off", async () => {
    const off = makeOAuthHarness({ flags: flagsFrom({}, ["TESLA_LIVE_HTTP_ENABLED"]) });
    await expect(off.service.getValidAccessToken(PARTICIPANT)).rejects.toBeDefined();
    await expect(off.service.refreshRotatingTokens(PARTICIPANT)).rejects.toMatchObject({ code: "EXTERNAL_HTTP_DISABLED" });
    expect(off.fetchMock).not.toHaveBeenCalled();
  });
});

describe("hardened HTTP transport", () => {
  it("token exchange is pinned: redirect=error, timeout signal, https token host", async () => {
    const h = makeOAuthHarness();
    await h.link();
    const [url, init] = h.fetchMock.mock.calls[0]!;
    expect(new URL(String(url)).host).toBe("fleet-auth.prd.vn.cloud.tesla.com");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeDefined();
  });

  it("a network failure or redirect surfaces a generic error that leaks no token/URL detail", async () => {
    const h = makeOAuthHarness({
      fetchImpl: async () => {
        throw new TypeError("redirect mode is set to error: https://evil.example/?code=SECRETCODE");
      },
    });
    const s = await h.start();
    const err = await h.service.handleOAuthCallback({ query: { code: CODE, state: s.state }, browserBindingCookieValue: s.cookie }).catch((e: unknown) => e as Error);
    expect(String((err as Error).message)).not.toMatch(/evil\.example|SECRETCODE/);
    expect(await h.connectionStore.getConnection(PARTICIPANT)).toBeNull();
  });
});
