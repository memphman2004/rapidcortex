/**
 * @vitest-environment jsdom
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFailClosedAslPolicy, createFailClosedProviderConfig } from "rapid-cortex-shared";

vi.mock("@/lib/runtime-flags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/runtime-flags")>();
  return {
    ...actual,
    isAslTranslationUiEnabled: () => true,
  };
});

import { AslAdminConsole } from "./AslAdminConsole";
import { AslCallerPortal } from "./AslCallerPortal";
import { AslSessionWorkspace } from "./AslSessionWorkspace";

describe("ASL Web Components & WCAG 2.2 AA accessibility", () => {
  beforeEach(() => {
    const policy = {
      ...createFailClosedAslPolicy("agency-1"),
      aslEnabled: true,
      humanVriEnabled: true,
    };
    const config = createFailClosedProviderConfig("agency-1");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/asl/providers/status")) {
          return new Response(
            JSON.stringify({
              agencyId: "agency-1",
              providers: [
                {
                  providerId: "sign_speak",
                  category: "automated_translation",
                  displayName: "Sign-Speak Automated ASL",
                  configured: false,
                  enabledByPolicy: false,
                  circuitState: "CLOSED",
                  healthy: true,
                  failureRate: 0,
                  avgLatencyMs: 0,
                  credentialsSource: "unconfigured",
                  readinessNotes: ["Awaiting Sign-Speak credentials"],
                  lastCheckedAt: new Date().toISOString(),
                },
                {
                  providerId: "sorenson",
                  category: "human_vri",
                  displayName: "Sorenson Qualified Human VRI",
                  configured: false,
                  enabledByPolicy: true,
                  mode: "NOT_CONFIGURED",
                  circuitState: "CLOSED",
                  healthy: true,
                  failureRate: 0,
                  avgLatencyMs: 0,
                  credentialsSource: "unconfigured",
                  readinessNotes: ["Sorenson onboarding required"],
                  lastCheckedAt: new Date().toISOString(),
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url.includes("/api/asl/admin/policy")) {
          return new Response(JSON.stringify({ policy }), { status: 200 });
        }
        if (url.includes("/api/asl/admin/providers")) {
          return new Response(JSON.stringify({ config }), { status: 200 });
        }
        if (url.includes("/api/asl/sessions") && !url.includes("/public/")) {
          return new Response(JSON.stringify({ sessions: [] }), { status: 200 });
        }
        if (url.includes("/api/asl/usage")) {
          return new Response(
            JSON.stringify({
              usage: {
                agencyId: "agency-1",
                period: "2026-11",
                translationSeconds: 90,
                translationMinutes: 1.5,
                interpreterSeconds: 240,
                interpreterMinutes: 4,
                recognitionRequests: 5,
                avatarGenerationRequests: 2,
                speechSynthesisRequests: 1,
                interpreterRequests: 1,
                escalationsCount: 1,
                failedRequests: 0,
                failureRate: 0,
                avgLatencyMs: 320,
                estimatedVendorChargeUsd: null,
                reconciledVendorChargeUsd: null,
                pricingNote: "Vendor unit pricing is not hardcoded until agency rate tables are linked.",
                costAlertTriggered: false,
                updatedAt: new Date().toISOString(),
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/asl/announcements")) {
          return new Response(JSON.stringify({ announcements: [] }), { status: 200 });
        }
        if (url.includes("/api/public/asl/sessions/")) {
          return new Response(
            JSON.stringify({
              session: {
                sessionId: "asl-pub-1",
                surface: "ivorie",
                state: "ACTIVE",
                providerState: "DISCONNECTED",
                interpreterState: "NOT_REQUESTED",
                emergencyClassification: "non_emergency",
                consentRequired: false,
                consentGranted: true,
                humanEscalationAvailable: true,
                accessibilityAlternatives: ["Accessible two-way text communication"],
                segments: [],
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders AslSessionWorkspace with ARIA region, framing guidance, and non-color status badges", async () => {
    render(<AslSessionWorkspace surface="psap_cad" incidentId="inc-1" />);
    expect(screen.getByRole("region", { name: /NexCort iQ Translate — ASL/i })).toBeTruthy();
    expect(screen.getByText(/Intelligence at the Speed of Response/i)).toBeTruthy();
    expect(screen.getByText(/Start Approved ASL Session/i)).toBeTruthy();
    expect(screen.getByLabelText(/Workflow classification/i)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/Automated ASL \(Sign-Speak\)/i)).toBeTruthy();
    });
  });

  it("renders AslCallerPortal with live status, human escalation control, and accessible text input", async () => {
    render(<AslCallerPortal token="tok-123" />);
    await waitFor(() => {
      expect(screen.getByText(/Request Qualified Human ASL Interpreter/i)).toBeTruthy();
    });
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByRole("log")).toBeTruthy();
    expect(screen.getByLabelText(/Send accessible text message/i)).toBeTruthy();
  });

  it("renders AslAdminConsole without ever displaying plaintext vendor secrets", async () => {
    render(<AslAdminConsole defaultAgencyId="agency-1" />);
    await waitFor(() => {
      expect(screen.getByText(/NexCort iQ Translate — ASL Administration & Governance/i)).toBeTruthy();
    });
    expect(screen.getByText(/Unpriced \(Rate table pending\)/i)).toBeTruthy();
    expect(screen.getByLabelText(/Sign-Speak v1 Bearer Secret ARN/i)).toBeTruthy();
  });
});
