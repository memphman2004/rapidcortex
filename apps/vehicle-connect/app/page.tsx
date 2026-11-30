import { readVehicleConnectEnvFlags } from "rapid-cortex-shared/vehicle-connect";

export default function VehicleConnectHomePage() {
  const flags = readVehicleConnectEnvFlags(process.env);

  return (
    <section>
      <h1 style={{ fontSize: "24px", fontWeight: 700, marginBottom: "12px" }}>
        NexCort iQ — Vehicle Connect Portal
      </h1>
      <p style={{ color: "#cbd5e1", lineHeight: 1.6, marginBottom: "20px" }}>
        Vehicle Connect allows vehicle owners to pre-register consent-governed manufacturer
        connections and manage granular privacy controls. Emergency responders never receive
        continuous background tracking and cannot access connected vehicle data without verified
        incident authorization and explicit participant consent.
      </p>
      {!flags.vehicleConnectEnabled && (
        <div
          style={{
            backgroundColor: "#1e293b",
            border: "1px solid #334155",
            borderRadius: "8px",
            padding: "16px",
            color: "#e2e8f0",
            fontSize: "14px",
          }}
        >
          Vehicle Connect enrollment is currently disabled pending launch readiness and manufacturer
          partner verification.
        </div>
      )}
    </section>
  );
}
