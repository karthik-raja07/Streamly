import { NextResponse } from "next/server";
import {
  generateCaptchaChallenge,
  verifyCaptchaResponse,
} from "@/lib/captcha";

export const runtime = "nodejs";

export async function GET() {
  try {
    const challenge = generateCaptchaChallenge();
    return NextResponse.json(challenge);
  } catch (error) {
    console.error("Generate CAPTCHA challenge error:", error);
    return NextResponse.json(
      { error: "Could not generate security verification." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const token = body?.token;
    const solution = body?.solution;

    const result = await verifyCaptchaResponse(token, solution);
    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.error || "Verification failed." },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Verify CAPTCHA error:", error);
    return NextResponse.json(
      { success: false, error: "Security verification failed." },
      { status: 500 }
    );
  }
}

