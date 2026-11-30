import { NextResponse } from "next/server";
import { readVehicleConnectFlags } from "rapid-cortex-shared/vehicle-connect";

export async function GET(): Promise<NextResponse> {
  const flags = readVehicleConnectFlags(process.env);
  return NextResponse.json(
    {
      service: "rapid-cortex-vehicle-connect",
      status: "ok",
      vehicleConnectEnabled: flags.VEHICLE_CONNECT_ENABLED,
      teslaEnabled: flags.VEHICLE_CONNECT_TESLA_ENABLED,
      teslaEmergencyApproved: flags.TESLA_EMERGENCY_USE_APPROVED,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
