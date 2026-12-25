# Streamly (YouTube Clone) — Comprehensive Technical Project Report

**Workspace:** `d:\youtube-clone`  
**Package Name / Version:** `youtube-clone` (`0.1.0`)  
**Framework:** Next.js `15.5.28` (App Router + Turbopack), React `19.1.0`, TypeScript `^5`  

---

## Table of Contents

1. [Executive Summary & System Architecture](#1-executive-summary--system-architecture)
2. [Configuration, Styling, Theme & Static Data](#2-configuration-styling-theme--static-data)
3. [Database Layer & Complete Data Models](#3-database-layer--complete-data-models)
4. [Authentication, Session Security, OTP & Email Infrastructure](#4-authentication-session-security-otp--email-infrastructure)
5. [Core Video Platform, Playback, Shorts, Channels & Creator Studio](#5-core-video-platform-playback-shorts-channels--creator-studio)
6. [Comments, Translation, CAPTCHA & Content Moderation](#6-comments-translation-captcha--content-moderation)
7. [WebRTC Video Calling, Chat, File Sharing & Recording](#7-webrtc-video-calling-chat-file-sharing--recording)
8. [Subscriptions, Razorpay Billing, GST Invoices & Offline Downloads](#8-subscriptions-razorpay-billing-gst-invoices--offline-downloads)
9. [Master API Endpoint Reference](#9-master-api-endpoint-reference)
10. [Verified Architectural Observations & Implementation Notes](#10-verified-architectural-observations--implementation-notes)

---

## 1. Executive Summary & System Architecture

**Streamly** is a full-stack video streaming, creator studio, real-time WebRTC video calling, and subscription/monetization platform built on **Next.js 15 App Router** with **MongoDB** as the primary datastore, **Firebase Auth / Firebase Admin** for identity and token verification, **Cloudinary** for media storage and transformations, **Razorpay** for INR subscription payments, **PDFKit** for GST tax invoices, and the **Brevo HTTPS API** for transactional and security emails.

### Technology Stack

| Layer | Technology / Package | Version / Details |
| :--- | :--- | :--- |
| **Frontend Framework** | `next`, `react`, `react-dom` | Next.js `15.5.28` (Turbopack dev/build), React `19.1.0` |
| **Language & Linting** | `typescript`, `eslint`, `eslint-config-next` | TypeScript `^5` (`strict: true`, `@/*` path alias), ESLint `^9` |
| **Styling** | `tailwindcss`, `@tailwindcss/postcss` | Tailwind CSS `^4` with class-based dark mode (`.dark`) |
| **Database** | `mongodb` | Official Node.js driver `^7.7.0` (default DB `youtube`) |
| **Authentication** | `firebase`, `firebase-admin` | Client `^13.1.0`, Admin `^14.5.0` (`serverExternalPackages`) |
| **Media & Storage** | `cloudinary` | `^2.11.0` (signed direct uploads, video/image transforms, raw files) |
| **Payments & Invoicing** | `razorpay`, `pdfkit`, `@types/pdfkit` | Razorpay `^2.9.8`, PDFKit `^0.21.0` |
| **Email Transport** | Brevo HTTPS API (`fetch`) | `https://api.brevo.com/v3/smtp/email` (`nodemailer` `^10.6.1` in deps) |
| **Real-Time Comms** | Native WebRTC + SSE | Full-mesh P2P `RTCPeerConnection`, MongoDB-polled SSE (`300ms`) |

### High-Level Architecture

```mermaid
flowchart TB
    Client["Next.js 15 Client (React 19, Tailwind v4, SessionGuard, ThemeProvider)"]
    FirebaseClient["Firebase Client SDK (Email/Password, Google OAuth)"]
    CloudinaryDirect["Cloudinary Direct Upload (Signed XHR)"]
    RazorpayJS["Razorpay Checkout JS"]

    Client --> FirebaseClient
    Client -->|"Signed Upload"| CloudinaryDirect
    Client -->|"Payment Modal"| RazorpayJS
    Client -->|"fetch + Bearer ID Token + x-session-id + x-device-id"| API["Next.js App Router API (runtime = nodejs)"]

    API --> FirebaseAdmin["Firebase Admin SDK (verifyIdToken, getUser, links)"]
    API --> MongoDB[("MongoDB (30+ Collections, Indexed)")]
    API --> CloudinarySDK["Cloudinary Admin/Uploader SDK"]
    API --> RazorpaySDK["Razorpay Server SDK"]
    API --> Brevo["Brevo HTTPS Email API"]
    API --> Translate["Google Cloud / GTX Translate API"]
```

---

## 2. Configuration, Styling, Theme & Static Data

### 2.1 Build & Project Config
- **[`package.json`](file:///d:/youtube-clone/package.json)**: Scripts `dev` (`next dev --turbopack`), `build` (`next build --turbopack`), `start` (`next start`), `lint` (`eslint`). Marks `server-only` (`^0.0.1`) for server modules.
- **[`next.config.ts`](file:///d:/youtube-clone/next.config.ts)**: Configures `serverExternalPackages: ["firebase-admin"]`.
- **[`tsconfig.json`](file:///d:/youtube-clone/tsconfig.json)**: `target: "ES2017"`, `strict: true`, `moduleResolution: "bundler"`, `jsx: "preserve"`, `@/*` mapped to `./*`.
- **[`eslint.config.mjs`](file:///d:/youtube-clone/eslint.config.mjs)**: Flat config extending `next/core-web-vitals` and `next/typescript`, ignoring `node_modules/**`, `.next/**`, `out/**`, `build/**`, `next-env.d.ts`.
- **[`postcss.config.mjs`](file:///d:/youtube-clone/postcss.config.mjs)**: Enables `@tailwindcss/postcss`.
- **[`storage.rules`](file:///d:/youtube-clone/storage.rules)**: Firebase Storage v2 security rules:
  - `/users/{uid}/channels/{channelId}/profile/{fileName}`: Public read; owner-only write (`< 5 MB`, `image/.*`, or delete).
  - `/users/{uid}/channels/{channelId}/banner/{fileName}`: Public read; owner-only write (`< 10 MB`, `image/.*`, or delete).
  - `/users/{uid}/videos/{videoId}/{fileName}`: Owner-only read/write (`< 2 GB`, `video/.*`, or delete).
- **[`data/videos.ts`](file:///d:/youtube-clone/data/videos.ts)**: Exports an empty `videos` array (`[]`) with typed video metadata (`id`, `title`, `channel`, `thumbnail`, `videoUrl`, `views`, `category`, `duration`); legacy mock entries were replaced by Cloudinary-backed videos in MongoDB.

### 2.2 Global Layout, CSS & IST-Aware Theme System
- **[`app/layout.tsx`](file:///d:/youtube-clone/app/layout.tsx)**:
  - Loads `Geist` (`--font-geist-sans`) and `Geist_Mono` (`--font-geist-mono`).
  - Sets `metadata` (`title: "Streamly — Watch. Create. Share."`).
  - Injects an inline `antiFoucScript` in `<head>` (`<html lang="en" suppressHydrationWarning>`): reads `localStorage.getItem('streamly_theme')`; if absent, computes IST (`UTC + 5.5h`) and applies `'light'` for `5 <= hours < 12`, else `'dark'`.
  - Wraps `{children}` in `<ThemeProvider>` and mounts `<SessionGuard />`.
- **[`app/globals.css`](file:///d:/youtube-clone/app/globals.css)**:
  - Uses Tailwind v4 `@import "tailwindcss";` and `@custom-variant dark (&:where(.dark, .dark *));`.
  - Defines CSS custom properties on `:root` (`--background: #ffffff`, `--foreground: #0f0f0f`, `--surface: #f2f2f2`, `--surface-hover: #e5e5e5`, `--border: #e5e5e5`) and `.dark` (`#0f0f0f`, `#f1f1f1`, `#272727`, `#3f3f3f`, `#2e2e2e`), plus `.no-scrollbar`.
- **[`lib/theme.ts`](file:///d:/youtube-clone/lib/theme.ts)**:
  - Exports `ISTTimeInfo`, `getISTTime(date?)`, `calculateAutomaticTheme(date?)` (`05:00–11:59` IST → `"light"`, `12:00–04:59` IST → `"dark"`), and `isValidTheme(value)`.
- **[`context/ThemeContext.tsx`](file:///d:/youtube-clone/context/ThemeContext.tsx)**:
  - Exports `ThemeProvider` and `useTheme()` (`theme`, `isManual`, `toggleTheme`, `setTheme`, `isLoading`).
  - Syncs with `localStorage` (`streamly_theme`, `streamly_theme_is_manual`), `window` `storage` events across tabs, `CustomEvent("streamly:theme-changed")`, and `GET`/`POST /api/user-data/theme` when signed in.

---

## 3. Database Layer & Complete Data Models

### 3.1 Connection & Indexing
- **[`lib/mongodb.ts`](file:///d:/youtube-clone/lib/mongodb.ts)**: Reads `process.env.MONGODB_URI`, caches `MongoClient` promise on `globalThis._mongoClientPromise` in non-production, and exports `clientPromise`.
- **[`lib/database.ts`](file:///d:/youtube-clone/lib/database.ts)**:
  - `getDatabase(): Promise<Db>` connects to `process.env.MONGODB_DB || "youtube"`.
  - `ensureDatabaseIndexes()` memoizes index creation via `indexesPromise` (resets on error; ignores Mongo codes `85` and `11000` via `safeCreateIndex`).

### 3.2 MongoDB Collections, Indexes & Schemas ([`lib/models.ts`](file:///d:/youtube-clone/lib/models.ts) & [`lib/database.ts`](file:///d:/youtube-clone/lib/database.ts))

| Collection | Key Indexes | Document Schema / Purpose |
| :--- | :--- | :--- |
| `users` | `unique_user_uid` (`uid` unique), `unique_user_email` (`email` unique, sparse) | `UserProfileDocument`: `uid`, `email`, `firstName`, `lastName`, `displayName`, `photoURL?`, `authProvider` (`"password" \| "google.com" \| "multiple"`), `emailVerified?`, `welcomeEmailSent?`, `lastVerificationSentAt?`, `createdAt`, `updatedAt`, `lastLoginAt?` |
| `userPreferences` | `unique_user_preferences` (`userId` unique) | `UserPreferenceDocument`: `userId`, `preferredLanguage`, `theme?` (`"light" \| "dark"`), `isManualTheme?`, `themeUpdatedAt?`, `updatedAt` |
| `userSessions` | `user_sessions_by_user` (`userId, isActive, lastActiveAt: -1`), `user_sessions_by_auth_time` (sparse), `unique_user_session` (`sessionId` unique) | `UserSessionDocument`: `userId`, `sessionId`, `deviceId`, `authTime?`, `device`, `browser`, `os`, `ipAddress`, `location`, `isActive`, `verificationStatus` (`"verified" \| "pending_otp" \| "blocked"`), `otpVerifiedAt?`, `trustedDeviceUsed?`, `loginAt`, `lastActiveAt`, `revokedAt?`, `revokedReason?` |
| `loginActivity` | `login_activity_by_user`, `login_activity_by_user_status`, `login_activity_by_attempted_email` (sparse), `unique_login_event_key` (unique, sparse), `login_activity_by_session` | `LoginActivityDocument`: `userId`, `sessionId`, `loginEventKey?`, `loginMethod`, `attemptedEmail?`, `status` (`"success" \| "failed"`), `failureReason?`, `ipAddress`, `location`, `device`, `browser`, `os`, `userAgent`, `loginAt`, `createdAt` |
| `trustedDevices` | `unique_trusted_device_token` (`userId, deviceTokenHash` unique), `trusted_devices_by_user` (`userId, isActive, expiresAt`) | `TrustedDeviceDocument`: `userId`, `deviceTokenHash`, `deviceLabel`, `device`, `browser`, `os`, `lastIpAddress`, `lastLocation`, `trustedAt`, `lastUsedAt`, `expiresAt`, `isActive`, `revokedAt?` |
| `otpChallenges` | `unique_otp_challenge_id` (`challengeId` unique), `otp_challenges_lookup`, `otp_challenges_ttl` (`expiresAt`, TTL `86400s`) | `OtpChallengeDocument`: `challengeId`, `userId`, `sessionId`, `email`, `otpHash`, `reason`, `status` (`"pending" \| "verified" \| "expired" \| "exhausted" \| "superseded" \| "failed_delivery"`), `attempts`, `maxAttempts`, `resendCount`, `lastSentAt`, `expiresAt`, `verifiedAt?`, `ipAddress`, `location`, `device`, `browser`, `os`, `createdAt`, `updatedAt` |
| `otpActivityLogs` | `otp_activity_by_user` (`userId, createdAt: -1`) | `OtpActivityLogDocument`: `userId`, `sessionId`, `challengeId?`, `eventType`, `status`, `reason?`, `ipAddress`, `deviceSummary`, `locationSummary`, `createdAt` |
| `authEmailLogs` | `auth_emails_by_user`, `unique_auth_email_event` (unique, sparse) | `AuthEmailLogDocument`: `userId`, `recipientEmail`, `emailType`, `eventKey?`, `status`, `providerMessageId?`, `errorMessage?`, `metadata?`, `createdAt`, `sentAt?` |
| `channels` | `unique_channel_owner` (`ownerUid` unique), `channels_created_at` (`createdAt: -1`) | `ChannelDocument`: `ownerUid`, `channelName`, `description`, `profileImagePath`, `bannerImagePath`, `subscriberCount`, `videoCount`, `verified`, `createdAt`, `updatedAt` |
| `videos` | `videos_by_channel`, `videos_by_owner`, `public_video_feed` | `VideoDocument`: `channelId`, `ownerUid`, `title`, `description`, `category`, `visibility` (`"public" \| "private"`), `storagePath`, `thumbnailPath`, `durationSeconds`, `fileSize`, `mimeType`, `views`, `isLive?`, `liveStatus?`, `isShort?`, `aspectRatio?`, `createdAt`, `updatedAt` |
| `liveMessages` | — | `LiveMessageDocument`: `streamId`, `userId`, `userName`, `userPhoto`, `message`, `createdAt` |
| `watchLater` | `unique_watch_later` (`userId, videoId` unique) | User saved Watch Later video IDs |
| `watchHistory` | `watch_history_lookup`, `watch_history_user_video` | Playback progress & completion records (`positionSeconds`, `durationSeconds`, `watchedSeconds`, `completed`, `isShort`, `watchedAt`) |
| `subscriptions` | `unique_subscriptions` (`userId, channel` unique) | Channel follow/subscription records |
| `videoReactions` | `{ videoId: 1, userId: 1 }` (unique) | Video like/dislike reactions |
| `comments` | `comments_by_video_newest`, `comments_by_video_top`, `replies_by_parent`, `comments_by_video_oldest`, `comments_by_user`, `comments_by_moderation_status` | `CommentDocument`: `videoId`, `userId`, `username`, `profilePicture`, `text`, `originalText?`, `parentCommentId`, `mentionedUsers`, `likeCount`, `dislikeCount`, `replyCount`, `version`, `detectedLanguage?`, `editHistory`, `createdAt`, `updatedAt`, `isEdited`, `isDeleted`, `moderationStatus`, `reportCount`, `moderationReason?`, `moderatedAt?`, `moderatedBy?` |
| `commentReactions` | `unique_comment_reaction` (`commentId, userId` unique), `comment_reactions_by_user` | `CommentReactionDocument`: `commentId`, `userId`, `reaction` (`"like" \| "dislike"`) |
| `commentTranslations` | `unique_comment_translation` (`commentId, targetLanguage, version` unique) | `CommentTranslationDocument`: cached translations per comment version |
| `commentReports` | `unique_user_comment_report` (`commentId, reporterId` unique), `comment_reports_by_status`, `comment_reports_by_comment` | `CommentReportDocument`: `commentId`, `videoId`, `reporterId`, `reporterName`, `reason`, `explanation?`, `status`, `createdAt`, `reviewedAt?`, `reviewedBy?` |
| `moderationAuditLogs` | `audit_logs_by_comment`, `audit_logs_by_moderator` | `ModerationAuditLogDocument`: immutable audit trail of moderator actions |
| `rateLimits` | `unique_user_action_ratelimit` (`userId, action` unique) | `RateLimitDocument`: comment & call action rate-limiting state |
| `userSubscriptions` | `unique_user_subscription` (`userId` unique), `active_subscriptions_lookup`, `subscription_renewals_lookup`, `subscription_razorpay_order_lookup` (sparse) | `UserSubscriptionDocument`: `userId`, `plan`, `status`, `billingPeriod`, `amountPaidINR`, `startDate`, `currentPeriodStart`, `currentPeriodEnd`, `autoRenew`, `cancelAtPeriodEnd`, `scheduledDowngrade?`, `razorpayOrderId?`, `razorpayPaymentId?`, `latestInvoiceNumber?`, etc. |
| `subscriptionBillingHistory` | `billing_history_by_user`, `unique_billing_invoice` (unique, sparse), `billing_history_payment_id` (sparse), `billing_history_order_id` (sparse) | `SubscriptionBillingRecordDocument`: invoices, GST breakdown, payment status (`paid`/`failed`) |
| `paymentOrders` | `unique_payment_order_id` (`orderId` unique), `payment_orders_by_user` | `PaymentOrderDocument`: server-side Razorpay order tracking |
| `subscriptionNotifications` | `sub_notifications_by_user`, `unique_sub_notification_event` (unique, sparse) | `SubscriptionNotificationDocument`: in-app billing/expiry alerts |
| `subscriptionEmailLogs` | `sub_emails_by_user`, `unique_sub_email_event` (unique, sparse), `sub_emails_by_invoice` (sparse) | `SubscriptionEmailLogDocument`: idempotent subscription email delivery log |
| `downloadRecords` | `unique_download_id` (`downloadId` unique), `downloads_by_user`, `downloads_by_video`, `downloads_user_video` | `DownloadRecordDocument`: authorized/in-progress/completed/failed downloads |
| `downloadQuotas` | `unique_user_download_quota` (`userId` unique), `quota_reset_lookup` | `DownloadQuotaDocument`: IST daily download usage & limits |
| `userDevices` | `unique_user_device` (`userId, deviceId` unique), `user_devices_by_user` | `UserDeviceDocument`: registered download devices per user |
| `downloadAuditLogs` | `download_audit_by_user`, `download_audit_by_action`, `download_audit_by_download_id` | `DownloadAuditLogDocument`: download security & quota audit events |
| `videoMeetings` | `unique_meeting_id`, `meetings_by_host` | `VideoMeetingDocument`: WebRTC meeting metadata, participants, co-hosts, permissions, screen share & recording locks |
| `callSignals` | `signals_by_meeting_time`, `call_signals_ttl` (`createdAt`, TTL `3600s`) | `CallSignalDocument`: WebRTC `join`/`offer`/`answer`/`ice-candidate`/`media-state`/`leave`/`moderation` |
| `callMessages` | `call_messages_by_meeting_time` | `CallChatMessageDocument`: in-call text & Cloudinary file messages |
| `callRecordings` | `call_recordings_by_meeting_time` | `CallRecordingDocument`: recorded call metadata & Cloudinary video refs |

---

## 4. Authentication, Session Security, OTP & Email Infrastructure

### 4.1 Firebase & Server-Side Verification
- **[`lib/firebase.ts`](file:///d:/youtube-clone/lib/firebase.ts)**: Initializes client Firebase app from `NEXT_PUBLIC_FIREBASE_*` variables and exports `auth` and `googleProvider` (`prompt: "consent select_account"`).
- **[`lib/firebase-admin.ts`](file:///d:/youtube-clone/lib/firebase-admin.ts)**: `server-only`. Reads `FIREBASE_SERVICE_ACCOUNT_PATH` relative to `process.cwd()`, initializes `firebase-admin/app` once, and exports `getAdminAuth()` and lazy `adminAuth`.
- **[`lib/verify-user.ts`](file:///d:/youtube-clone/lib/verify-user.ts)**:
  - `validateAndTouchSession(uid, sessionId?, authTime?, options?)`: Checks `userSessions` for revocation (`isActive === false || revokedAt != null`), `pending_otp` / `blocked` status (unless `allowPendingOtp: true`), and updates `lastActiveAt` asynchronously when `> 60_000 ms` stale. Includes secondary `authTime` revocation defense.
  - `verifyUser(request)`: Extracts `Bearer` token, verifies via `adminAuth.verifyIdToken()`, rejects unverified emails, validates session (`x-session-id` / `x-streamly-session-id`), returns `uid | null`.
  - `verifyUserSession(request)`: Returns `{ valid, uid?, sessionId?, authTime?, error? }` with explicit codes: `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `SESSION_REVOKED`, `EMAIL_VERIFICATION_REQUIRED`, `OTP_REQUIRED`.
  - `verifyFirebaseTokenAllowPendingOtp(request)` & `verifyAuthUser(request)`: Enrich user claims via `getVerifiedFirebaseUser(uid)` (`adminAuth.getUser(uid)`); `verifyAuthUser` enforces both email verification and non-pending-OTP session state.
- **[`lib/moderator-auth.ts`](file:///d:/youtube-clone/lib/moderator-auth.ts)**: `verifyModerator(request)` grants global moderation via `STREAMLY_MODERATOR_EMAILS`/`STREAMLY_MODERATOR_UIDS` or MongoDB `moderators` collection, or falls back (when no env moderators are set) to channel-owner scoped moderation (`ownedVideoIds`).

### 4.2 Client Session Guard & Login Tracking
- **[`lib/session-client.ts`](file:///d:/youtube-clone/lib/session-client.ts)**: Manages `localStorage` keys `streamly_session_id` and `streamly_device_id`. `trackLoginEvent()` deduplicates concurrent calls and 10s `loginEventKey` buckets, posts to `/api/security/record-login`, and dispatches `streamly:session-revoked` or `streamly:otp-required` custom window events.
- **[`components/SessionGuard.tsx`](file:///d:/youtube-clone/components/SessionGuard.tsx)**:
  - Synchronously patches `window.fetch` once for same-origin `/api/*` calls: automatically injects `x-session-id` and `x-device-id` headers when `Authorization` is present, and intercepts `401` responses (`SESSION_REVOKED`, `EMAIL_VERIFICATION_REQUIRED`, `OTP_REQUIRED`).
  - Validates session on `onAuthStateChanged`, `focus`, `visibilitychange`, `streamly:check-session`, and a `30s` interval via `GET /api/security/sessions/validate`.
  - Renders `<EmailVerificationModal />`, `<OtpVerificationModal />`, and a dismissible "Session Ended" toast.

### 4.3 OTP, Trusted Devices & Client Telemetry
- **[`lib/otp-security.ts`](file:///d:/youtube-clone/lib/otp-security.ts)** (`server-only`):
  - **Constants**: `OTP_EXPIRY_MS` (5m), `OTP_RESEND_COOLDOWN_MS` (60s), `OTP_MAX_ATTEMPTS` (5), `OTP_SEND_RATE_LIMIT_MAX` (6 per 15m), `OTP_VERIFY_RATE_LIMIT_MAX` (15 failures per 15m), `TRUSTED_DEVICE_DAYS` (default 30, clamped 1–365).
  - **Cryptography**: `hashDeviceToken` and `hashOtpCode` use HMAC-SHA256; `verifyOtpHash` uses `crypto.timingSafeEqual`.
  - **Trusted Device Matching (`checkTrustedDeviceForLogin`)**: Requires active, non-expired `trustedDevices` entry AND exact match on `browser.name`, `os.name`, `device.type`, `lastIpAddress === ipAddress`, and `formatLocationDisplay`.
  - **Challenge Lifecycle**: `issueOtpChallenge` generates a 6-digit `crypto.randomInt(100000, 1000000)` code and sends it via `sendSecurityOtpEmail` *before* marking `"pending"` (`"failed_delivery"` on email failure). `verifyOtpChallenge` atomically transitions to `"verified"`, optionally upserts `trustedDevices`, and sets `userSessions.verificationStatus = "verified"`.
- **[`lib/client-info.ts`](file:///d:/youtube-clone/lib/client-info.ts)**: Extracts client IP across proxy headers (`cf-connecting-ip`, `x-vercel-forwarded-for`, `x-real-ip`, `x-forwarded-for`, etc.), parses User-Agent (`browser`, `os`, `device`), resolves geolocation (12h in-memory cache; `ip-api.com` → `ipapi.co` → `ipinfo.io` with 3s timeout, skipping private/local IPs), and formats 12-hour `Asia/Kolkata` timestamps.

### 4.4 Transactional Email Service ([`lib/email.ts`](file:///d:/youtube-clone/lib/email.ts))
- Sends HTML emails via **Brevo HTTPS API** (`https://api.brevo.com/v3/smtp/email`) with `BREVO_API_KEY` and `EMAIL_FROM`/`SMTP_FROM` (10s timeout, 2 attempts on 5xx/timeout).
- **Subscription Emails** (logged to `subscriptionEmailLogs` with `eventKey` idempotency): Activation & Renewal Success (with PDFKit GST invoice attachment via `generateInvoicePdf`), Upcoming Expiry, Cancellation, and Expiry Downgrade.
- **Auth & Security Emails** (logged to `authEmailLogs`): `sendWelcomeEmail` (idempotent `welcome_${userId}`), `sendEmailVerificationEmail`, `sendPasswordResetEmailCustom`, `sendSecurityNotification`, and `sendSecurityOtpEmail`.

### 4.5 Auth & Security UI
- **[`components/AuthDialog.tsx`](file:///d:/youtube-clone/components/AuthDialog.tsx)**: Portal modal supporting Sign In (`signInWithEmailAndPassword`), Sign Up (`createUserWithEmailAndPassword` + strong password validation + `sendEmailVerification`), Forgot Password (`sendPasswordResetEmail`), and Google Sign-In (`signInWithPopup`), syncing profiles via `POST /api/auth/sync-profile` and tracking logins via `trackLoginEvent`.
- **[`components/EmailVerificationModal.tsx`](file:///d:/youtube-clone/components/EmailVerificationModal.tsx)**: Portal modal polling/checking `GET /api/auth/verification/status` and `user.reload()`, with 60s resend cooldown.
- **[`components/OtpVerificationModal.tsx`](file:///d:/youtube-clone/components/OtpVerificationModal.tsx)**: Portal modal with live 1s expiry/resend countdowns, 6-digit OTP input, "Trust this device" toggle, and retry/restart flows.
- **[`app/settings/security/page.tsx`](file:///d:/youtube-clone/app/settings/security/page.tsx)**: Full Account Security Dashboard displaying Active Devices & Sessions (with individual revoke and "Sign Out From All Other Devices"), paginated/filterable Recent Login Activity, Trusted Devices management, and OTP Verification Activity logs.

---

## 5. Core Video Platform, Playback, Shorts, Channels & Creator Studio

### 5.1 Video & Shorts Playback Engine
- **[`lib/useVideoPlayer.ts`](file:///d:/youtube-clone/lib/useVideoPlayer.ts)**:
  - Custom HTML5 `<video>` hook managing play/pause, loading/buffering, seeking, volume/mute, `PLAYBACK_SPEEDS` (`0.5`, `1`, `1.25`, `1.5`, `2`), fullscreen, Picture-in-Picture (PiP), subtitle tracks, and automatic resolution labeling (`2160p 4K`, `1440p QHD`, `1080p HD`, `720p HD`, `480p SD`, `360p`).
  - Coordinates single-active-player playback via `window` event `streamly:video-play`.
  - Exports `getCloudinaryFramePreviewUrl()` to generate `so_<sec>,w_<w>,h_<h>,c_fill,q_auto,f_jpg` hover scrub thumbnails from Cloudinary video URLs.
  - Tracks watched-time deltas (capped at `5 * playbackRate` seconds per tick) for `onProgressTick` and `onPauseSave`.
- **[`components/VideoPlayer.tsx`](file:///d:/youtube-clone/components/VideoPlayer.tsx)**:
  - Custom UI (`controls={false}`) with auto-hiding controls (2.8s timeout), draggable pointer-capture seek bar with buffered range & `160×90` hover frame preview, `-10s`/`+10s` skip, volume slider, `CC` toggle, speed menu, PiP, Theater mode toggle, fullscreen, keyboard shortcuts (`Space`, `ArrowLeft`/`Right`/`Up`/`Down`, `M`, `F`, `Escape`), Resume Playback prompt, and Autoplay Next countdown overlay.
- **[`components/ShortsPlayer.tsx`](file:///d:/youtube-clone/components/ShortsPlayer.tsx)**:
  - Vertical `9:16` player (`h-[78vh] max-h-[720px]`) with vertical touch-swipe navigation (`±55px`), keyboard navigation (`ArrowDown`/`j`, `ArrowUp`/`k`), `68×120` scrub frame preview, floating Like/Share/Comments action column, `isShort: true` watch-progress sync, and bottom Shorts playlist strip.

### 5.2 Watch Progress & Continue Watching
- **[`lib/watch-progress.ts`](file:///d:/youtube-clone/lib/watch-progress.ts)**:
  - Constants: `WATCH_COMPLETION_THRESHOLD = 0.85`, `MIN_RESUME_SECONDS = 5`, `PROGRESS_SAVE_INTERVAL_MS = 5000`, `MAX_WATCH_DELTA_PER_REQUEST = 60`.
  - Persists per-user/anon records in `localStorage` (`streamly:watch-progress:v1`) and syncs with `GET`/`POST /api/watch-progress` (`watchHistory` collection).

### 5.3 Main Feed, Navigation, Watch & Channel Pages
- **[`components/Header.tsx`](file:///d:/youtube-clone/components/Header.tsx)**: Sticky top bar with sidebar toggle, search input + Web Speech API voice search (`en-US`), theme toggle, 8s-polled active livestream badge + `⏹ Stop` button, `Create` link, and user avatar dropdown.
- **[`components/Sidebar.tsx`](file:///d:/youtube-clone/components/Sidebar.tsx)**: Collapsible mini-rail (`w-18`) / full sidebar (`w-60`) navigating across Main, Library, Creator (`/calls`, `/studio`, `/studio/live`, `/studio/upload`, `/studio/customize`), and Settings (`/subscription`, `/settings/security`).
- **[`components/VideoCard.tsx`](file:///d:/youtube-clone/components/VideoCard.tsx)**: 16:9 card with lazy thumbnail, `LIVE`/duration badge, bottom red watch-progress bar, `?t=` resume deep-linking, and `/channel/[channelId]` link.
- **[`app/page.tsx`](file:///d:/youtube-clone/app/page.tsx)**: SPA-like home shell supporting `Home`, `Explore`, `Subscriptions`, `Shorts`, `History`, `Playlists`, `Liked`, `Watch Later`, `Settings`, and `Account` via `?page=`. Renders category chips, **Continue Watching** shelf, and **Streamly Shorts** shelf.
- **[`app/watch/[id]/page.tsx`](file:///d:/youtube-clone/app/watch/[id]/page.tsx)**: Full watch page supporting Theater mode, private video `403` lock screen, YouTube embed / Live stage / `VideoPlayer`, `?t=` & server resume prompt, 5s watch-progress sync, 5s Autoplay Next countdown, Like/Dislike (`/api/reactions`), Subscribe & Watch Later (`/api/user-data`), `DownloadModal`, `CommentSection`, and `Up next` sidebar.
- **[`app/watch-later/page.tsx`](file:///d:/youtube-clone/app/watch-later/page.tsx)**: Dedicated Watch Later playlist with "Play all", search filter, and MongoDB/`localStorage` removal.
- **[`app/channel/[channelId]/page.tsx`](file:///d:/youtube-clone/app/channel/[channelId]/page.tsx)**: Public channel page with Cloudinary banner/avatar, subscriber/video counts, public video grid, owner Studio shortcuts, and viewer Subscribe toggle.

### 5.4 Creator Studio (`app/studio/*`)
- **[`app/studio/layout.tsx`](file:///d:/youtube-clone/app/studio/layout.tsx)**: Studio shell with `STREAMLY STUDIO` header, active live indicator, and sidebar links (`/studio`, `/studio/videos`, `/studio/moderation`, `/studio/live`, `/studio/customize`, `/studio/upload`).
- **[`app/studio/page.tsx`](file:///d:/youtube-clone/app/studio/page.tsx)**: Channel creation form (`POST /api/channels`, validated via [`lib/channel-validation.ts`](file:///d:/youtube-clone/lib/channel-validation.ts)) or analytics overview (Subscribers, Total Uploads, Total Views, Latest Video Performance).
- **[`app/studio/upload/page.tsx`](file:///d:/youtube-clone/app/studio/upload/page.tsx)**: Drag-and-drop MP4/WebM/MOV/M4V upload (<=100 MB), extracts duration via `<video>` `loadedmetadata`, requests signed Cloudinary params (`POST /api/uploads/sign`), XHR-uploads with live progress, registers in MongoDB (`POST /api/videos`), and rolls back via `POST /api/uploads/cleanup` on failure.
- **[`app/studio/videos/page.tsx`](file:///d:/youtube-clone/app/studio/videos/page.tsx)** & **[`app/studio/videos/[videoId]/page.tsx`](file:///d:/youtube-clone/app/studio/videos/[videoId]/page.tsx)**: Video listing, search, metadata editing (`PATCH /api/videos/[videoId]`), and permanent Cloudinary + MongoDB deletion (`DELETE /api/videos/[videoId]`).
- **[`app/studio/customize/page.tsx`](file:///d:/youtube-clone/app/studio/customize/page.tsx)**: Channel name/description editing and signed Cloudinary profile/banner image upload (`<= 10 MB` JPG/PNG/WebP) via `PATCH /api/channels/[channelId]`.
- **[`app/studio/live/page.tsx`](file:///d:/youtube-clone/app/studio/live/page.tsx)**: Dual-mode Control Room: (1) **Screen Recording Studio** (`getDisplayMedia` + optional mic, `MediaRecorder` WebM, persisted across navigation on `window.__streamlyRecordingSession`, auto-updates live status, local download or cloud publish) and (2) **Live Broadcast** (`POST`/`PATCH /api/live/stream`, elapsed timer, `streamly:live-status-changed` event).

---

## 6. Comments, Translation, CAPTCHA & Content Moderation

### 6.1 Commenting System (`components/comments/`)
- **[`types.ts`](file:///d:/youtube-clone/components/comments/types.ts)** & **[`utils.tsx`](file:///d:/youtube-clone/components/comments/utils.tsx)**: Defines `PublicComment`, `ModerationStatus`, `REPORT_REASONS` (7 reasons), `SUPPORTED_LANGUAGES` (12 languages), `formatRelativeTime`, and XSS-safe `renderFormattedCommentText()` (parses `@mentions` without `dangerouslySetInnerHTML`, linking known users to `/channel/[userId]`).
- **[`CommentSection.tsx`](file:///d:/youtube-clone/components/comments/CommentSection.tsx)**: Manages sort order (`top`, `newest`, `oldest`, `liked`), pagination (`limit=20`), user's `preferredLanguage` (persisted in `localStorage` + `/api/user-data`), and comment CRUD state.
- **[`CommentItem.tsx`](file:///d:/youtube-clone/components/comments/CommentItem.tsx)**: Optimistic like/dislike reactions (`POST /api/comments/[commentId]/reactions`), lazy-loaded 1-level replies (replying to a reply flattens `parentCommentId` and pre-fills `@username`), 15-minute inline editing with optimistic `version` locking (`PATCH /api/comments/[commentId]`), [`EditHistoryModal.tsx`](file:///d:/youtube-clone/components/comments/EditHistoryModal.tsx), soft deletion (`[Comment deleted]` placeholder retained when `replyCount > 0`), [`ReportModal.tsx`](file:///d:/youtube-clone/components/comments/ReportModal.tsx), and per-comment translation toggle. *(Note: comment pinning and creator hearting are not implemented.)*
- **[`CommentInput.tsx`](file:///d:/youtube-clone/components/comments/CommentInput.tsx)**, **[`MentionDropdown.tsx`](file:///d:/youtube-clone/components/comments/MentionDropdown.tsx)** & **[`CommentAvatar.tsx`](file:///d:/youtube-clone/components/comments/CommentAvatar.tsx)**: 1,000-char auto-resizing composer, debounced `200ms` `@mention` autocomplete (`GET /api/comments/mentions`), `Ctrl/Cmd+Enter` submit, and automatic [`CaptchaModal.tsx`](file:///d:/youtube-clone/components/comments/CaptchaModal.tsx) trigger on `429` `requiresCaptcha`.

### 6.2 Translation, CAPTCHA & Rate Limiting
- **[`lib/translation.ts`](file:///d:/youtube-clone/lib/translation.ts)**: Supports 12 languages (`en`, `ta`, `hi`, `te`, `ml`, `kn`, `bn`, `es`, `fr`, `de`, `ja`, `ar`). Uses Google Cloud Translation v2 if `GOOGLE_TRANSLATE_API_KEY` is set, falling back to `translate.googleapis.com/translate_a/single`. `POST /api/comments/[commentId]/translate` caches results in `commentTranslations` keyed by `(commentId, targetLanguage, version)` and invalidates on edit.
- **[`lib/rate-limiter.ts`](file:///d:/youtube-clone/lib/rate-limiter.ts)**: Enforces `MIN_GAP_SECONDS = 3`, `MAX_COMMENTS_PER_MINUTE = 5`, progressive cooldowns (`[30, 120, 600]`s), CAPTCHA requirement at `violationCount >= 2`, and 10-minute duplicate comment detection.
- **[`lib/captcha.ts`](file:///d:/youtube-clone/lib/captcha.ts)** & **[`CaptchaModal.tsx`](file:///d:/youtube-clone/components/comments/CaptchaModal.tsx)**: Supports Cloudflare Turnstile, Google reCAPTCHA, or a built-in HMAC-SHA256 math challenge (`5..24 + 3..22`, 3-minute expiry, `crypto.timingSafeEqual`).

### 6.3 Automated & Human Content Moderation
- **[`lib/moderation.ts`](file:///d:/youtube-clone/lib/moderation.ts)**:
  - `normalizeText()`: Strips zero-width characters, applies `NFKC` + lowercase, converts leetspeak, and builds alphanumeric `compact` string.
  - `evaluateCommentContent()`: Blocks empty/`>1000` char text, `SEVERE_ABUSIVE_TERMS`, malicious URLs/IPs/executables (`inspectLinks`), repetitive char/word/line spam (`checkRepetitiveText`), and emoji/symbol floods (`checkEmojisAndSymbols`). Auto-flags (`moderationStatus: "pending"`) questionable terms and external links outside 15 `TRUSTED_DOMAINS`.
- **[`app/studio/moderation/page.tsx`](file:///d:/youtube-clone/app/studio/moderation/page.tsx)**: Creator/moderator dashboard with 6 metric cards, 6 status/audit tabs (`all`, `pending`, `flagged`, `hidden`, `removed`, `audit-logs`), search, pagination, report/edit-history viewers, and `approve`/`hide`/`restore`/`remove` actions (`POST /api/moderation/[commentId]`) writing immutable `moderationAuditLogs`.

---

## 7. WebRTC Video Calling, Chat, File Sharing & Recording

### 7.1 WebRTC Mesh & SSE Signaling
- **[`lib/useVideoCall.ts`](file:///d:/youtube-clone/lib/useVideoCall.ts)**:
  - **Topology**: Full-mesh `RTCPeerConnection` per remote UID (`DEFAULT_ICE_SERVERS`: Google STUN `stun.l.google.com:19302` & `stun1.l.google.com:19302`; no TURN server configured). Configurable `maxParticipants` (`2`–`12`, default `6`).
  - **Signaling**: Outbound via `POST /api/calls/[meetingId]/signal`; inbound via `GET /api/calls/[meetingId]/signal` SSE stream (`fetch` + `ReadableStream` with Bearer auth, server polling MongoDB every `300ms` for `meeting-state`, `signal`, `chat-message`, `meeting-ended`, `removed`, and `15s` `ping`).
  - **Connection Resilience**: Deterministic offer-glare rollback (`myUid < sig.fromUid`), `pendingIceRef` buffering, ICE restart recovery (`2500ms` on `disconnected`, exponential backoff up to `10s` for `5` attempts on `failed`), SSE retry loop, `window` `online`/`offline` listeners, and `sessionStorage` mic/camera recovery (`streamly_active_call_recovery`, 4h TTL).
  - **Media & Audio**: `AudioContext` + `AnalyserNode` (`fftSize = 256`, `160ms` poll, `SPEAKING_THRESHOLD = 18`) for active speaker detection; `setSinkId()` for speaker selection; server-locked single-sharer `getDisplayMedia` screen sharing via `sender.replaceTrack()`.
- **[`lib/call-quality.ts`](file:///d:/youtube-clone/lib/call-quality.ts)**: Samples `pc.getStats()` every `3000ms` (RTT, bitrate, fps, jitter, packet loss) and applies hysteresis (`2` poor → `low`, `2` average → `medium`, `3` good → step up) to `sender.setParameters()` (`high`: `1.2 Mbps @ 30fps`, `medium`: `450 kbps @ 20fps / 1.5x downscale`, `low`: `160 kbps @ 12fps / 2.5x downscale`).

### 7.2 Roles, Permissions, Chat, Files & Recording
- **[`lib/call-permissions.ts`](file:///d:/youtube-clone/lib/call-permissions.ts)** & **[`lib/call-server.ts`](file:///d:/youtube-clone/lib/call-server.ts)**:
  - Roles: `host`, `co-host` (7 granular `CoHostPermissions` booleans), `participant`.
  - `10_000ms` heartbeat (`PATCH /api/calls/[meetingId]`) and `35_000ms` stale participant pruning (`pruneStaleParticipants`).
  - 12 moderation actions (`POST /api/calls/[meetingId]/moderate`): `mute`, `remove`, `permit-rejoin`, `lock`, `unlock`, `lower-hand`, `toggle-screen-share`, `toggle-chat`, `start-recording`, `stop-recording`, `assign-cohost`, `revoke-cohost`.
- **[`lib/call-files.ts`](file:///d:/youtube-clone/lib/call-files.ts)**: Validates call chat file uploads (default `10 MB`, cap `25 MB`; 13 extensions; **binary magic-byte verification** for PNG, JPEG, GIF, WebP, PDF, ZIP/OOXML, UTF-8/JSON) and recordings (default `50 MB`, cap `100 MB`; WebM `1A 45 DF A3` or MP4 `ftyp` magic bytes). Files and recordings are uploaded to Cloudinary and proxied via authenticated `GET` routes with `Content-Disposition: attachment` and `Cache-Control: private, no-store`.
- **Client Recording (`useVideoCall.ts`)**: Authorized host/co-host acquires server recording lock, composites all video streams onto a `1280×720` `<canvas>` at `20fps` with `REC` watermark + `AudioContext` mixed audio, records via `MediaRecorder` (`1.5 Mbps`), displays a recording consent banner to participants, and XHR-uploads to `POST /api/calls/[meetingId]/recordings`.
- **UI**: [`app/calls/page.tsx`](file:///d:/youtube-clone/app/calls/page.tsx) (Lobby), [`app/calls/[meetingId]/page.tsx`](file:///d:/youtube-clone/app/calls/%5BmeetingId%5D/page.tsx) (Meeting Room), [`ParticipantPanel.tsx`](file:///d:/youtube-clone/components/calls/ParticipantPanel.tsx), [`ChatPanel.tsx`](file:///d:/youtube-clone/components/calls/ChatPanel.tsx), [`DeviceAndRecordingPanel.tsx`](file:///d:/youtube-clone/components/calls/DeviceAndRecordingPanel.tsx).

---

## 8. Subscriptions, Razorpay Billing, GST Invoices & Offline Downloads

### 8.1 Subscription Plans & Pricing ([`lib/subscription.ts`](file:///d:/youtube-clone/lib/subscription.ts))

| Plan | Monthly (30d) | Quarterly (90d, -10%) | Yearly (365d, -16%) | Daily Downloads | Max Quality | Max Devices | Watch Time / Day | Ad-Free / Premium / Courses |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Free** (`free`) | ₹0 | ₹0 | ₹0 | `1` | `720p` | `1` | 3 Hours (`180m`) | No / No / No |
| **Bronze** (`bronze`) | ₹99 | ₹269 | ₹999 | `5` | `1080p` | `2` | Unlimited | No / No / No |
| **Silver** (`silver`, Recommended) | ₹199 | ₹539 | ₹1999 | `10` | `1440p` | `3` | Unlimited | Yes / Yes / Yes (24h Early) |
| **Gold** (`gold`, VIP) | ₹399 | ₹1079 | ₹3999 | `20` | `4K` | `5` | Unlimited | Yes / Yes / Yes (Immediate VIP) |

### 8.2 Razorpay Payments, Lifecycle & GST Invoices
- **[`lib/razorpay.ts`](file:///d:/youtube-clone/lib/razorpay.ts)** (`server-only`): Creates Razorpay orders (`createRazorpayOrder`, with automatic `order_test_...` fallback if Razorpay API fails) and verifies `orderId|paymentId` HMAC-SHA256 signatures using `crypto.timingSafeEqual`.
- **Lifecycle**:
  - **Upgrade / Renewal (`activateSubscriptionOnPayment`)**: Idempotent on `razorpayPaymentId`; extends `currentPeriodEnd` on same-tier renewal or starts fresh period on tier switch; generates `INV-YYYYMMDD-XXXX` record, updates `downloadQuotas`, records notification, and sends activation/renewal email with PDF invoice.
  - **Downgrade / Cancel / Auto-Renew**: `scheduleSubscriptionDowngrade` sets `scheduledDowngrade` for period end; `cancelSubscriptionAutoRenew` sets `autoRenew: false, cancelAtPeriodEnd: true`; `toggleSubscriptionAutoRenew` toggles renewal.
  - **Expiry (`processSubscriptionExpiries`)**: Cron endpoint (`GET`/`POST /api/subscription/process-expiry`, protected by `CRON_SECRET`) downgrades expired paid plans to `free` and sends 3-day `upcoming_expiry` reminders.
- **[`lib/invoice-pdf.ts`](file:///d:/youtube-clone/lib/invoice-pdf.ts)**: Generates A4 PDFKit GST tax invoices (`18%` inclusive GST: `base = total / 1.18`, `gst = total - base`, `SAC: 998439`) with IST timestamps.
- **UI**: [`app/plans/page.tsx`](file:///d:/youtube-clone/app/plans/page.tsx) (redirect), [`app/subscription/page.tsx`](file:///d:/youtube-clone/app/subscription/page.tsx), [`app/subscription/plans/page.tsx`](file:///d:/youtube-clone/app/subscription/plans/page.tsx), [`SubscriptionDashboardView.tsx`](file:///d:/youtube-clone/components/subscription/SubscriptionDashboardView.tsx), [`PlanComparisonView.tsx`](file:///d:/youtube-clone/components/subscription/PlanComparisonView.tsx), [`RazorpayCheckoutModal.tsx`](file:///d:/youtube-clone/components/subscription/RazorpayCheckoutModal.tsx), [`InvoiceViewModal.tsx`](file:///d:/youtube-clone/components/subscription/InvoiceViewModal.tsx), [`Part2PreparationModal.tsx`](file:///d:/youtube-clone/components/subscription/Part2PreparationModal.tsx).

### 8.3 Offline Downloads Architecture
- **[`lib/download-manager.ts`](file:///d:/youtube-clone/lib/download-manager.ts)**:
  - **Authorization (`authorizeVideoDownload`)**: Enforces burst protection (`>= 10` attempts in `60s` → `429`), blocks live streams and unauthorized private videos, registers/validates client device ID against `DEVICE_LIMITS_BY_PLAN` (`403` if full), reuses active sessions within `5` minutes, checks IST daily quota (`getKolkataDayBounds`), and issues a `15`-minute expiring Cloudinary `attachment` URL.
  - **Atomic Quota Consumption (`updateDownloadStatus`)**: Quota is **only** incremented on `"completed"` via atomic `findOneAndUpdate` (`completedDownloads: { $lt: planLimit }`). Failed/interrupted/cancelled downloads do not consume quota.
- **[`components/DownloadModal.tsx`](file:///d:/youtube-clone/components/DownloadModal.tsx)** & **[`app/downloads/page.tsx`](file:///d:/youtube-clone/app/downloads/page.tsx)**: Streams the Cloudinary URL via `fetch()` + `ReadableStream` (`getReader()`) into an in-memory `Blob` URL and triggers native browser file save (`<a download>`), without using IndexedDB. `/downloads` provides quota KPIs, history filtering/deletion, and Registered Devices management.

---

## 9. Master API Endpoint Reference

All API routes run on the Node.js runtime (`export const runtime = "nodejs"` where specified).

| Route | Methods | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `/api/db-test` | `GET` | Dev-only (`404` prod) | MongoDB write/read/delete health check |
| `/api/auth/sync-profile` | `POST` | Firebase (pending OTP ok) | Upsert `users` profile & send welcome email |
| `/api/auth/forgot-password` | `POST` | Public | Generate Firebase reset link & send custom email |
| `/api/auth/verification/send` | `POST` | Firebase (pending OTP ok) | Send verification email (60s cooldown, 5/15m cap) |
| `/api/auth/verification/status` | `GET` | Firebase (pending OTP ok) | Check email verification status & cooldown |
| `/api/security/record-login` | `POST` | Optional / Firebase | Record `loginActivity`, create `userSessions`, check trusted device, issue OTP |
| `/api/security/login-history` | `GET` | Firebase + Session | Paginated/filtered login history |
| `/api/security/sessions` | `GET` | Firebase + Session | List active `userSessions` |
| `/api/security/sessions/validate` | `GET` | Firebase + Session | Validate session, email verification & OTP status |
| `/api/security/sessions/revoke` | `POST` | Firebase + Session | Revoke a specific session |
| `/api/security/sessions/revoke-others` | `POST` | Firebase + Session | Revoke all sessions except current |
| `/api/security/otp/send` | `POST` | Firebase (pending OTP ok) | Issue new 6-digit OTP challenge |
| `/api/security/otp/restart` | `POST` | Firebase (pending OTP ok) | Reset session to `pending_otp` & issue new OTP |
| `/api/security/otp/status` | `GET` | Firebase (pending OTP ok) | Get active OTP challenge metadata & masked email |
| `/api/security/otp/verify` | `POST` | Firebase (pending OTP ok) | Verify 6-digit OTP & optionally trust device |
| `/api/security/trusted-devices` | `GET` | Firebase + Verified Session | List trusted devices & OTP activity logs |
| `/api/security/trusted-devices/remove` | `POST` | Firebase + Verified Session | Revoke a trusted device |
| `/api/user-data` | `GET`, `POST` | Firebase + Session | Manage Watch Later, Watch History, Subscriptions, Language, Theme |
| `/api/user-data/theme` | `GET`, `POST` | Optional / Required | Get IST auto or manual theme; save manual theme |
| `/api/videos` | `GET`, `POST` | Optional (`mine` req) / Req | List/search videos; verify & register Cloudinary video |
| `/api/videos/[videoId]` | `GET`, `PATCH`, `DELETE` | Optional / Owner | Fetch video (+1 view), update metadata, destroy Cloudinary + DB |
| `/api/channels` | `GET`, `POST` | Optional (`mine` req) / Req | List/get own channel; create channel |
| `/api/channels/[channelId]` | `GET`, `PATCH` | Public / Owner | Get channel; update metadata & verified Cloudinary images |
| `/api/reactions` | `GET`, `POST` | Optional / Required | Get/toggle video like & dislike reactions |
| `/api/watch-progress` | `GET`, `POST` | Required | Fetch resume/Continue Watching; save playback progress |
| `/api/uploads/sign` | `POST` | Required (Owner) | Generate signed Cloudinary upload params |
| `/api/uploads/cleanup` | `POST` | Required (Owner) | Rollback/destroy failed Cloudinary video upload |
| `/api/live/stream` | `GET`, `POST`, `PATCH` | Optional / Owner | Check, start, or end persistent live stream |
| `/api/live/chat` | `GET`, `POST` | Public / Required | Fetch or post live stream chat messages |
| `/api/comments` | `GET`, `POST` | Optional / Required | List sorted/paginated comments; post moderated comment |
| `/api/comments/mentions` | `GET` | Public | Autocomplete `@mentions` from channels & commenters |
| `/api/comments/[commentId]` | `PATCH`, `DELETE` | Author | 15m versioned edit; soft-delete |
| `/api/comments/[commentId]/reactions` | `POST` | Required | Toggle comment like/dislike |
| `/api/comments/[commentId]/report` | `POST` | Required | Submit unique user report & flag comment |
| `/api/comments/[commentId]/translate` | `POST` | Public | Translate comment & cache by `(commentId, lang, version)` |
| `/api/moderation` | `GET` | Moderator | Metrics & paginated moderation queue |
| `/api/moderation/audit-logs` | `GET` | Moderator | Paginated immutable moderation audit logs |
| `/api/moderation/captcha` | `GET`, `POST` | Public | Generate/verify Turnstile, reCAPTCHA, or HMAC math CAPTCHA |
| `/api/moderation/[commentId]` | `POST` | Moderator | Execute `approve`/`dismiss`/`hide`/`restore`/`remove` |
| `/api/calls` | `GET`, `POST` | Required | List host's recent meetings; create new meeting |
| `/api/calls/[meetingId]` | `GET`, `PATCH` | Required | Validate/get meeting state; join, heartbeat, hand, screen share, leave, end |
| `/api/calls/[meetingId]/signal` | `GET`, `POST` | Required | SSE signaling stream (`300ms` poll); send WebRTC signals |
| `/api/calls/[meetingId]/moderate` | `POST` | Host / Co-Host | Execute 12 call moderation & permission actions |
| `/api/calls/[meetingId]/chat` | `GET`, `POST` | Participant / Host | Fetch or send in-call text chat |
| `/api/calls/[meetingId]/chat/upload` | `POST` | Participant / Host | Upload magic-byte-validated file to Cloudinary |
| `/api/calls/[meetingId]/files/[messageId]` | `GET` | Participant / Host | Proxy authenticated file attachment download |
| `/api/calls/[meetingId]/recordings` | `GET`, `POST` | Authorized / Recorder | List recordings; upload WebM/MP4 recording to Cloudinary |
| `/api/calls/[meetingId]/recordings/[recordingId]` | `GET` | Authorized | Proxy authenticated recording download |
| `/api/subscription` | `GET`, `POST` | Required | Full subscription dashboard payload; `POST` guards legacy callers |
| `/api/subscription/plans` | `GET` | Optional | All 4 plans + 13-row feature comparison matrix |
| `/api/subscription/create-order` | `POST` | Required | Create server-priced Razorpay order & `paymentOrders` doc |
| `/api/subscription/verify-payment` | `POST` | Required | Verify Razorpay HMAC signature & activate subscription |
| `/api/subscription/record-failure` | `POST` | Required | Record failed payment attempt |
| `/api/subscription/cancel` | `POST` | Required | Cancel auto-renewal (`cancelAtPeriodEnd: true`) |
| `/api/subscription/downgrade` | `POST` | Required | Schedule end-of-period downgrade |
| `/api/subscription/toggle-auto-renew` | `POST` | Required | Enable or disable auto-renewal |
| `/api/subscription/notifications` | `GET`, `PATCH` | Required | Fetch notifications/email logs; mark notification read |
| `/api/subscription/process-expiry` | `GET`, `POST` | `CRON_SECRET` | Batch process expired plans & 3-day expiry reminders |
| `/api/subscription/invoice/[invoiceId]` | `GET` | Owner | Fetch structured GST invoice JSON |
| `/api/downloads` | `GET`, `DELETE` | Required | List download history & quota; delete single/all records |
| `/api/downloads/authorize` | `POST` | Required | Authorize download (burst, device, duplicate, quota checks) |
| `/api/downloads/devices` | `GET`, `DELETE` | Required | List or deregister download devices |
| `/api/downloads/quota` | `GET`, `POST` | Required | Check quota; switch to `free` tier if eligible |
| `/api/downloads/[downloadId]` | `GET`, `PATCH` | Owner | Check/redirect download URL; update status & consume quota |

---

## 10. Verified Architectural Observations & Implementation Notes

1. **Scheduled Downgrade vs. Batch Expiry (`lib/subscription.ts`)**: `scheduleSubscriptionDowngrade()` stores `scheduledDowngrade` on `userSubscriptions`, but `processSubscriptionExpiries()` transitions all expired paid plans directly to `"free"` rather than reading `scheduledDowngrade.targetPlan`.
2. **Razorpay Webhooks**: No server-side Razorpay webhook route exists; payment verification and failure recording rely on client callbacks (`handler` and `payment.failed`) from `RazorpayCheckoutModal.tsx`.
3. **Live Studio Upload Rollback (`app/studio/live/page.tsx`)**: When cloud publishing a screen recording fails at `POST /api/videos`, the rollback call to `POST /api/uploads/cleanup` sends `{ publicId, resourceType: "video" }` without `channelId`, whereas `/api/uploads/cleanup` requires `channelId` (`400` if missing).
4. **WebRTC TURN Configuration (`lib/useVideoCall.ts`)**: Only Google STUN servers (`stun.l.google.com:19302` / `stun1.l.google.com:19302`) are configured; symmetric NATs/restrictive firewalls may require adding TURN servers.
5. **Comment Pinning & Creator Hearting**: Neither `CommentItem.tsx` nor `/api/comments/*` implements comment pinning or creator hearting.
6. **Backward-Compatibility Wrapper**: `components/subscription/Part2PreparationModal.tsx` is a direct re-export of `RazorpayCheckoutModal`.
