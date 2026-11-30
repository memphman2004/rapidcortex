/**
 * `GET /api/auth/tesla/callback` — thin route wrapper. Next.js route modules may only export
 * route handlers, so the testable implementation lives in `lib/server/teslaOAuthCallbackHandler`.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleTeslaOAuthCallback } from "../../../../../lib/server/teslaOAuthCallbackHandler";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handleTeslaOAuthCallback(request);
}
