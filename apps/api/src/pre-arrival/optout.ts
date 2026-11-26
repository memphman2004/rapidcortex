/**
 * G15 — Pre-Arrival iQ SMS opt-out check.
 *
 * Before dispatching an SMS, verify that the caller ANI has not opted out.
 * Uses AWS End User Messaging (Pinpoint SMSVoiceV2) opt-out lists.
 *
 * Fail-open: if the lookup fails (Pinpoint unavailable, missing env var, etc.),
 * we allow the SMS rather than block emergency caller guidance on an infra error.
 *
 * The opt-out list name is shared across Pre-Arrival iQ, Two-Way Text, and
 * SMS confirmations.  ANIs that text STOP to any of our numbers land on this list.
 */

// G15 opt-out check uses `DescribeOptedOutNumbersCommand` from the Pinpoint SMS Voice V2 SDK.
// `CheckIfPhoneNumberIsOptedOutCommand` (with OriginationIdentity) only exists in the legacy
// @aws-sdk/client-pinpoint SDK — it is NOT available in @aws-sdk/client-pinpoint-sms-voice-v2.
// V2 opt-out is per opt-out list, not per origination identity. The default AWS-managed list
// is named "Default"; agencies can create custom lists via PRE_ARRIVAL_OPT_OUT_LIST_NAME.
import { PinpointSMSVoiceV2Client, DescribeOptedOutNumbersCommand } from "@aws-sdk/client-pinpoint-sms-voice-v2";

const client = new PinpointSMSVoiceV2Client({});

/** Returns true if the phone number has opted out and SMS should NOT be sent. */
export async function isPhoneOptedOut(phoneE164: string): Promise<boolean> {
  const optOutListName = process.env.PRE_ARRIVAL_OPT_OUT_LIST_NAME?.trim() || "Default";
  try {
    const result = await client.send(
      new DescribeOptedOutNumbersCommand({
        OptOutListName: optOutListName,
        OptedOutNumbers: [phoneE164],
      }),
    );
    // If the number is on the list it appears in OptedOutNumbers; empty = not opted out.
    return (result.OptedOutNumbers?.length ?? 0) > 0;
  } catch (err) {
    // Fail-open: a lookup failure must never block emergency guidance SMS.
    console.warn(
      JSON.stringify({
        type: "pre_arrival.opt_out_check_failed",
        phoneE164: phoneE164.slice(0, 6) + "***",
        err: err instanceof Error ? err.message : String(err),
      }),
    );
    return false;
  }
}
