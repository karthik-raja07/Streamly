"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  getOrInitDeviceId,
  getOrInitSessionId,
  resetSessionId,
  revokeCurrentSessionOnSignOut,
} from "@/lib/session-client";

export interface OtpModalProps {
  initialReason?: string | null;
  initialChallenge?: {
    challengeId?: string;
    expiresAt?: string;
    resendAvailableAt?: string;
    maskedEmail?: string;
    attemptsRemaining?: number;
    emailDeliveryFailed?: boolean;
    error?: string;
  } | null;
  onVerified: () => void;
  onSignedOut: () => void;
}

export default function OtpVerificationModal({
  initialReason,
  initialChallenge,
  onVerified,
  onSignedOut,
}: OtpModalProps) {
  const [otp, setOtp] = useState("");
  const [trustDevice, setTrustDevice] = useState(true);
  const [maskedEmail, setMaskedEmail] = useState<string | null>(
    initialChallenge?.maskedEmail || null
  );
  const [expiresAt, setExpiresAt] = useState<string | null>(
    initialChallenge?.expiresAt || null
  );
  const [resendAvailableAt, setResendAvailableAt] = useState<string | null>(
    initialChallenge?.resendAvailableAt || null
  );
  const [attemptsRemaining, setAttemptsRemaining] = useState<number>(
    initialChallenge?.attemptsRemaining ?? 5
  );
  const [challengeStatus, setChallengeStatus] = useState<string>(
    initialChallenge?.emailDeliveryFailed ? "failed_delivery" : "pending"
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(
    initialChallenge?.error || null
  );
  const [cooldownNotice, setCooldownNotice] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(!initialChallenge);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isMounted, setIsMounted] = useState(false);

  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;
  const hasLoadedStatusRef = useRef(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Sync if initialChallenge arrives after mount
  useEffect(() => {
    if (!initialChallenge) return;
    setIsLoadingStatus(false);
    if (initialChallenge.maskedEmail) setMaskedEmail(initialChallenge.maskedEmail);
    if (initialChallenge.expiresAt) setExpiresAt(initialChallenge.expiresAt);
    if (initialChallenge.resendAvailableAt) {
      setResendAvailableAt(initialChallenge.resendAvailableAt);
    }
    if (typeof initialChallenge.attemptsRemaining === "number") {
      setAttemptsRemaining(initialChallenge.attemptsRemaining);
    }
    if (initialChallenge.emailDeliveryFailed) {
      setChallengeStatus("failed_delivery");
    }
    if (initialChallenge.error) {
      setErrorMsg(initialChallenge.error);
    }
    setNowMs(Date.now());
  }, [initialChallenge]);

  // Tick every second for live countdown timers
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadOtpStatus = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) {
      setIsLoadingStatus(false);
      return;
    }

    setIsLoadingStatus(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/security/otp/status", {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-session-id": getOrInitSessionId(),
        },
        cache: "no-store",
      });

      if (res.ok) {
        const data = await res.json();
        if (data.verified) {
          onVerifiedRef.current();
          return;
        }
        if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
        if (data.challenge) {
          setExpiresAt(data.challenge.expiresAt || null);
          setResendAvailableAt(data.challenge.resendAvailableAt || null);
          setAttemptsRemaining(data.challenge.attemptsRemaining ?? 5);
          setChallengeStatus(data.challenge.status || "pending");
          setNowMs(Date.now());
        } else {
          // No challenge yet for this pending session; trigger initial send once
          await handleResendOrRestart(false);
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        setErrorMsg(
          errData?.error || "Unable to load verification status. Please try again."
        );
      }
    } catch {
      setErrorMsg("Unable to load verification status. Please try again.");
    } finally {
      setIsLoadingStatus(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!initialChallenge && !hasLoadedStatusRef.current) {
      hasLoadedStatusRef.current = true;
      loadOtpStatus();
    }
  }, [initialChallenge, loadOtpStatus]);

  const expiryRemainingSec = expiresAt
    ? Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000))
    : 0;
  const resendCooldownSec = resendAvailableAt
    ? Math.max(0, Math.ceil((new Date(resendAvailableAt).getTime() - nowMs) / 1000))
    : 0;

  const isExpired =
    challengeStatus === "expired" || (Boolean(expiresAt) && expiryRemainingSec === 0);
  const isExhausted = challengeStatus === "exhausted" || attemptsRemaining <= 0;
  const isDeliveryFailed = challengeStatus === "failed_delivery";

  function formatMmSs(totalSec: number): string {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  }

  async function handleResendOrRestart(isRestart: boolean) {
    const user = auth.currentUser;
    if (!user || isResending) return;
    if (!isRestart && !isDeliveryFailed && resendCooldownSec > 0) {
      setCooldownNotice(true);
      return;
    }

    setIsResending(true);
    setErrorMsg(null);
    setCooldownNotice(false);
    setInfoMsg(null);

    try {
      const token = await user.getIdToken();
      const endpoint = isRestart
        ? "/api/security/otp/restart"
        : "/api/security/otp/send";

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-session-id": getOrInitSessionId(),
          "x-device-id": getOrInitDeviceId(),
        },
        body: JSON.stringify({ sessionId: getOrInitSessionId() }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        if (data.emailDeliveryFailed) {
          setChallengeStatus("failed_delivery");
        }
        if (data.resendAvailableAt) {
          setResendAvailableAt(data.resendAvailableAt);
          setNowMs(Date.now());
        } else if (typeof data.cooldownSeconds === "number" && data.cooldownSeconds > 0) {
          setResendAvailableAt(
            new Date(Date.now() + data.cooldownSeconds * 1000).toISOString()
          );
          setNowMs(Date.now());
        }

        if (
          res.status === 429 &&
          (data.resendAvailableAt ||
            (typeof data.cooldownSeconds === "number" && data.cooldownSeconds > 0))
        ) {
          setCooldownNotice(true);
          setErrorMsg(null);
        } else {
          setErrorMsg(
            data.error || "Could not send verification code. Please try again."
          );
        }
        return;
      }

      setChallengeStatus("pending");
      setExpiresAt(data.expiresAt || null);
      setResendAvailableAt(data.resendAvailableAt || null);
      setNowMs(Date.now());
      setMaskedEmail(data.maskedEmail || maskedEmail);
      setAttemptsRemaining(data.attemptsRemaining ?? 5);
      setOtp("");
      setCooldownNotice(false);
      setInfoMsg("A new 6-digit verification code has been sent to your Gmail.");
    } catch {
      setErrorMsg("Network error while sending verification code.");
    } finally {
      setIsResending(false);
    }
  }

  async function handleVerifySubmit(e: React.FormEvent) {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user || isVerifying) return;

    if (!/^\d{6}$/.test(otp.trim())) {
      setErrorMsg("Please enter the 6-digit verification code.");
      return;
    }

    setIsVerifying(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/security/otp/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-session-id": getOrInitSessionId(),
          "x-device-id": getOrInitDeviceId(),
        },
        body: JSON.stringify({
          otp: otp.trim(),
          trustDevice,
          sessionId: getOrInitSessionId(),
          deviceId: getOrInitDeviceId(),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        if (typeof data.attemptsRemaining === "number") {
          setAttemptsRemaining(data.attemptsRemaining);
        }
        if (data.code === "EXPIRED") setChallengeStatus("expired");
        if (data.code === "EXHAUSTED") setChallengeStatus("exhausted");
        setErrorMsg(data.error || "Verification failed. Please check the code.");
        return;
      }

      onVerified();
    } catch {
      setErrorMsg("Network error verifying code. Please try again.");
    } finally {
      setIsVerifying(false);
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
      aria-labelledby="otp-modal-title"
    >
      <div className="w-full max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-[#121214] text-zinc-900 dark:text-zinc-100">
        {/* Header Icon & Title */}
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-500/20 bg-blue-500/10 text-blue-600 dark:text-blue-400">
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </div>
          <div>
            <h2 id="otp-modal-title" className="text-base font-bold">
              Verify Your Sign-In
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {initialReason || "Unrecognized device, browser, or location detected."}
              {maskedEmail ? (
                <>
                  {" "}
                  Enter the 6-digit code sent to{" "}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    {maskedEmail}
                  </strong>
                  .
                </>
              ) : (
                " Enter the 6-digit verification code sent to your registered Gmail."
              )}
            </p>
          </div>
        </div>

        {/* Alerts */}
        {cooldownNotice && resendCooldownSec > 0 && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
            Please wait {resendCooldownSec}s before requesting another verification code.
          </div>
        )}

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

        {isLoadingStatus ? (
          <div className="py-10 text-center">
            <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
            <p className="mt-2 text-xs text-zinc-500">Preparing verification...</p>
          </div>
        ) : (
          <form onSubmit={handleVerifySubmit} className="mt-5 space-y-4">
            {/* OTP Input */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label
                  htmlFor="streamly-otp-input"
                  className="font-medium text-zinc-700 dark:text-zinc-300"
                >
                  6-Digit Verification Code
                </label>
                {!isExpired && !isExhausted && !isDeliveryFailed && expiresAt && (
                  <span className="font-mono text-zinc-500 dark:text-zinc-400">
                    Expires in {formatMmSs(expiryRemainingSec)}
                  </span>
                )}
              </div>
              <input
                id="streamly-otp-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                autoFocus
                value={otp}
                disabled={isExpired || isExhausted || isDeliveryFailed || isVerifying}
                onChange={(e) =>
                  setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="000000"
                className="w-full rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-center font-mono text-xl font-bold tracking-[0.4em] text-zinc-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              />
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>
                  {isExhausted
                    ? "0 attempts remaining"
                    : `${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} remaining`}
                </span>
                {isExpired && (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    Code expired
                  </span>
                )}
              </div>
            </div>

            {/* Trust Device Checkbox */}
            <label className="flex items-start gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 cursor-pointer dark:border-zinc-800 dark:bg-zinc-900/50">
              <input
                type="checkbox"
                checked={trustDevice}
                onChange={(e) => setTrustDevice(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-500 dark:border-zinc-700"
              />
              <span className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                <strong className="block text-zinc-900 dark:text-zinc-100">
                  Trust this device
                </strong>
                Skip OTP verification on this browser for 30 days unless your browser, device, IP, or location changes.
              </span>
            </label>

            {/* Primary Verify or Single Context-Aware Retry / Resend Action */}
            {isDeliveryFailed ? (
              <button
                type="button"
                onClick={() => handleResendOrRestart(false)}
                disabled={isResending}
                className="w-full cursor-pointer rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
              >
                {isResending ? "Sending Verification Email..." : "Retry Sending Verification Email"}
              </button>
            ) : isExpired || isExhausted ? (
              <button
                type="button"
                onClick={() => handleResendOrRestart(true)}
                disabled={isResending || resendCooldownSec > 0}
                className="w-full cursor-pointer rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
              >
                {isResending
                  ? "Sending Code..."
                  : resendCooldownSec > 0
                    ? `Resend Code (${resendCooldownSec}s)`
                    : "Resend Code"}
              </button>
            ) : (
              <button
                type="submit"
                disabled={isVerifying || otp.length !== 6}
                className="w-full cursor-pointer rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
              >
                {isVerifying ? "Verifying..." : "Verify & Continue"}
              </button>
            )}

            {/* Footer Controls: Single Resend (only when active) & Sign Out */}
            <div className="flex items-center justify-between pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
              {!isDeliveryFailed && !isExpired && !isExhausted ? (
                <button
                  type="button"
                  onClick={() => handleResendOrRestart(false)}
                  disabled={isResending || resendCooldownSec > 0}
                  className="cursor-pointer text-xs font-medium text-blue-600 hover:underline disabled:cursor-not-allowed disabled:text-zinc-400 dark:text-blue-400 dark:disabled:text-zinc-500"
                >
                  {isResending
                    ? "Sending..."
                    : resendCooldownSec > 0
                      ? `Resend Code (${resendCooldownSec}s)`
                      : "Resend Code"}
                </button>
              ) : (
                <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  {isDeliveryFailed
                    ? "Email delivery failed"
                    : "Previous code is no longer valid"}
                </span>
              )}

              <button
                type="button"
                onClick={handleCancelAndSignOut}
                className="cursor-pointer text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                Sign out &amp; cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
