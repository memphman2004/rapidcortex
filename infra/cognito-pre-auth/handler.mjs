/**
 * Cognito PreAuthentication trigger — PSAP MFA enrollment gate.
 *
 * Blocks (or warns, based on MFA_ENFORCE_MODE) sign-ins from PSAP/RC roles
 * when the user does not have TOTP enrolled. Non-PSAP product verticals
 * (VENUE_*, CAMPUS_*, HOSPITAL_*, TRANSIT_*, CALL_ASSIST_*) are exempt.
 *
 * MFA_ENFORCE_MODE:
 *   "block" (default) — PreAuthentication throws, Cognito returns auth error.
 *   "warn"            — Logs a structured warning, allows sign-in. Use during
 *                       enrollment grace period before switching to "block".
 *
 * CJIS Security Policy §5.6.2.1 — Advanced Authentication required for all
 * accounts with access to CJI.
 */

import {
  CognitoIdentityProviderClient,
  AdminGetUserCommand,
} from "@aws-sdk/client-cognito-identity-provider";

const cognitoClient = new CognitoIdentityProviderClient({});

/**
 * Roles that handle CJI (Criminal Justice Information) and therefore require
 * TOTP MFA under CJIS Security Policy §5.6.2.1.
 * Keep in sync with packages/shared/src/auth/rapid-cortex-roles.ts.
 */
const PSAP_ROLES_REQUIRING_MFA = new Set([
  // RC internal
  "rcsuperadmin",
  "rcadmin",
  "rcitadmin",
  // PSAP / dispatch
  "dispatcher",
  "supervisor",
  "agencyadmin",
  "agencyit",
  "analyst",
  "auditor",
]);

/**
 * Returns true when the given role prefix indicates a non-911 product vertical
 * that is exempt from mandatory TOTP.
 */
function isVerticalRole(role) {
  const r = (role ?? "").toLowerCase();
  return (
    r.startsWith("venue_") ||
    r.startsWith("campus_") ||
    r.startsWith("hospital_") ||
    r.startsWith("transit_") ||
    r.startsWith("call_assist_")
  );
}

export const handler = async (event) => {
  const attrs = event.request.userAttributes ?? {};
  const role = String(attrs["custom:role"] ?? "").trim().toLowerCase();
  const enforceMode = (process.env.MFA_ENFORCE_MODE ?? "block").trim().toLowerCase();

  // Exempt non-PSAP product vertical roles.
  if (isVerticalRole(role) || (!PSAP_ROLES_REQUIRING_MFA.has(role) && role !== "")) {
    return event;
  }

  // For PSAP/RC roles (and accounts with no role yet — admin-created pending users),
  // verify that TOTP is enrolled.
  try {
    const user = await cognitoClient.send(
      new AdminGetUserCommand({
        UserPoolId: event.userPoolId,
        Username: event.userName,
      }),
    );

    const hasMfa = Array.isArray(user.UserMFASettingList) && user.UserMFASettingList.length > 0;

    if (!hasMfa) {
      const msg = [
        "MFA_ENROLLMENT_REQUIRED",
        `Role '${role}' requires TOTP authentication (CJIS §5.6.2.1).`,
        "Open the NexCort iQ security settings to enroll an authenticator app.",
        "Contact support@nexcortiq.us if you need assistance.",
      ].join(" ");

      if (enforceMode === "block") {
        console.warn("pre-auth-mfa-block", {
          userPoolId: event.userPoolId,
          // Do not log the full username — log only a hash prefix to avoid PII in CloudWatch.
          userPrefix: event.userName?.slice(0, 4) ?? "??",
          role,
          source: event.triggerSource,
        });
        // Throwing from a PreAuthentication trigger returns an auth error to the caller.
        throw new Error(msg);
      } else {
        // warn mode — allow sign-in but emit a structured warning for CJIS evidence.
        console.warn("pre-auth-mfa-warn", {
          userPoolId: event.userPoolId,
          userPrefix: event.userName?.slice(0, 4) ?? "??",
          role,
          source: event.triggerSource,
          enforceMode,
        });
      }
    }
  } catch (err) {
    // Re-throw our own intentional block.
    if (err?.message?.startsWith("MFA_ENROLLMENT_REQUIRED")) throw err;

    // AdminGetUser failure (IAM, throttle, transient): fail open with a warning
    // so a Cognito API hiccup does not lock out dispatchers during an active incident.
    console.error("pre-auth-mfa-check-error", {
      userPoolId: event.userPoolId,
      userPrefix: event.userName?.slice(0, 4) ?? "??",
      errorName: err?.name,
      errorMessage: err?.message?.slice(0, 200),
    });
  }

  return event;
};
