/**
 * STREAMLY SERVER-SIDE CAPTCHA VERIFICATION ABSTRACTION
 *
 * Supports Cloudflare Turnstile, Google reCAPTCHA, and a built-in cryptographically
 * signed HMAC challenge provider when no third-party keys are configured.
 */

import crypto from "crypto";

const SECRET_KEY =
  process.env.SESSION_SECRET ||
  process.env.MONGODB_URI ||
  "streamly-default-captcha-secret-salt-2026";

export interface CaptchaChallenge {
  challengeId: string;
  type: "turnstile" | "recaptcha" | "interactive";
  question?: string;
  token?: string;
  siteKey?: string | null;
  expiresAt: number;
}

export interface CaptchaVerificationResult {
  success: boolean;
  error?: string;
}

/**
 * Creates a server-side signed challenge for the client when CAPTCHA is triggered.
 */
export function generateCaptchaChallenge(): CaptchaChallenge {
  // If Cloudflare Turnstile is configured
  if (process.env.TURNSTILE_SECRET_KEY && process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) {
    return {
      challengeId: crypto.randomUUID(),
      type: "turnstile",
      siteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
  }

  // If Google reCAPTCHA is configured
  if (process.env.RECAPTCHA_SECRET_KEY && process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY) {
    return {
      challengeId: crypto.randomUUID(),
      type: "recaptcha",
      siteKey: process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY,
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
  }

  // Fallback: Built-in HMAC cryptographic challenge
  const num1 = Math.floor(Math.random() * 20) + 5;
  const num2 = Math.floor(Math.random() * 20) + 3;
  const answer = (num1 + num2).toString();
  const challengeId = crypto.randomUUID();
  const expiresAt = Date.now() + 3 * 60 * 1000; // 3 minutes validity

  // Sign challenge payload: challengeId:answer:expiresAt
  const signature = crypto
    .createHmac("sha256", SECRET_KEY)
    .update(`${challengeId}:${answer}:${expiresAt}`)
    .digest("hex");

  const token = `${challengeId}.${expiresAt}.${signature}`;

  return {
    challengeId,
    type: "interactive",
    question: `Security verification: What is ${num1} + ${num2}?`,
    token,
    expiresAt,
  };
}

/**
 * Verifies a CAPTCHA response server-side.
 */
export async function verifyCaptchaResponse(
  captchaToken?: string | null,
  solution?: string | null
): Promise<CaptchaVerificationResult> {
  if (!captchaToken || !captchaToken.trim()) {
    return { success: false, error: "CAPTCHA token is missing." };
  }

  // 1. Cloudflare Turnstile Verification
  if (process.env.TURNSTILE_SECRET_KEY) {
    try {
      const res = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            secret: process.env.TURNSTILE_SECRET_KEY,
            response: captchaToken,
          }),
        }
      );
      const data = await res.json();
      if (data.success) {
        return { success: true };
      }
      return {
        success: false,
        error: "Turnstile verification failed. Please try again.",
      };
    } catch (err) {
      console.error("Turnstile verification error:", err);
      return { success: false, error: "Unable to verify Turnstile challenge." };
    }
  }

  // 2. Google reCAPTCHA Verification
  if (process.env.RECAPTCHA_SECRET_KEY) {
    try {
      const params = new URLSearchParams({
        secret: process.env.RECAPTCHA_SECRET_KEY,
        response: captchaToken,
      });
      const res = await fetch(
        `https://www.google.com/recaptcha/api/siteverify?${params.toString()}`,
        { method: "POST" }
      );
      const data = await res.json();
      if (data.success) {
        return { success: true };
      }
      return {
        success: false,
        error: "reCAPTCHA verification failed. Please try again.",
      };
    } catch (err) {
      console.error("reCAPTCHA verification error:", err);
      return { success: false, error: "Unable to verify reCAPTCHA challenge." };
    }
  }

  // 3. Fallback Built-in Cryptographic Verification
  try {
    const parts = captchaToken.split(".");
    if (parts.length !== 3) {
      return { success: false, error: "Invalid challenge format." };
    }

    const [challengeId, expiresAtStr, signature] = parts;
    const expiresAt = parseInt(expiresAtStr, 10);

    if (Date.now() > expiresAt) {
      return {
        success: false,
        error: "Security challenge expired. Please request a new one.",
      };
    }

    if (!solution || !solution.trim()) {
      return { success: false, error: "Please enter the challenge answer." };
    }

    const cleanSolution = solution.trim();
    const expectedSig = crypto
      .createHmac("sha256", SECRET_KEY)
      .update(`${challengeId}:${cleanSolution}:${expiresAt}`)
      .digest("hex");

    if (
      crypto.timingSafeEqual(
        Buffer.from(signature, "hex"),
        Buffer.from(expectedSig, "hex")
      )
    ) {
      return { success: true };
    }

    return {
      success: false,
      error: "Incorrect answer to security verification question. Try again.",
    };
  } catch (err) {
    console.error("Built-in challenge verification error:", err);
    return { success: false, error: "Challenge verification failed." };
  }
}

