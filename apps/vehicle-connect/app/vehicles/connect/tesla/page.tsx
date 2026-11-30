import {
  TESLA_PARTNER_DOMAIN,
  buildTeslaVirtualKeyPairingUrl,
  readVehicleConnectFlags,
} from "rapid-cortex-shared/vehicle-connect";

interface TeslaConnectPageProps {
  searchParams: Promise<{
    status?: string;
    reason?: string;
    pairKey?: string;
  }>;
}

export default async function TeslaConnectStatusPage({ searchParams }: TeslaConnectPageProps) {
  const params = await searchParams;
  const flags = readVehicleConnectFlags(process.env);
  const pairingUrl = buildTeslaVirtualKeyPairingUrl(TESLA_PARTNER_DOMAIN);

  return (
    <section>
      <h1 style={{ fontSize: "22px", fontWeight: 700, marginBottom: "12px" }}>
        Tesla Account Connection
      </h1>

      {!flags.VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED ? (
        <div
          style={{
            backgroundColor: "#1e293b",
            border: "1px solid #334155",
            borderRadius: "8px",
            padding: "16px",
            fontSize: "14px",
            color: "#cbd5e1",
          }}
        >
          Tesla Fleet API account linking is currently disabled while partner application
          registration and manufacturer review are in progress. Emergency integrations remain
          disabled until written manufacturer authorization is recorded.
        </div>
      ) : params.status === "linked" ? (
        <div
          style={{
            backgroundColor: "#064e3b",
            border: "1px solid #10b981",
            borderRadius: "8px",
            padding: "16px",
            fontSize: "14px",
          }}
        >
          <p style={{ margin: "0 0 8px 0", fontWeight: 600 }}>
            Your Tesla account has been linked to your NexCort iQ Vehicle Connect profile.
          </p>
          {params.pairKey === "recommended" && (
            <p style={{ margin: 0, color: "#d1fae5" }}>
              When Virtual Key pairing is enabled for supported telemetry features, you will pair
              via Tesla&apos;s official mobile key link ({pairingUrl}).
            </p>
          )}
        </div>
      ) : params.status === "error" ? (
        <div
          style={{
            backgroundColor: "#450a0a",
            border: "1px solid #ef4444",
            borderRadius: "8px",
            padding: "16px",
            fontSize: "14px",
          }}
        >
          Unable to complete Tesla account linking ({params.reason ?? "unknown_error"}). You can
          safely close this message or retry from your Vehicle Connect dashboard.
        </div>
      ) : (
        <p style={{ color: "#cbd5e1", fontSize: "14px" }}>
          Sign in to your NexCort iQ Vehicle Connect account to manage Tesla account linking,
          permissions, and instant revocation.
        </p>
      )}
    </section>
  );
}
