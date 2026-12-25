"use client";

import React, { useState, useEffect, useRef } from "react";
import type { CaptchaChallenge } from "@/lib/captcha";

interface CaptchaModalProps {
  isOpen: boolean;
  onClose: () => void;
  onVerified: (captchaToken: string, captchaSolution: string) => void;
}

export default function CaptchaModal({
  isOpen,
  onClose,
  onVerified,
}: CaptchaModalProps) {
  const [challenge, setChallenge] = useState<CaptchaChallenge | null>(null);
  const [solution, setSolution] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const widgetContainerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | number | null>(null);

  // Fetch security challenge when opened
  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    async function fetchChallenge() {
      setIsLoading(true);
      setError(null);
      setSolution("");
      try {
        const res = await fetch("/api/moderation/captcha", { cache: "no-store" });
        if (!res.ok) throw new Error("Could not load security challenge.");
        const data = await res.json();
        if (isMounted) setChallenge(data);
      } catch (err) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : "Failed to load verification.");
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    fetchChallenge();

    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  // Mount Turnstile or Google reCAPTCHA if configured
  useEffect(() => {
    if (!challenge || !isOpen) return;

    // 1. Cloudflare Turnstile Integration
    if (challenge.type === "turnstile" && challenge.siteKey) {
      const scriptId = "cf-turnstile-script";
      let script = document.getElementById(scriptId) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = scriptId;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.body.appendChild(script);
      }

      let active = true;
      const checkAndRender = () => {
        if (!active) return;
        const win = window as unknown as {
          turnstile?: {
            render: (
              container: HTMLElement,
              options: {
                sitekey: string;
                callback: (token: string) => void;
                "error-callback"?: () => void;
              }
            ) => string;
            remove: (id: string | number) => void;
          };
        };

        if (win.turnstile && widgetContainerRef.current) {
          try {
            widgetContainerRef.current.innerHTML = "";
            widgetIdRef.current = win.turnstile.render(widgetContainerRef.current, {
              sitekey: challenge.siteKey!,
              callback: (token: string) => {
                onVerified(token, "turnstile");
                onClose();
              },
              "error-callback": () => {
                setError("Turnstile verification failed. Please try again.");
              },
            });
          } catch (e) {
            console.error("Turnstile render error:", e);
          }
        } else {
          setTimeout(checkAndRender, 150);
        }
      };

      checkAndRender();

      return () => {
        active = false;
        const win = window as unknown as { turnstile?: { remove: (id: string | number) => void } };
        if (win.turnstile && widgetIdRef.current !== null) {
          try {
            win.turnstile.remove(widgetIdRef.current);
          } catch {
            // Ignore teardown errors
          }
        }
      };
    }

    // 2. Google reCAPTCHA Integration
    if (challenge.type === "recaptcha" && challenge.siteKey) {
      const scriptId = "google-recaptcha-script";
      let script = document.getElementById(scriptId) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = scriptId;
        script.src = "https://www.google.com/recaptcha/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.body.appendChild(script);
      }

      let active = true;
      const checkAndRender = () => {
        if (!active) return;
        const win = window as unknown as {
          grecaptcha?: {
            render: (
              container: HTMLElement,
              options: {
                sitekey: string;
                callback: (token: string) => void;
                "error-callback"?: () => void;
              }
            ) => number;
          };
        };

        if (win.grecaptcha && widgetContainerRef.current) {
          try {
            widgetContainerRef.current.innerHTML = "";
            win.grecaptcha.render(widgetContainerRef.current, {
              sitekey: challenge.siteKey!,
              callback: (token: string) => {
                onVerified(token, "recaptcha");
                onClose();
              },
              "error-callback": () => {
                setError("reCAPTCHA verification failed. Please try again.");
              },
            });
          } catch (e) {
            console.error("reCAPTCHA render error:", e);
          }
        } else {
          setTimeout(checkAndRender, 150);
        }
      };

      checkAndRender();

      return () => {
        active = false;
      };
    }
  }, [challenge, isOpen, onClose, onVerified]);

  if (!isOpen) return null;

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!challenge?.token) return;

    if (!solution.trim()) {
      setError("Please enter the answer to the security question.");
      return;
    }

    setIsVerifying(true);
    setError(null);

    try {
      const res = await fetch("/api/moderation/captcha", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: challenge.token,
          solution: solution.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Incorrect answer. Please try again.");
      }

      onVerified(challenge.token, solution.trim());
      onClose();
    } catch (err) {
      console.error("CAPTCHA verification failed:", err);
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setIsVerifying(false);
    }
  }

  const isThirdPartyWidget =
    challenge?.type === "turnstile" || challenge?.type === "recaptcha";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="captcha-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/10 dark:bg-zinc-900 dark:ring-zinc-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-blue-600 dark:bg-blue-950/40 dark:text-blue-400">
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
            <div>
              <h3
                id="captcha-modal-title"
                className="text-base font-bold text-zinc-900 dark:text-zinc-100"
              >
                Security Check
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Verify you are human to continue posting
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="p-6">
          {error && (
            <div className="mb-4 rounded-xl bg-red-50 p-3 text-xs text-red-600 dark:bg-red-950/30 dark:text-red-400">
              {error}
            </div>
          )}

          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-blue-600 border-t-transparent dark:border-blue-400" />
            </div>
          ) : isThirdPartyWidget ? (
            /* Cloudflare Turnstile or Google reCAPTCHA widget container */
            <div className="flex flex-col items-center justify-center py-4">
              <div ref={widgetContainerRef} className="my-2 min-h-[65px]" />
              <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
                Complete the {challenge?.type === "turnstile" ? "Cloudflare Turnstile" : "Google reCAPTCHA"} check above to proceed.
              </p>
              <div className="mt-4 flex w-full justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            /* Built-in Cryptographically Signed HMAC Challenge */
            <form onSubmit={handleVerify} className="space-y-4">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-center dark:border-zinc-800 dark:bg-zinc-800/40">
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {challenge?.question || "Security verification in progress"}
                </p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  This check is required due to rapid commenting activity.
                </p>
              </div>

              <div>
                <label
                  htmlFor="captcha-answer"
                  className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Your Answer
                </label>
                <input
                  id="captcha-answer"
                  type="text"
                  autoFocus
                  value={solution}
                  onChange={(e) => setSolution(e.target.value)}
                  placeholder="Enter the number..."
                  className="w-full rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-sm text-zinc-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none dark:border-zinc-700 dark:text-zinc-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isVerifying}
                  className="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isVerifying || !solution.trim()}
                  className="flex cursor-pointer items-center gap-1.5 rounded-full bg-blue-600 px-5 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {isVerifying ? (
                    <span>Verifying...</span>
                  ) : (
                    <span>Verify &amp; Post</span>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
