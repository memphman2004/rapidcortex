import { parseCampusSmsForCode } from "../campus/campus-sms-parser.js";
import { handleCampusInboundSms } from "../campus/campus-sms-intake-service.js";
import { parseVenueSmsForCode } from "../venue/venue-sms-parser.js";
import { smsRoutingService } from "./smsRoutingService.js";
import { logUnroutedInboundSms } from "./smsInboundUnrouted.js";
import { handleVenueInboundSms } from "../venue/venue-sms-intake-service.js";
import { campusCodeFromAgencyId, venueCodeFromAgencyId } from "../handlers/vertical/agency-id.js";

// G23 — Emergency keyword detection.
// Callers who reply HELP, EMERGENCY, or POLICE need urgent attention.
// When detected, the message is flagged and logged at WARN level so CloudWatch alarms
// can fire and operators are notified.  Downstream campus/venue handlers receive the
// EmergencyKeyword param and can escalate as appropriate.

/** Keywords that indicate a caller may need immediate assistance. */
const EMERGENCY_KEYWORDS = new Set(["HELP", "EMERGENCY", "POLICE", "911", "SOS", "URGENT"]);

/** Returns the matched keyword if the body starts with an emergency keyword, else null. */
export function detectEmergencyKeyword(rawBody: string): string | null {
  const word = rawBody.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
  return EMERGENCY_KEYWORDS.has(word) ? word : null;
}

export async function routeInboundSms(params: {
  toPhone: string;
  callerPhone: string;
  rawBody: string;
  inboundParams: Record<string, string>;
}): Promise<"handled" | "unrouted"> {
  // G23 — keyword detection before routing
  const emergencyKeyword = detectEmergencyKeyword(params.rawBody);
  if (emergencyKeyword) {
    console.warn(
      JSON.stringify({
        type: "inbound.sms.emergency_keyword",
        keyword: emergencyKeyword,
        toPhone: params.toPhone,
        // Partial caller phone — do not log full number in CloudWatch
        callerPhonePrefix: params.callerPhone.slice(0, 6) + "***",
        rawBodyLength: params.rawBody.length,
      }),
    );
    // Surface keyword to downstream handlers (campus/venue escalation, Two-Way Text display)
    params.inboundParams = { ...params.inboundParams, EmergencyKeyword: emergencyKeyword };
  }

  const route = await smsRoutingService.resolveAgencyFromPhone(params.toPhone);
  if (!route) {
    await logUnroutedInboundSms({
      toPhone: params.toPhone,
      fromPhone: params.callerPhone,
      rawBody: params.rawBody,
    });
    return "unrouted";
  }

  if (route.vertical === "campus") {
    const campusCode = campusCodeFromAgencyId(route.agencyId);
    const parsed = parseCampusSmsForCode(campusCode, params.rawBody, params.rawBody);
    await handleCampusInboundSms({
      parsed,
      agencyId: route.agencyId,
      callerPhone: params.callerPhone,
      toPhone: params.toPhone,
      inboundParams: params.inboundParams,
    });
    return "handled";
  }

  if (route.vertical === "venue") {
    const venueCode = venueCodeFromAgencyId(route.agencyId);
    const parsed = parseVenueSmsForCode(venueCode, params.rawBody, params.rawBody);
    await handleVenueInboundSms({
      agencyId: route.agencyId,
      parsed,
      callerPhone: params.callerPhone,
      toPhone: params.toPhone,
      inboundParams: params.inboundParams,
    });
    return "handled";
  }

  await logUnroutedInboundSms({
    toPhone: params.toPhone,
    fromPhone: params.callerPhone,
    rawBody: params.rawBody,
  });
  return "unrouted";
}
