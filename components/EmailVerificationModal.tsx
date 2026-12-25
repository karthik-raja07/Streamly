"use client";

import React, { useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { sendEmailVerification, signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  getOrInitSessionId,
  resetSessionId,
  revokeCurrentSessionOnSignOut,
} from "@/lib/session-client";

interface EmailVerificationModalProps {
  onVerified: () => void;
  onSignedOut: () => void;
}

export default function EmailVerificationModal({
  onVerified,
  onSignedOut,
}: EmailVerificationModalProps) {
  const [isMounted, setIsMounted] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(0);
  const [deliveryFailed, setDeliveryFailed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSending, setIsSending] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setInterval(() => {
      setCooldownSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [cooldownSec]);

  const loadStatus = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;

    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/auth/verification/status", {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-session-id": getOrInitSessionId(),
        },
        cache: "no-store",
      });

      if (res.ok) {
        const data = await res.json();
        if (data.emailVerified) {
          await user.reload().catch(() => {});
          await user.getIdToken(true).catch(() => {});
          onVerified();
          return;
        }
        if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
        if (typeof data.cooldownSeconds === "number") {
          setCooldownSec(data.cooldownSeconds);
        }
      }
    } catch {
      // ignore transient error
    }
  }, [onVerified]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  async function handleCheckVerified() {
    const user = auth.currentUser;
    if (!user || isChecking) return;

    setIsChecking(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      await user.reload();
      const refreshedToken = await user.getIdToken(true);
      const res = await fetch("/api/auth/verification/status", {
        headers: {
          Authorization: `Bearer ${refreshedToken}`,
          "x-session-id": getOrInitSessionId(),
        },
        cache: "no-store",
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.emailVerified) {
        onVerified();
        return;
      }

      setErrorMsg(
        "Your email is not verified yet. Please click the verification link in your inbox and try again."
      );
    } catch {
      setErrorMsg("Could not verify status. Please check your connection and try again.");
    } finally {
      setIsChecking(false);
    }
  }

  async function handleSendOrResend() {
    const user = auth.currentUser;
    if (!user || isSending || cooldownSec > 0) return;

    setIsSending(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      await user.reload();
      if (user.emailVerified) {
        await user.getIdToken(true).catch(() => {});
        onVerified();
        return;
      }

      await sendEmailVerification(user);
      setDeliveryFailed(false);
      setCooldownSec(60);
      setInfoMsg("Verification link sent! Check your inbox or spam folder.");
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code: unknown }).code)
          : "";
      setDeliveryFailed(true);
      if (code === "auth/too-many-requests") {
        setCooldownSec(60);
        setErrorMsg("Too many verification requests. Please wait a moment before trying again.");
      } else {
        setErrorMsg("Failed to send verification email. Please check your connection and retry.");
      }
    } finally {
      setIsSending(false);
    }
  }

  async function handleCancelAndSignOut() {
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => undefined);
      if (token) {
        await revokeCurrentSessionOnSignOut(token);
      }
      resetSessionId();
      await signOut(auth);
    } finally {
      onSignedOut();
    }
  }

  if (!isMounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="email-verify-title"
    >
      <div className="w-full max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-[#121214] text-zinc-900 dark:text-zinc-100">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-500/20 bg-blue-500/10 text-blue-600 dark:text-blue-400">
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
            </svg>
          </div>
          <div>
            <h2 id="email-verify-title" className="text-base font-bold">
              Verify Your Email Address
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              We sent a verification link to{" "}
              <strong className="text-zinc-800 dark:text-zinc-200">
                {maskedEmail || "your registered email"}
              </strong>
              . Open the link in your inbox to verify your email ownership before continuing.
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {infoMsg && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            {infoMsg}
          </div>
        )}

        <div className="mt-5 space-y-3">
          <button
            type="button"
            onClick={handleCheckVerified}
            disabled={isChecking}
            className="w-full cursor-pointer rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
          >
            {isChecking ? "Checking Verification..." : "I've Verified My Email"}
          </button>

          <div className="flex items-center justify-between pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
            <button
              type="button"
              onClick={handleSendOrResend}
              disabled={isSending || cooldownSec > 0}
              className="cursor-pointer text-xs font-medium text-blue-600 hover:underline disabled:cursor-not-allowed disabled:text-zinc-400 dark:text-blue-400 dark:disabled:text-zinc-500"
            >
              {isSending
                ? "Sending..."
                : deliveryFailed
                  ? "Retry Sending Verification Email"
                  : cooldownSec > 0
                    ? `Resend Verification Email (${cooldownSec}s)`
                    : "Resend Verification Email"}
            </button>

            <button
              type="button"
              onClick={handleCancelAndSignOut}
              className="cursor-pointer text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              Sign out &amp; cancel
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
