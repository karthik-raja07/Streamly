import { NextResponse } from "next/server";
import { ensureDatabaseIndexes } from "@/lib/database";
import { processSubscriptionExpiries } from "@/lib/subscription";

export const runtime = "nodejs";

function isAuthorized(request: Request): boolean {
  const configuredSecret = process.env.CRON_SECRET;
  if (!configuredSecret && process.env.NODE_ENV === "production") {
    return false;
  }
  const cronSecret = configuredSecret || "streamly_cron_secret_test_2026";
  const authHeader = request.headers.get("authorization");
  const headerSecret = request.headers.get("x-cron-secret");

  if (headerSecret === cronSecret) return true;

  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token === cronSecret) return true;
  }

  const url = new URL(request.url);
  if (
    process.env.NODE_ENV !== "production" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  ) {
    const querySecret = url.searchParams.get("secret");
    if (querySecret === cronSecret) return true;
  }

  return false;
}

/**
 * GET/POST /api/subscription/process-expiry
 * Automated, scheduled maintenance endpoint for subscription lifecycle:
 * - Automatically downgrades expired paid plans to Free (or scheduled lower tier).
 * - Restores Free plan daily download quotas and quality limits.
 * - Dispatches advance renewal reminders for plans expiring within 3 days.
 * - Idempotent and safe for repeated executions by cron/cloud schedulers.
 */
async function handleMaintenance(request: Request) {
  try {
    if (!isAuthorized(request)) {
      return NextResponse.json(
        { error: "Unauthorized: Invalid or missing cron authorization secret." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const result = await processSubscriptionExpiries();

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      summary: result,
    });
  } catch (error) {
    console.error("Automated subscription maintenance error:", error);
    return NextResponse.json(
      { error: "Failed to process subscription expirations." },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {
  return handleMaintenance(request);
}

export async function POST(request: Request) {
  return handleMaintenance(request);
}
