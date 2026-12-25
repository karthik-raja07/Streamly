"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from "firebase/auth";
import { auth, signInWithGoogle } from "@/lib/firebase";
import {
  getOrInitDeviceId,
  getOrInitSessionId,
  resetSessionId,
  trackLoginEvent,
} from "@/lib/session-client";

export type AuthDialogMode = "signin" | "signup" | "forgot";

interface AuthDialogProps {
  isOpen: boolean;
  initialMode?: AuthDialogMode;
  onClose: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_REGEX = /^[A-Za-z\u00C0-\u024F' -]+$/;

export function validatePasswordStrength(password: string): string | null {
  if (!password) return "Password is required.";
  if (password.length < 8) return "Password must be at least 8 characters.";
  if (!/[A-Z]/.test(password)) return "Include at least one uppercase letter.";
  if (!/[a-z]/.test(password)) return "Include at least one lowercase letter.";
  if (!/[0-9]/.test(password)) return "Include at least one number.";
  if (!/[^A-Za-z0-9]/.test(password)) return "Include at least one special character.";
  return null;
}

function mapFirebaseAuthError(error: unknown, fallback: string): { code: string; message: string } {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code: unknown }).code)
      : "";

  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return { code, message: "Invalid email address or password. Please check your credentials." };
    case "auth/invalid-email":
      return { code, message: "Please enter a valid email address." };
    case "auth/user-disabled":
      return { code, message: "This account has been disabled. Please contact Streamly support." };
    case "auth/email-already-in-use":
      return { code, message: "An account with this email already exists. Please sign in instead." };
    case "auth/weak-password":
      return { code, message: "Password is too weak. Please choose a stronger password." };
    case "auth/too-many-requests":
      return { code, message: "Too many attempts. Please wait a few minutes and try again." };
    case "auth/network-request-failed":
      return { code, message: "Network error. Please check your internet connection and try again." };
    case "auth/popup-closed-by-user":
      return { code, message: "Google sign-in popup was closed before completing." };
    case "auth/popup-blocked":
      return { code, message: "Your browser blocked the Google sign-in popup. Allow popups and try again." };
    case "auth/unauthorized-domain":
      return { code, message: "This domain is not authorized in Firebase Authentication settings." };
    case "auth/operation-not-allowed":
      return { code, message: "This sign-in method is not enabled in Firebase Authentication." };
    default:
      return { code, message: fallback };
  }
}

export default function AuthDialog({
  isOpen,
  initialMode = "signin",
  onClose,
}: AuthDialogProps) {
  const [mode, setMode] = useState<AuthDialogMode>(initialMode);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Sign In fields
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [signInFieldErrors, setSignInFieldErrors] = useState<{
    email?: string;
    password?: string;
  }>({});

  // Sign Up fields
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signUpFieldErrors, setSignUpFieldErrors] = useState<{
    firstName?: string;
    lastName?: string;
    email?: string;
    createPassword?: string;
    confirmPassword?: string;
  }>({});

  // Forgot Password field
  const [resetEmail, setResetEmail] = useState("");
  const [resetEmailError, setResetEmailError] = useState<string | undefined>();
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setFormError(null);
      setFormSuccess(null);
    }
  }, [isOpen, initialMode]);

  if (!isOpen || !isMounted) return null;

  function switchMode(next: AuthDialogMode) {
    if (isSubmitting) return;
    setFormError(null);
    setFormSuccess(null);
    setSignInFieldErrors({});
    setSignUpFieldErrors({});
    setResetEmailError(undefined);
    if (next === "forgot" && signInEmail.trim()) {
      setResetEmail(signInEmail.trim());
    }
    setMode(next);
  }

  async function syncProfileToMongo(params: {
    token: string;
    firstName?: string;
    lastName?: string;
    authProvider: "password" | "google.com";
    isSignup?: boolean;
  }) {
    await fetch("/api/auth/sync-profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.token}`,
        "x-session-id": getOrInitSessionId(),
        "x-device-id": getOrInitDeviceId(),
      },
      body: JSON.stringify({
        firstName: params.firstName,
        lastName: params.lastName,
        authProvider: params.authProvider,
        isSignup: Boolean(params.isSignup),
      }),
    });
  }

  async function handleEmailSignIn(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedEmail = signInEmail.trim();
    const errors: { email?: string; password?: string } = {};
    if (!trimmedEmail) {
      errors.email = "Email address is required.";
    } else if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.email = "Please enter a valid email address.";
    }
    if (!signInPassword) {
      errors.password = "Password is required.";
    }

    setSignInFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setIsSubmitting(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      resetSessionId();
      const cred = await signInWithEmailAndPassword(auth, trimmedEmail, signInPassword);
      const token = await cred.user.getIdToken();

      await syncProfileToMongo({
        token,
        authProvider: "password",
      }).catch(() => {});

      await trackLoginEvent({
        token,
        status: "success",
        loginMethod: "Email & Password",
        forceRecord: true,
      });

      onClose();
    } catch (error) {
      const mapped = mapFirebaseAuthError(error, "Sign-in failed. Please try again.");
      setFormError(mapped.message);

      trackLoginEvent({
        status: "failed",
        attemptedEmail: trimmedEmail,
        failureReason: mapped.code || mapped.message,
        loginMethod: "Email & Password",
        forceRecord: true,
      }).catch(() => {});
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleEmailSignUp(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedFirst = firstName.trim();
    const trimmedLast = lastName.trim();
    const trimmedEmail = signUpEmail.trim();
    const errors: typeof signUpFieldErrors = {};

    if (!trimmedFirst) {
      errors.firstName = "First name is required.";
    } else if (!NAME_REGEX.test(trimmedFirst)) {
      errors.firstName = "First name contains invalid characters.";
    }

    if (!trimmedLast) {
      errors.lastName = "Last name is required.";
    } else if (!NAME_REGEX.test(trimmedLast)) {
      errors.lastName = "Last name contains invalid characters.";
    }

    if (!trimmedEmail) {
      errors.email = "Email address is required.";
    } else if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.email = "Please enter a valid email address.";
    }

    const pwdError = validatePasswordStrength(createPassword);
    if (pwdError) {
      errors.createPassword = pwdError;
    }

    if (!confirmPassword) {
      errors.confirmPassword = "Please confirm your password.";
    } else if (confirmPassword !== createPassword) {
      errors.confirmPassword = "Passwords do not match.";
    }

    setSignUpFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setIsSubmitting(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      const cred = await createUserWithEmailAndPassword(
        auth,
        trimmedEmail,
        createPassword
      );

      await updateProfile(cred.user, {
        displayName: `${trimmedFirst} ${trimmedLast}`,
      });

      // Send Firebase's built-in verification email over HTTPS port 443 (single send, no duplicates)
      await sendEmailVerification(cred.user).catch(() => {});

      const token = await cred.user.getIdToken(true);

      await syncProfileToMongo({
        token,
        firstName: trimmedFirst,
        lastName: trimmedLast,
        authProvider: "password",
        isSignup: true,
      });

      await trackLoginEvent({
        token,
        status: "success",
        loginMethod: "Email & Password",
        forceRecord: true,
      });

      onClose();
    } catch (error) {
      const mapped = mapFirebaseAuthError(error, "Registration failed. Please try again.");
      setFormError(mapped.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedEmail = resetEmail.trim();
    if (!trimmedEmail) {
      setResetEmailError("Email address is required.");
      return;
    }
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setResetEmailError("Please enter a valid email address.");
      return;
    }

    setResetEmailError(undefined);
    setIsSubmitting(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setFormSuccess(
        `If an account exists for ${trimmedEmail}, a password reset link has been sent. Please check your inbox or spam folder.`
      );
    } catch (error) {
      const mapped = mapFirebaseAuthError(
        error,
        "Could not send password reset email. Please try again."
      );
      if (mapped.code === "auth/user-not-found") {
        // Do not reveal whether an email is registered
        setFormSuccess(
          `If an account exists for ${trimmedEmail}, a password reset link has been sent. Please check your inbox or spam folder.`
        );
      } else {
        setFormError(mapped.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGoogleContinue() {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      const { credential, redirected } = await signInWithGoogle();
      if (redirected || !credential) {
        return;
      }
      const token = await credential.user.getIdToken();

      await syncProfileToMongo({
        token,
        authProvider: "google.com",
      }).catch(() => {});

      await trackLoginEvent({
        token,
        status: "success",
        loginMethod: "Google Authentication",
        forceRecord: true,
      });

      onClose();
    } catch (error) {
      const customEmail =
        typeof error === "object" &&
        error !== null &&
        "customData" in error &&
        typeof (error as { customData?: { email?: unknown } }).customData?.email === "string"
          ? (error as { customData: { email: string } }).customData.email
          : undefined;

      const mapped = mapFirebaseAuthError(
        error,
        "Google sign-in failed. Please try again."
      );

      trackLoginEvent({
        status: "failed",
        failureReason: mapped.code || mapped.message,
        attemptedEmail: customEmail,
        loginMethod: "Google Authentication",
        forceRecord: true,
      }).catch(() => {});

      if (mapped.code !== "auth/popup-closed-by-user") {
        setFormError(mapped.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const eyeIcon = (visible: boolean) =>
    visible ? (
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </svg>
    ) : (
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    );

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 sm:p-7 shadow-2xl dark:border-zinc-800 dark:bg-[#121214] text-zinc-900 dark:text-zinc-100">
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="Close authentication dialogue"
          className="absolute right-4 top-4 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        {/* Streamly Branding */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="flex items-center gap-2 mb-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-600 text-white shadow-xs">
              <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
            </div>
            <span className="text-lg font-black tracking-tight">STREAMLY</span>
          </div>

          <h2 id="auth-dialog-title" className="text-xl font-bold tracking-tight">
            {mode === "signin"
              ? "Welcome Back"
              : mode === "signup"
                ? "Create Your Account"
                : "Reset Your Password"}
          </h2>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {mode === "signin"
              ? "Sign in to access your Streamly account."
              : mode === "signup"
                ? "Join Streamly to watch, create, and share."
                : "Enter your registered email to receive a password reset link."}
          </p>
        </div>

        {/* Form-level Alerts */}
        {formError && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {formError}
          </div>
        )}
        {formSuccess && (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            {formSuccess}
          </div>
        )}

        {/* SIGN IN FORM */}
        {mode === "signin" && (
          <form onSubmit={handleEmailSignIn} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="signin-email"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Email Address
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="4" width="20" height="16" rx="2" />
                    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                  </svg>
                </span>
                <input
                  id="signin-email"
                  type="email"
                  autoComplete="email"
                  value={signInEmail}
                  onChange={(e) => {
                    setSignInEmail(e.target.value);
                    if (signInFieldErrors.email) setSignInFieldErrors((p) => ({ ...p, email: undefined }));
                  }}
                  placeholder="you@example.com"
                  className="w-full rounded-lg border border-zinc-300 bg-white pl-9 pr-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>
              {signInFieldErrors.email && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {signInFieldErrors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="signin-password"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </span>
                <input
                  id="signin-password"
                  type={showSignInPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={signInPassword}
                  onChange={(e) => {
                    setSignInPassword(e.target.value);
                    if (signInFieldErrors.password) setSignInFieldErrors((p) => ({ ...p, password: undefined }));
                  }}
                  placeholder="Enter your password"
                  className="w-full rounded-lg border border-zinc-300 bg-white pl-9 pr-10 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() => setShowSignInPassword((p) => !p)}
                  aria-label={showSignInPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  {eyeIcon(showSignInPassword)}
                </button>
              </div>
              {signInFieldErrors.password && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {signInFieldErrors.password}
                </p>
              )}

              <div className="mt-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => switchMode("forgot")}
                  className="cursor-pointer text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Forgot Password?
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full cursor-pointer rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
            >
              {isSubmitting ? "Signing In..." : "Sign In"}
            </button>

            <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
              Don&apos;t have an account?{" "}
              <button
                type="button"
                onClick={() => switchMode("signup")}
                className="cursor-pointer font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Sign Up
              </button>
            </p>
          </form>
        )}

        {/* SIGN UP FORM */}
        {mode === "signup" && (
          <form onSubmit={handleEmailSignUp} noValidate className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="signup-firstname"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  First Name
                </label>
                <input
                  id="signup-firstname"
                  type="text"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={(e) => {
                    setFirstName(e.target.value);
                    if (signUpFieldErrors.firstName) setSignUpFieldErrors((p) => ({ ...p, firstName: undefined }));
                  }}
                  placeholder="First name"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                {signUpFieldErrors.firstName && (
                  <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                    {signUpFieldErrors.firstName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="signup-lastname"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Last Name
                </label>
                <input
                  id="signup-lastname"
                  type="text"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(e) => {
                    setLastName(e.target.value);
                    if (signUpFieldErrors.lastName) setSignUpFieldErrors((p) => ({ ...p, lastName: undefined }));
                  }}
                  placeholder="Last name"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                {signUpFieldErrors.lastName && (
                  <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                    {signUpFieldErrors.lastName}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label
                htmlFor="signup-email"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
              >
                Email Address
              </label>
              <input
                id="signup-email"
                type="email"
                autoComplete="email"
                value={signUpEmail}
                onChange={(e) => {
                  setSignUpEmail(e.target.value);
                  if (signUpFieldErrors.email) setSignUpFieldErrors((p) => ({ ...p, email: undefined }));
                }}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
              {signUpFieldErrors.email && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {signUpFieldErrors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="signup-password"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
              >
                Create Password
              </label>
              <div className="relative">
                <input
                  id="signup-password"
                  type={showCreatePassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={createPassword}
                  onChange={(e) => {
                    setCreatePassword(e.target.value);
                    if (signUpFieldErrors.createPassword) setSignUpFieldErrors((p) => ({ ...p, createPassword: undefined }));
                  }}
                  placeholder="Min 8 chars, upper, lower, number & symbol"
                  className="w-full rounded-lg border border-zinc-300 bg-white pl-3 pr-10 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() => setShowCreatePassword((p) => !p)}
                  aria-label={showCreatePassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  {eyeIcon(showCreatePassword)}
                </button>
              </div>
              {signUpFieldErrors.createPassword && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {signUpFieldErrors.createPassword}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="signup-confirm-password"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
              >
                Confirm Password
              </label>
              <div className="relative">
                <input
                  id="signup-confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (signUpFieldErrors.confirmPassword) setSignUpFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
                  }}
                  placeholder="Re-enter your password"
                  className="w-full rounded-lg border border-zinc-300 bg-white pl-3 pr-10 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((p) => !p)}
                  aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  {eyeIcon(showConfirmPassword)}
                </button>
              </div>
              {signUpFieldErrors.confirmPassword && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {signUpFieldErrors.confirmPassword}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full cursor-pointer rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
            >
              {isSubmitting ? "Creating Account..." : "Sign Up"}
            </button>

            <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => switchMode("signin")}
                className="cursor-pointer font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Sign In
              </button>
            </p>
          </form>
        )}

        {/* FORGOT PASSWORD FORM */}
        {mode === "forgot" && (
          <form onSubmit={handleForgotPassword} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="forgot-email"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Registered Email Address
              </label>
              <input
                id="forgot-email"
                type="email"
                autoComplete="email"
                value={resetEmail}
                onChange={(e) => {
                  setResetEmail(e.target.value);
                  if (resetEmailError) setResetEmailError(undefined);
                }}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
              {resetEmailError && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {resetEmailError}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full cursor-pointer rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              {isSubmitting ? "Sending Reset Email..." : "Send Password Reset Email"}
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={() => switchMode("signin")}
                className="cursor-pointer text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                Back to Sign In
              </button>
            </div>
          </form>
        )}

        {/* OR + Continue with Google (in Sign In and Sign Up modes) */}
        {mode !== "forgot" && (
          <>
            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                OR
              </span>
              <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
            </div>

            <button
              type="button"
              onClick={handleGoogleContinue}
              disabled={isSubmitting}
              className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              Continue with Google
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
