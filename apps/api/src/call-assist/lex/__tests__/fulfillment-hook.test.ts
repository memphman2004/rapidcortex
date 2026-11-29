import { describe, expect, it } from "vitest";
import { asLexSlot } from "../slot-extractor.js";
import { resolveFulfillmentAction } from "../fulfillment-hook.js";
import type { LexV2Event } from "../types.js";

function fulfillmentEvent(intent: string, slots: Record<string, ReturnType<typeof asLexSlot> | null>): LexV2Event {
  return {
    invocationSource: "FulfillmentCodeHook",
    sessionId: "test-call",
    inputTranscript: "yes",
    interpretations: [{ intent: { name: intent, slots, state: "ReadyForFulfillment" }, nluConfidence: 0.99 }],
    sessionState: {
      sessionAttributes: { agencyId: "kcpd", callId: "test-call" },
      intent: { name: intent, slots, state: "ReadyForFulfillment" },
    },
  };
}

describe("Fulfillment intercept", () => {
  it("WeaponVisible Yes closes as emergency instead of completing the incident", () => {
    const action = resolveFulfillmentAction(
      fulfillmentEvent("SuspiciousPerson", {
        SuspiciousLocation: asLexSlot("12th and Main"),
        WeaponVisible: asLexSlot("Yes"),
        CallbackNumber: asLexSlot("555-0100"),
      }),
    );
    expect(action).toEqual({ type: "emergency", reason: "EMERGENCY" });
  });

  it("RequestHuman transfers without writing a completed case", () => {
    const action = resolveFulfillmentAction(fulfillmentEvent("RequestHuman", {}));
    expect(action).toMatchObject({ type: "human", intentName: "RequestHuman", reason: "HUMAN_REQUEST" });
  });

  it("NoiseComplaint with no weapon completes normally", () => {
    const action = resolveFulfillmentAction(
      fulfillmentEvent("NoiseComplaint", {
        NoiseLocation: asLexSlot("4200 Main"),
        NoiseType: asLexSlot("music"),
        NoiseStillHappening: asLexSlot("Yes"),
      }),
    );
    expect(action).toEqual({ type: "complete" });
  });

  it("PublicWorks on SMS completes a report instead of transferring", () => {
    const event = fulfillmentEvent("PublicWorksIssue", {
      PublicWorksLocation: asLexSlot("Main and Oak"),
    });
    event.sessionState.sessionAttributes = { ...event.sessionState.sessionAttributes, channel: "sms" };
    expect(resolveFulfillmentAction(event)).toEqual({ type: "complete" });
  });

  it("PublicWorks on voice completes a city-service report", () => {
    expect(
      resolveFulfillmentAction(
        fulfillmentEvent("PublicWorksIssue", {
          PublicWorksLocation: asLexSlot("12th and Main"),
          PublicWorksIssueType: asLexSlot("pothole"),
        }),
      ),
    ).toEqual({ type: "complete" });
  });

  it("PublicWorks does not file a work order for a gas smell or a downed wire", () => {
    const event = fulfillmentEvent("PublicWorksIssue", {
      PublicWorksIssueType: asLexSlot("downed wire"),
    });
    event.sessionState.sessionAttributes = {
      ...event.sessionState.sessionAttributes,
      transcript: "Caller: there is a downed wire in the alley",
    };
    expect(resolveFulfillmentAction(event)).toEqual({ type: "emergency", reason: "EMERGENCY" });
  });

  it("PublicWorks during a surge stays with NexCort Connect and gets a report", () => {
    expect(resolveFulfillmentAction(fulfillmentEvent("PublicWorksIssue", {}), { surgeMode: true })).toEqual({
      type: "complete",
    });
  });
});
