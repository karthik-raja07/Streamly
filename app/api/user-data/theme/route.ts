import { NextResponse } from "next/server";
import clientPromise from "@/lib/mongodb";
import { verifyUser } from "@/lib/verify-user";
import { calculateAutomaticTheme, getISTTime, isValidTheme } from "@/lib/theme";
import type { UserPreferenceDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * Helper to resolve the reference date for IST calculations.
 * In development or testing, supports ?mockTime=... query param or x-mock-ist-time header.
 */
function resolveReferenceDate(request: Request): Date {
  const url = new URL(request.url);
  const mockParam = url.searchParams.get("mockTime");
  const mockHeader = request.headers.get("x-mock-ist-time");
  const rawMock = mockParam || mockHeader;

  if (rawMock) {
    const parsed = new Date(rawMock);
    if (!isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return new Date();
}

/**
 * GET /api/user-data/theme
 *
 * Retrieves the effective theme for the user.
 * - If authenticated and user has a manual preference: returns the manual preference.
 * - If authenticated and user has NO manual preference: calculates auto theme in IST,
 *   persists it with isManualTheme: false, and returns it.
 * - If unauthenticated: returns auto theme in IST with isAuthenticated: false.
 */
export async function GET(request: Request) {
  try {
    const referenceDate = resolveReferenceDate(request);
    const istInfo = getISTTime(referenceDate);
    const autoTheme = calculateAutomaticTheme(referenceDate);

    const userId = await verifyUser(request);

    if (!userId) {
      return NextResponse.json({
        theme: autoTheme,
        isManualTheme: false,
        isAuthenticated: false,
        istTime: istInfo.formattedTime,
        istHour: istInfo.hour,
      });
    }

    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");

    const userPref = await db
      .collection<UserPreferenceDocument>("userPreferences")
      .findOne({ userId });

    // 1. If user previously chose a manual theme, ALWAYS honor it.
    if (userPref && userPref.isManualTheme === true && isValidTheme(userPref.theme)) {
      return NextResponse.json({
        theme: userPref.theme,
        isManualTheme: true,
        isAuthenticated: true,
        istTime: istInfo.formattedTime,
        istHour: istInfo.hour,
      });
    }

    // 2. If user has no manual preference, apply the login-time automatic IST theme
    // and persist it without marking as manual.
    const now = new Date();
    await db.collection<UserPreferenceDocument>("userPreferences").updateOne(
      { userId },
      {
        $set: {
          theme: autoTheme,
          isManualTheme: false,
          lastLoginThemeAssignedAt: now,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true }
    );

    return NextResponse.json({
      theme: autoTheme,
      isManualTheme: false,
      isAuthenticated: true,
      istTime: istInfo.formattedTime,
      istHour: istInfo.hour,
    });
  } catch (error) {
    console.error("[Theme API] GET error:", error);
    // Graceful fallback to dark theme on error
    return NextResponse.json(
      { theme: "dark", isManualTheme: false, error: "Database error" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/user-data/theme
 *
 * Saves a user's manual theme selection.
 * Requires Firebase authentication.
 * Body: { theme: 'light' | 'dark' }
 */
export async function POST(request: Request) {
  try {
    const userId = await verifyUser(request);

    if (!userId) {
      return NextResponse.json(
        { error: "Please sign in first." },
        { status: 401 }
      );
    }

    const body: unknown = await request.json();
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const { theme } = body as { theme?: unknown };

    if (!isValidTheme(theme)) {
      return NextResponse.json(
        { error: "Invalid theme value. Accepted values are 'light' and 'dark'." },
        { status: 400 }
      );
    }

    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");

    const now = new Date();
    await db.collection<UserPreferenceDocument>("userPreferences").updateOne(
      { userId },
      {
        $set: {
          theme,
          isManualTheme: true,
          themeUpdatedAt: now,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true }
    );

    return NextResponse.json({
      success: true,
      theme,
      isManualTheme: true,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON request." },
        { status: 400 }
      );
    }

    console.error("[Theme API] POST error:", error);
    return NextResponse.json(
      { error: "Could not save theme preference." },
      { status: 500 }
    );
  }
}
