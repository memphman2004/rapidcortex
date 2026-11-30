import { NextResponse } from "next/server";
import { readVehicleConnectEnvFlags } from "rapid-cortex-shared/vehicle-connect";

export async function GET(): Promise<NextResponse> {
  const flags = readVehicleConnectEnvFlags(process.env);
  return NextResponse.json(
    {
      service: "rapid-cortex-vehicle-connect",
      status: "ok",
      vehicleConnectEnabled: flags.vehicleConnectEnabled,
      teslaEnabled: flags.teslaEnabled,
      teslaEmergencyApproved: flags.teslaEmergencyUseApproved,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
