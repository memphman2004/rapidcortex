/**
 * `POST /api/auth/tesla/start` — thin route wrapper. Next.js route modules may only export
 * route handlers, so the testable implementation lives in `lib/server/teslaOAuthStartHandler`.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleTeslaOAuthStart } from "../../../../../lib/server/teslaOAuthStartHandler";

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleTeslaOAuthStart(request);
}
