/**
 * STREAMLY SUBSCRIPTION EMAIL SERVICE (TASK 3 PART 3)
 *
 * Server-side email notifications for subscription lifecycle events:
 * - Activation confirmation with invoice details
 * - Renewal success & renewal reminder
 * - Upcoming expiry warnings
 * - Auto-renewal cancellation confirmation
 * - Expiry & downgrade to Free tier notification
 *
 * Implements strict delivery tracking in MongoDB (`subscriptionEmailLogs`),
 * idempotent sending with event keys to prevent duplicates, and graceful
 * logging when credentials are not configured (never simulates fake delivery).
 */

import { getDatabase } from "./database";
import type {
  AuthEmailLogDocument,
  AuthEmailType,
  SubscriptionEmailLogDocument,
  SubscriptionEmailStatus,
  SubscriptionNotificationType,
  SubscriptionPlan,
  BillingPeriod,
} from "./models";

export interface EmailSendResult {
  success: boolean;
  status: SubscriptionEmailStatus;
  eventKey: string;
  reason?: string;
}

export interface SubscriptionEmailDetails {
  userId: string;
  customerName?: string | null;
  customerEmail: string;
  customerUid?: string | null;
  plan: SubscriptionPlan;
  planName: string;
  billingPeriod?: BillingPeriod;
  amount: number;
  currency?: string;
  invoiceNumber?: string | null;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  startDate?: Date | string | null;
  expiryDate?: Date | string | null;
  autoRenew?: boolean;
  /**
   * The verified payment timestamp from the database (paidAt).
   * Used for IST date/time display on invoice and email.
   * Falls back to now if not provided.
   */
  paidAt?: Date | null;
}

/**
 * Checks whether Brevo HTTPS email provider environment variables are configured.
 */
export function isHttpsEmailConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY);
}

export function isSmtpConfigured(): boolean {
  return isHttpsEmailConfigured();
}

function parseSenderFromEnv(fallbackLabel: string): { name: string; email: string } {
  const configured =
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    "";

  if (configured && configured.includes("@")) {
    const angleMatch = configured.match(/^(.*?)<([^>]+)>$/);
    if (angleMatch) {
      const parsedName = angleMatch[1].replace(/^"|"$/g, "").trim();
      const parsedEmail = angleMatch[2].trim();
      return {
        name: parsedName || fallbackLabel,
        email: parsedEmail,
      };
    }
    return { name: fallbackLabel, email: configured };
  }

  const fallbackEmail =
    process.env.GMAIL_USER?.trim() ||
    process.env.SMTP_USER?.trim() ||
    "noreply@streamly.app";
  return { name: fallbackLabel, email: fallbackEmail };
}

function resolveFromAddress(label: string): string {
  const { name, email } = parseSenderFromEnv(label);
  return `${name} <${email}>`;
}

interface CentralizedTransportResult {
  success: boolean;
  provider: "brevo_https" | "none";
  statusCode?: number;
  errorCategory?:
    | "unconfigured"
    | "invalid_api_key"
    | "unverified_sender"
    | "invalid_recipient"
    | "rate_limited"
    | "timeout"
    | "provider_rejected";
  messageId?: string;
  deliveryResponse?: string;
  error?: string;
}

/**
 * Unified centralized transport used for ALL Streamly emails
 * (subscriptions, renewals, welcome, verification, OTP, password reset, security alerts).
 *
 * Uses Brevo's official HTTPS transactional email API (port 443) exclusively.
 * Never falls back to Gmail SMTP or Resend.
 */
async function sendViaCentralizedTransport(params: {
  fromAddress: string;
  fromName: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  httpsOnly?: boolean;
  attachment?: {
    filename: string;
    content: Buffer;
    contentType: string;
  };
}): Promise<CentralizedTransportResult> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  if (!apiKey) {
    return {
      success: false,
      provider: "none",
      errorCategory: "unconfigured",
      error:
        "Brevo email service is not configured. Please set BREVO_API_KEY and EMAIL_FROM in .env.local.",
    };
  }

  const sender = parseSenderFromEnv(params.fromName);
  const payload: Record<string, unknown> = {
    sender: { name: sender.name, email: sender.email },
    to: [{ email: params.to }],
    subject: params.subject,
    htmlContent: params.html,
  };
  if (params.text) payload.textContent = params.text;
  if (params.attachment) {
    payload.attachment = [
      {
        name: params.attachment.filename,
        content: params.attachment.content.toString("base64"),
      },
    ];
  }

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);

      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "api-key": apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return {
          success: true,
          provider: "brevo_https",
          statusCode: res.status,
          messageId: data?.messageId || undefined,
          deliveryResponse: `HTTP ${res.status} Accepted by Brevo`,
        };
      }

      const rawMsg =
        typeof data?.message === "string"
          ? data.message
          : `Brevo API rejected request (HTTP ${res.status})`;

      // Retry once on transient 5xx server errors
      if (res.status >= 500 && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }

      console.error("[Streamly Email Service] Brevo HTTPS API rejected:", res.status, rawMsg);

      let errorCategory: CentralizedTransportResult["errorCategory"] = "provider_rejected";
      let friendlyMsg = rawMsg;

      if (res.status === 401 || res.status === 403) {
        if (rawMsg.toLowerCase().includes("sender") || rawMsg.toLowerCase().includes("verified")) {
          errorCategory = "unverified_sender";
          friendlyMsg = `Brevo sender address is not verified: ${rawMsg}`;
        } else {
          errorCategory = "invalid_api_key";
          friendlyMsg = `Brevo authentication failed (${res.status}): ${rawMsg}`;
        }
      } else if (res.status === 400 && rawMsg.toLowerCase().includes("email")) {
        errorCategory = "invalid_recipient";
        friendlyMsg = `Invalid email address: ${rawMsg}`;
      } else if (res.status === 429) {
        errorCategory = "rate_limited";
        friendlyMsg = "Brevo rate limit exceeded. Please wait a moment and retry.";
      }

      return {
        success: false,
        provider: "brevo_https",
        statusCode: res.status,
        errorCategory,
        error: friendlyMsg,
      };
    } catch (err) {
      const isTimeout = (err as { name?: string })?.name === "AbortError";
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      console.error("[Streamly Email Service] Brevo HTTPS error:", (err as Error).message);
      return {
        success: false,
        provider: "brevo_https",
        errorCategory: isTimeout ? "timeout" : "provider_rejected",
        error: isTimeout
          ? "Brevo HTTPS API request timed out (port 443). Please retry."
          : (err as Error).message || "Brevo HTTPS request failed.",
      };
    }
  }

  return {
    success: false,
    provider: "brevo_https",
    errorCategory: "provider_rejected",
    error: "Brevo HTTPS email delivery failed.",
  };
}

function getAppBaseUrl(): string {
  if (process.env.STREAMLY_APP_URL) return process.env.STREAMLY_APP_URL;
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return "http://localhost:3000";
}

function formatDate(dateVal?: Date | string | null): string {
  if (!dateVal) return "—";
  try {
    return new Date(dateVal).toLocaleDateString("en-IN", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return String(dateVal);
  }
}

/**
 * Formats a Date to IST date + time (HH:MM:SS) string.
 * Example: "24 Nov 2026, 14:30:45 IST"
 */
function formatISTDateTime(dateVal?: Date | string | null): string {
  if (!dateVal) return "—";
  try {
    const d = new Date(dateVal);
    const datePart = d.toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    const timePart = d.toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    return `${datePart}, ${timePart} IST`;
  } catch {
    return String(dateVal);
  }
}

/**
 * Generates branded Streamly HTML email layout.
 */
function buildHtmlLayout({
  preheader,
  title,
  subtitle,
  badgeText,
  badgeColor = "red",
  contentHtml,
  callToActionUrl,
  callToActionLabel,
}: {
  preheader: string;
  title: string;
  subtitle?: string;
  badgeText?: string;
  badgeColor?: "red" | "emerald" | "amber" | "blue";
  contentHtml: string;
  callToActionUrl?: string;
  callToActionLabel?: string;
}): string {
  const badgeBg =
    badgeColor === "emerald"
      ? "#065f46"
      : badgeColor === "amber"
        ? "#92400e"
        : badgeColor === "blue"
          ? "#1e40af"
          : "#991b1b";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #e4e4e7; }
    .container { max-width: 600px; margin: 0 auto; background-color: #18181b; border: 1px solid #27272a; border-radius: 16px; overflow: hidden; }
    .header { padding: 32px 32px 24px; border-bottom: 1px solid #27272a; text-align: left; }
    .logo { display: inline-flex; align-items: center; font-size: 20px; font-weight: 900; letter-spacing: -0.5px; color: #ffffff; text-decoration: none; }
    .logo-badge { display: inline-block; background-color: #dc2626; color: #ffffff; padding: 2px 8px; border-radius: 6px; font-size: 14px; margin-right: 8px; }
    .content { padding: 32px; }
    .badge { display: inline-block; background-color: ${badgeBg}; color: #ffffff; padding: 4px 12px; border-radius: 9999px; font-size: 11px; font-weight: 700; text-transform: uppercase; margin-bottom: 16px; }
    h1 { font-size: 24px; font-weight: 800; color: #ffffff; margin: 0 0 8px 0; }
    p { font-size: 14px; line-height: 1.6; color: #a1a1aa; margin: 0 0 16px 0; }
    .card { background-color: #27272a; border: 1px solid #3f3f46; border-radius: 12px; padding: 20px; margin: 24px 0; }
    .table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .table td { padding: 8px 0; border-bottom: 1px solid #3f3f46; color: #d4d4d8; }
    .table td.label { color: #a1a1aa; width: 45%; }
    .table td.value { font-weight: 600; text-align: right; color: #ffffff; }
    .table tr:last-child td { border-bottom: none; }
    .btn { display: inline-block; background-color: #dc2626; color: #ffffff; padding: 12px 28px; border-radius: 10px; font-size: 13px; font-weight: 700; text-decoration: none; margin-top: 16px; text-align: center; }
    .footer { padding: 24px 32px; background-color: #09090b; border-top: 1px solid #27272a; text-align: center; font-size: 12px; color: #71717a; }
    .footer a { color: #dc2626; text-decoration: none; }
  </style>
</head>
<body>
  <div style="display:none;font-size:1px;color:#333;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">
    ${preheader}
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding: 24px 12px;">
    <tr>
      <td align="center">
        <div class="container">
          <div class="header">
            <div class="logo">
              <span class="logo-badge">▶</span> STREAMLY
            </div>
          </div>
          <div class="content">
            ${badgeText ? `<span class="badge">${badgeText}</span>` : ""}
            <h1>${title}</h1>
            ${subtitle ? `<p style="font-size: 15px; color: #d4d4d8;">${subtitle}</p>` : ""}
            ${contentHtml}
            ${callToActionUrl && callToActionLabel
      ? `<div style="text-align: center; margin: 28px 0 12px;">
                    <a href="${callToActionUrl}" class="btn" target="_blank">${callToActionLabel}</a>
                   </div>`
      : ""
    }
          </div>
          <div class="footer">
            <p style="margin-bottom: 6px;">Streamly Technologies India Pvt. Ltd. • DLF Cyber City,annanagar,TamilNadu</p>
            <p style="margin-bottom: 0;">Need assistance? Contact our team at <a href="mailto:billing@streamly.io">billing@streamly.io</a></p>
          </div>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Base email dispatcher that enforces:
 * 1. Idempotency (skips if eventKey was already sent).
 * 2. Audit logging in `subscriptionEmailLogs`.
 * 3. Accurate status tracking (no simulated deliveries).
 */
async function dispatchSubscriptionEmail({
  userId,
  recipientEmail,
  emailType,
  subject,
  eventKey,
  html,
  invoiceNumber,
  amount,
  currency = "INR",
  plan,
  pdfAttachment,
}: {
  userId: string;
  recipientEmail: string;
  emailType: SubscriptionNotificationType;
  subject: string;
  eventKey: string;
  html: string;
  invoiceNumber?: string | null;
  amount?: number | null;
  currency?: string | null;
  plan?: SubscriptionPlan | null;
  /** Optional PDF buffer to attach as the tax invoice */
  pdfAttachment?: Buffer | null;
}): Promise<EmailSendResult> {
  const db = await getDatabase();
  const now = new Date();

  // 1. Check if an email for this exact event was already sent
  const existingSent = await db
    .collection<SubscriptionEmailLogDocument>("subscriptionEmailLogs")
    .findOne({ eventKey, status: "sent" });

  if (existingSent) {
    return {
      success: true,
      status: "sent",
      eventKey,
      reason: "Email already dispatched (idempotent skip).",
    };
  }

  // 2. Check SMTP configuration
  if (!isSmtpConfigured()) {
    console.info(
      `[Streamly Email Service] SMTP provider not configured in .env.local. Email event [${emailType}] recorded with status 'unconfigured' for ${recipientEmail}.`
    );

    await db.collection<SubscriptionEmailLogDocument>("subscriptionEmailLogs").updateOne(
      { eventKey },
      {
        $set: {
          userId,
          recipientEmail,
          emailType,
          subject,
          status: "unconfigured",
          invoiceNumber: invoiceNumber || null,
          amount: amount ?? null,
          currency: currency || "INR",
          plan: plan || null,
          errorDetails: "SMTP provider credentials (SMTP_HOST, SMTP_USER, SMTP_PASS) not configured in .env.local.",
          createdAt: now,
        },
      },
      { upsert: true }
    );

    return {
      success: false,
      status: "unconfigured",
      eventKey,
      reason: "SMTP provider credentials not configured in environment.",
    };
  }

  // 3. Dispatch via Centralized Transport
  if (!isSmtpConfigured()) {
    return {
      success: false,
      status: "unconfigured",
      eventKey,
      reason: "Email provider credentials not configured.",
    };
  }

  const fromAddress = resolveFromAddress("Streamly Billing");

  const transportResult = await sendViaCentralizedTransport({
    fromAddress,
    fromName: "Streamly Billing",
    to: recipientEmail,
    subject,
    html,
    attachment: pdfAttachment
      ? {
          filename: invoiceNumber
            ? `Streamly-Invoice-${invoiceNumber}.pdf`
            : "Streamly-Invoice.pdf",
          content: pdfAttachment,
          contentType: "application/pdf",
        }
      : undefined,
  });

  if (transportResult.success) {
    // Record accepted delivery with messageId and response details
    await db.collection<SubscriptionEmailLogDocument>("subscriptionEmailLogs").updateOne(
      { eventKey },
      {
        $set: {
          userId,
          recipientEmail,
          emailType,
          subject,
          status: "sent",
          invoiceNumber: invoiceNumber || null,
          amount: amount ?? null,
          currency: currency || "INR",
          plan: plan || null,
          messageId: transportResult.messageId || null,
          deliveryResponse: transportResult.deliveryResponse || null,
          sentAt: new Date(),
          createdAt: now,
        },
      },
      { upsert: true }
    );

    return {
      success: true,
      status: "sent",
      eventKey,
    };
  }

  const errorDetails = transportResult.error || "Unknown email delivery error.";
  console.error(`[Streamly Email Service] Failed to send email to ${recipientEmail}:`, errorDetails);

  await db.collection<SubscriptionEmailLogDocument>("subscriptionEmailLogs").updateOne(
    { eventKey },
    {
      $set: {
        userId,
        recipientEmail,
        emailType,
        subject,
        status: "failed",
        invoiceNumber: invoiceNumber || null,
        amount: amount ?? null,
        currency: currency || "INR",
        plan: plan || null,
        errorDetails,
        createdAt: now,
      },
    },
    { upsert: true }
  );

  return {
    success: false,
    status: "failed",
    eventKey,
    reason: errorDetails,
  };
}

/**
 * 1. Activation Confirmation Email
 * Sent after verified subscription purchase with complete invoice breakdown.
 */
export async function sendSubscriptionActivationEmail(
  details: SubscriptionEmailDetails
): Promise<EmailSendResult> {
  const eventKey = `${details.userId}_activation_${details.invoiceNumber || details.razorpayPaymentId || Date.now()}`;
  const appUrl = getAppBaseUrl();
  const name = details.customerName || "Streamly Member";
  const paymentTimestampIST = formatISTDateTime(details.paidAt || new Date());

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>Thank you for subscribing to <strong>Streamly ${details.planName}</strong>! Your payment has been verified, and all premium features and elevated daily download limits are now active.</p>

    <div class="card">
      <div style="font-weight: 800; font-size: 14px; margin-bottom: 12px; color: #ffffff;">Subscription Receipt & Order Summary</div>
      <table class="table">
        <tr>
          <td class="label">Plan:</td>
          <td class="value">Streamly ${details.planName}</td>
        </tr>
        <tr>
          <td class="label">Billing Cycle:</td>
          <td class="value" style="text-transform: capitalize;">${details.billingPeriod || "Monthly"}</td>
        </tr>
        <tr>
          <td class="label">Amount Paid:</td>
          <td class="value">₹${details.amount} ${details.currency || "INR"} (incl. 18% GST)</td>
        </tr>
        <tr>
          <td class="label">Payment Date & Time (IST):</td>
          <td class="value">${paymentTimestampIST}</td>
        </tr>
        <tr>
          <td class="label">Tax Invoice:</td>
          <td class="value" style="font-family: monospace;">${details.invoiceNumber || "—"}</td>
        </tr>
        <tr>
          <td class="label">Razorpay Payment ID:</td>
          <td class="value" style="font-family: monospace;">${details.razorpayPaymentId || "—"}</td>
        </tr>
        <tr>
          <td class="label">Razorpay Order ID:</td>
          <td class="value" style="font-family: monospace;">${details.razorpayOrderId || "—"}</td>
        </tr>
        <tr>
          <td class="label">Start Date:</td>
          <td class="value">${formatDate(details.startDate)}</td>
        </tr>
        <tr>
          <td class="label">Validity Expiry Date:</td>
          <td class="value">${formatDate(details.expiryDate)}</td>
        </tr>
        <tr>
          <td class="label">Auto-Renewal:</td>
          <td class="value">${details.autoRenew ? "Enabled" : "Manual Renewal"}</td>
        </tr>
      </table>
    </div>
    <p>Your official GST tax invoice is attached to this email as a PDF. You can also view and print it at any time from your account dashboard.</p>
  `;

  const html = buildHtmlLayout({
    preheader: `Payment verified for Streamly ${details.planName}. Invoice: ${details.invoiceNumber}`,
    title: `Welcome to Streamly ${details.planName}`,
    subtitle: `Your subscription has been activated successfully.`,
    badgeText: "Payment Verified • Official Tax Invoice",
    badgeColor: "emerald",
    contentHtml,
    callToActionUrl: `${appUrl}/subscription`,
    callToActionLabel: "Open Subscription Dashboard",
  });

  // Generate PDF invoice and attach it
  let pdfBuffer: Buffer | null = null;
  if (details.invoiceNumber) {
    try {
      const { generateInvoicePdf } = await import("./invoice-pdf");
      pdfBuffer = await generateInvoicePdf({
        invoiceNumber: details.invoiceNumber,
        paidAt: details.paidAt ? new Date(details.paidAt) : new Date(),
        plan: details.plan,
        planName: details.planName,
        billingPeriod: details.billingPeriod || "monthly",
        amount: details.amount,
        currency: details.currency || "INR",
        razorpayOrderId: details.razorpayOrderId,
        razorpayPaymentId: details.razorpayPaymentId,
        startDate: details.startDate ? new Date(details.startDate) : null,
        expiryDate: details.expiryDate ? new Date(details.expiryDate) : null,
        customerName: details.customerName,
        customerEmail: details.customerEmail,
        customerUid: details.customerUid,
        autoRenew: details.autoRenew,
      });
    } catch (pdfErr) {
      console.error("[Streamly Email] PDF generation failed (email will still send):", pdfErr);
    }
  }

  return dispatchSubscriptionEmail({
    userId: details.userId,
    recipientEmail: details.customerEmail,
    emailType: "activation",
    subject: `Subscription Confirmed: Streamly ${details.planName} (${details.invoiceNumber || "Invoice"})`,
    eventKey,
    html,
    invoiceNumber: details.invoiceNumber,
    amount: details.amount,
    currency: details.currency,
    plan: details.plan,
    pdfAttachment: pdfBuffer,
  });
}

/**
 * 2. Renewal Success Email
 * Sent after a successful subscription renewal extends validity.
 */
export async function sendSubscriptionRenewalSuccessEmail(
  details: SubscriptionEmailDetails
): Promise<EmailSendResult> {
  const eventKey = `${details.userId}_renewal_${details.invoiceNumber || Date.now()}`;
  const appUrl = getAppBaseUrl();
  const name = details.customerName || "Streamly Member";
  const paymentTimestampIST = formatISTDateTime(details.paidAt || new Date());

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>Great news! Your <strong>Streamly ${details.planName}</strong> subscription has been successfully renewed. Your validity has been extended.</p>

    <div class="card">
      <div style="font-weight: 800; font-size: 14px; margin-bottom: 12px; color: #ffffff;">Renewal Details</div>
      <table class="table">
        <tr>
          <td class="label">Plan:</td>
          <td class="value">Streamly ${details.planName}</td>
        </tr>
        <tr>
          <td class="label">Amount Paid:</td>
          <td class="value">₹${details.amount} ${details.currency || "INR"}</td>
        </tr>
        <tr>
          <td class="label">Payment Date & Time (IST):</td>
          <td class="value">${paymentTimestampIST}</td>
        </tr>
        <tr>
          <td class="label">New Expiry Date:</td>
          <td class="value">${formatDate(details.expiryDate)}</td>
        </tr>
        <tr>
          <td class="label">Invoice Number:</td>
          <td class="value" style="font-family: monospace;">${details.invoiceNumber || "—"}</td>
        </tr>
        <tr>
          <td class="label">Payment ID:</td>
          <td class="value" style="font-family: monospace;">${details.razorpayPaymentId || "—"}</td>
        </tr>
      </table>
    </div>
    <p>Your official GST tax invoice is attached to this email as a PDF.</p>
  `;

  const html = buildHtmlLayout({
    preheader: `Your Streamly ${details.planName} subscription renewal succeeded.`,
    title: `Subscription Renewed Successfully`,
    subtitle: `Your validity is extended through ${formatDate(details.expiryDate)}.`,
    badgeText: "Renewal Verified",
    badgeColor: "emerald",
    contentHtml,
    callToActionUrl: `${appUrl}/subscription`,
    callToActionLabel: "View Subscription & Invoices",
  });

  // Generate PDF invoice and attach it
  let pdfBuffer: Buffer | null = null;
  if (details.invoiceNumber) {
    try {
      const { generateInvoicePdf } = await import("./invoice-pdf");
      pdfBuffer = await generateInvoicePdf({
        invoiceNumber: details.invoiceNumber,
        paidAt: details.paidAt ? new Date(details.paidAt) : new Date(),
        plan: details.plan,
        planName: details.planName,
        billingPeriod: details.billingPeriod || "monthly",
        amount: details.amount,
        currency: details.currency || "INR",
        razorpayOrderId: details.razorpayOrderId,
        razorpayPaymentId: details.razorpayPaymentId,
        startDate: details.startDate ? new Date(details.startDate) : null,
        expiryDate: details.expiryDate ? new Date(details.expiryDate) : null,
        customerName: details.customerName,
        customerEmail: details.customerEmail,
        customerUid: details.customerUid,
        autoRenew: details.autoRenew,
      });
    } catch (pdfErr) {
      console.error("[Streamly Email] PDF generation failed (email will still send):", pdfErr);
    }
  }

  return dispatchSubscriptionEmail({
    userId: details.userId,
    recipientEmail: details.customerEmail,
    emailType: "renewal_success",
    subject: `Subscription Renewed: Streamly ${details.planName}`,
    eventKey,
    html,
    invoiceNumber: details.invoiceNumber,
    amount: details.amount,
    currency: details.currency,
    plan: details.plan,
    pdfAttachment: pdfBuffer,
  });
}

/**
 * 3. Upcoming Expiry Warning Email
 * Sent 3 days before subscription validity ends.
 */
export async function sendSubscriptionUpcomingExpiryEmail(
  details: SubscriptionEmailDetails
): Promise<EmailSendResult> {
  const expiryStr = details.expiryDate ? new Date(details.expiryDate).toISOString().slice(0, 10) : "date";
  const eventKey = `${details.userId}_upcoming_${expiryStr}`;
  const appUrl = getAppBaseUrl();
  const name = details.customerName || "Streamly Member";

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>This is a friendly reminder that your <strong>Streamly ${details.planName}</strong> subscription will expire on <strong>${formatDate(details.expiryDate)}</strong>.</p>
    <p>${details.autoRenew
      ? "Auto-renewal is enabled. Your payment will be processed automatically."
      : "Auto-renewal is currently disabled. To prevent interruption to your 4K streaming, ad-free playback, and daily download quotas, you can renew directly from your dashboard."
    }</p>

    <div class="card">
      <table class="table">
        <tr>
          <td class="label">Current Plan:</td>
          <td class="value">Streamly ${details.planName}</td>
        </tr>
        <tr>
          <td class="label">Expiry Date:</td>
          <td class="value" style="color: #f59e0b;">${formatDate(details.expiryDate)}</td>
        </tr>
        <tr>
          <td class="label">Auto-Renewal:</td>
          <td class="value">${details.autoRenew ? "Enabled" : "Manual Renewal Required"}</td>
        </tr>
      </table>
    </div>
  `;

  const html = buildHtmlLayout({
    preheader: `Your Streamly ${details.planName} subscription expires on ${formatDate(details.expiryDate)}.`,
    title: `Your Subscription Expires Soon`,
    subtitle: `Expiring on ${formatDate(details.expiryDate)}`,
    badgeText: "Upcoming Expiry",
    badgeColor: "amber",
    contentHtml,
    callToActionUrl: `${appUrl}/subscription`,
    callToActionLabel: "Renew Membership",
  });

  return dispatchSubscriptionEmail({
    userId: details.userId,
    recipientEmail: details.customerEmail,
    emailType: "upcoming_expiry",
    subject: `Reminder: Your Streamly ${details.planName} Subscription Expires Soon`,
    eventKey,
    html,
    amount: details.amount,
    currency: details.currency,
    plan: details.plan,
  });
}

/**
 * 4. Cancellation Confirmation Email
 * Sent when a user turns off recurring auto-renewal.
 */
export async function sendSubscriptionCancellationEmail(
  details: SubscriptionEmailDetails
): Promise<EmailSendResult> {
  const expiryStr = details.expiryDate ? new Date(details.expiryDate).toISOString().slice(0, 10) : "date";
  const eventKey = `${details.userId}_cancellation_${expiryStr}`;
  const appUrl = getAppBaseUrl();
  const name = details.customerName || "Streamly Member";

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>We've received your request to disable automatic renewal for your <strong>Streamly ${details.planName}</strong> subscription.</p>
    <p><strong>You won't lose your privileges now!</strong> You continue to have full access to your ${details.planName} features, 4K quality, and daily download quota until <strong>${formatDate(details.expiryDate)}</strong>.</p>
    <p>No further charges will be made. If you ever change your mind, you can re-enable auto-renewal or renew manually at any time.</p>
  `;

  const html = buildHtmlLayout({
    preheader: `Auto-renewal disabled for Streamly ${details.planName}. Benefits active until ${formatDate(details.expiryDate)}.`,
    title: `Auto-Renewal Cancelled`,
    subtitle: `Active benefits remain available until ${formatDate(details.expiryDate)}.`,
    badgeText: "Auto-Renewal Off",
    badgeColor: "blue",
    contentHtml,
    callToActionUrl: `${appUrl}/subscription`,
    callToActionLabel: "Open Subscription Settings",
  });

  return dispatchSubscriptionEmail({
    userId: details.userId,
    recipientEmail: details.customerEmail,
    emailType: "cancellation",
    subject: `Streamly Auto-Renewal Cancelled`,
    eventKey,
    html,
    plan: details.plan,
  });
}

/**
 * 5. Expiry & Downgrade to Free Email
 * Sent when a subscription expires and the user account transitions to Free.
 */
export async function sendSubscriptionExpiryDowngradeEmail(
  details: SubscriptionEmailDetails
): Promise<EmailSendResult> {
  const expiryStr = details.expiryDate ? new Date(details.expiryDate).toISOString().slice(0, 10) : "date";
  const eventKey = `${details.userId}_expired_${expiryStr}`;
  const appUrl = getAppBaseUrl();
  const name = details.customerName || "Streamly Member";

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>Your <strong>Streamly ${details.planName}</strong> subscription expired on ${formatDate(details.expiryDate)}. Your membership has automatically transitioned to the <strong>Free</strong> tier.</p>
    
    <div class="card" style="border-color: #059669; background-color: #064e3b15;">
      <p style="color: #34d399; font-weight: 700; margin-bottom: 6px;">✓ Your Data is 100% Safe</p>
      <p style="margin: 0; font-size: 13px; color: #a7f3d0;">
        All your uploaded videos, channel subscriptions, saved playlists, watch history, downloaded content records, and comments are completely preserved.
      </p>
    </div>

    <p>Your daily download limit has been reset to 1 download per day, and streaming is set to standard 720p HD. You can upgrade anytime to restore premium privileges.</p>
  `;

  const html = buildHtmlLayout({
    preheader: `Streamly subscription expired. Your account has transitioned to the Free tier.`,
    title: `Subscription Expired`,
    subtitle: `Account transitioned to Free tier • All your user data is preserved.`,
    badgeText: "Transitioned to Free",
    badgeColor: "amber",
    contentHtml,
    callToActionUrl: `${appUrl}/subscription/plans`,
    callToActionLabel: "Compare & Reactivate Plans",
  });

  return dispatchSubscriptionEmail({
    userId: details.userId,
    recipientEmail: details.customerEmail,
    emailType: "expiry_downgrade",
    subject: `Streamly Subscription Expired — Account Transitioned to Free Tier`,
    eventKey,
    html,
    plan: details.plan,
  });
}

/**
 * Retrieves audit email logs for a specific user to confirm delivery status.
 */
export async function getUserSubscriptionEmailLogs(
  userId: string
): Promise<SubscriptionEmailLogDocument[]> {
  const db = await getDatabase();
  return db
    .collection<SubscriptionEmailLogDocument>("subscriptionEmailLogs")
    .find({ userId })
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();
}

export interface SecurityOtpEmailParams {
  recipientEmail: string;
  recipientName?: string | null;
  otpCode: string;
  expiresMinutes: number;
  deviceSummary: string;
  locationSummary: string;
  ipSummary: string;
  timestampIst: string;
}

async function dispatchAuthEmail(params: {
  userId: string;
  recipientEmail: string;
  emailType: AuthEmailType;
  subject: string;
  eventKey: string;
  fromLabel: string;
  html: string;
  text?: string;
  idempotent?: boolean;
}): Promise<{
  success: boolean;
  status: "accepted_by_provider" | "failed" | "unconfigured";
  messageId?: string;
  error?: string;
}> {
  const db = await getDatabase();
  const now = new Date();
  const logsCol = db.collection<AuthEmailLogDocument>("authEmailLogs");

  if (params.idempotent) {
    const existing = await logsCol.findOne({
      eventKey: params.eventKey,
      status: "accepted_by_provider",
    });
    if (existing) {
      return {
        success: true,
        status: "accepted_by_provider",
        messageId: existing.messageId || undefined,
      };
    }
  }

  if (!isSmtpConfigured()) {
    await logsCol.updateOne(
      { eventKey: params.eventKey },
      {
        $set: {
          userId: params.userId,
          recipientEmail: params.recipientEmail,
          emailType: params.emailType,
          subject: params.subject,
          provider: "none",
          status: "unconfigured",
          errorDetails: "No email provider configured in .env.local",
          createdAt: now,
        },
      },
      { upsert: true }
    );
    return {
      success: false,
      status: "unconfigured",
      error: "Email delivery service is not configured on the server.",
    };
  }

  const result = await sendViaCentralizedTransport({
    fromAddress: resolveFromAddress(params.fromLabel),
    fromName: params.fromLabel,
    to: params.recipientEmail,
    subject: params.subject,
    html: params.html,
    text: params.text,
  });

  if (result.success) {
    await logsCol.updateOne(
      { eventKey: params.eventKey },
      {
        $set: {
          userId: params.userId,
          recipientEmail: params.recipientEmail,
          emailType: params.emailType,
          subject: params.subject,
          provider: result.provider,
          status: "accepted_by_provider",
          messageId: result.messageId || null,
          deliveryResponse: result.deliveryResponse || null,
          createdAt: now,
        },
      },
      { upsert: true }
    );
    return {
      success: true,
      status: "accepted_by_provider",
      messageId: result.messageId,
    };
  }

  await logsCol.updateOne(
    { eventKey: params.eventKey },
    {
      $set: {
        userId: params.userId,
        recipientEmail: params.recipientEmail,
        emailType: params.emailType,
        subject: params.subject,
        provider: result.provider,
        status: "failed",
        errorDetails: result.error || "Delivery failed",
        createdAt: now,
      },
    },
    { upsert: true }
  );

  return {
    success: false,
    status: "failed",
    error: result.error || "Failed to deliver email.",
  };
}

/**
 * Sends a 6-digit login verification OTP via the centralized Streamly email transport.
 * Never simulates success if delivery fails.
 */
export async function sendSecurityOtpEmail(
  params: SecurityOtpEmailParams
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const name = params.recipientName?.trim() || "Streamly User";
  const appUrl = getAppBaseUrl();

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>We noticed a sign-in attempt to your Streamly account from a new or unrecognized device/location. Enter the 6-digit verification code below to complete your sign-in:</p>
    
    <div style="margin: 22px 0; padding: 18px; border-radius: 10px; background-color: #18181b; border: 1px solid #3f3f46; text-align: center;">
      <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #a1a1aa; margin-bottom: 8px;">Verification Code</div>
      <div style="font-family: monospace; font-size: 32px; font-weight: 800; letter-spacing: 0.28em; color: #ffffff;">${params.otpCode}</div>
      <div style="font-size: 12px; color: #f87171; margin-top: 8px;">Expires in ${params.expiresMinutes} minutes</div>
    </div>

    <div class="card">
      <div class="row">
        <span class="label">Device / Browser:</span>
        <span class="value">${params.deviceSummary}</span>
      </div>
      <div class="row">
        <span class="label">Approximate Location:</span>
        <span class="value">${params.locationSummary}</span>
      </div>
      <div class="row">
        <span class="label">IP Address:</span>
        <span class="value">${params.ipSummary}</span>
      </div>
      <div class="row">
        <span class="label">Time (IST):</span>
        <span class="value">${params.timestampIst}</span>
      </div>
    </div>

    <p style="font-size: 13px; color: #a1a1aa;">
      If you did not attempt to sign in, do not share this code with anyone and review your active sessions in Account Security immediately.
    </p>
  `;

  const html = buildHtmlLayout({
    preheader: `Your Streamly verification code is ${params.otpCode} (valid for ${params.expiresMinutes} minutes).`,
    title: "Verify Your Sign-In",
    subtitle: "Unrecognized login protection • Do not share this code.",
    badgeText: "Security Verification",
    badgeColor: "blue",
    contentHtml,
    callToActionUrl: `${appUrl}/settings/security`,
    callToActionLabel: "Open Account Security",
  });

  const result = await sendViaCentralizedTransport({
    fromAddress: resolveFromAddress("Streamly Security"),
    fromName: "Streamly Security",
    to: params.recipientEmail,
    subject: `${params.otpCode} is your Streamly verification code`,
    html,
    httpsOnly: true,
    text: `Hi ${name},\n\nYour Streamly 6-digit verification code is: ${params.otpCode}\nThis code expires in ${params.expiresMinutes} minutes.\n\nDevice: ${params.deviceSummary}\nLocation: ${params.locationSummary}\nIP: ${params.ipSummary}\nTime: ${params.timestampIst}\n\nIf you did not request this, please review your Account Security settings.`,
  });

  return {
    success: result.success,
    messageId: result.messageId,
    error: result.error,
  };
}

/**
 * Sends a branded Welcome Email once for a newly registered user (Email/Password or new Google account).
 */
export async function sendWelcomeEmail(params: {
  userId: string;
  recipientEmail: string;
  recipientName?: string | null;
  authProvider: "password" | "google.com";
}): Promise<{ success: boolean; error?: string }> {
  const name = params.recipientName?.trim() || "Streamly Creator";
  const appUrl = getAppBaseUrl();

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>Welcome to <strong>STREAMLY</strong>! Your account has been created using ${
      params.authProvider === "google.com" ? "Google Sign-In" : "Email & Password"
    }.</p>
    <div class="card">
      <div class="row">
        <span class="label">Account Email:</span>
        <span class="value">${params.recipientEmail}</span>
      </div>
      <div class="row">
        <span class="label">Security Protection:</span>
        <span class="value">Device Trust &amp; Email OTP Enabled</span>
      </div>
    </div>
    <p>You can watch videos, manage playlists, customize your smart Light/Dark theme, and review your account security anytime.</p>
  `;

  const html = buildHtmlLayout({
    preheader: `Welcome to Streamly, ${name}!`,
    title: "Welcome to STREAMLY",
    subtitle: "Watch. Create. Share.",
    badgeText: "Account Created",
    badgeColor: "emerald",
    contentHtml,
    callToActionUrl: appUrl,
    callToActionLabel: "Start Exploring Streamly",
  });

  const res = await dispatchAuthEmail({
    userId: params.userId,
    recipientEmail: params.recipientEmail,
    emailType: "welcome",
    subject: "Welcome to STREAMLY — Your Account is Ready",
    eventKey: `welcome_${params.userId}`,
    fromLabel: "Streamly",
    html,
    text: `Hi ${name},\n\nWelcome to STREAMLY! Your account (${params.recipientEmail}) is ready.\n\nVisit ${appUrl} to start exploring.`,
    idempotent: true,
  });

  return { success: res.success, error: res.error };
}

/**
 * Sends a genuine email verification link generated by Firebase Admin via the centralized email service.
 */
export async function sendEmailVerificationEmail(params: {
  userId: string;
  recipientEmail: string;
  recipientName?: string | null;
  verificationLink: string;
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const name = params.recipientName?.trim() || "Streamly User";

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>Please verify your email address (<strong>${params.recipientEmail}</strong>) to activate full access to your Streamly account.</p>
    <p style="font-size: 13px; color: #a1a1aa;">Click the button below to confirm your email ownership. If you did not create a Streamly account, you can safely ignore this message.</p>
  `;

  const html = buildHtmlLayout({
    preheader: "Verify your Streamly email address to activate your account.",
    title: "Verify Your Email Address",
    subtitle: "Email ownership confirmation required before full access.",
    badgeText: "Email Verification",
    badgeColor: "blue",
    contentHtml,
    callToActionUrl: params.verificationLink,
    callToActionLabel: "Verify Email Address",
  });

  const res = await dispatchAuthEmail({
    userId: params.userId,
    recipientEmail: params.recipientEmail,
    emailType: "email_verification",
    subject: "Verify your email address for STREAMLY",
    eventKey: `verify_${params.userId}_${Date.now()}`,
    fromLabel: "Streamly Security",
    html,
    text: `Hi ${name},\n\nVerify your Streamly email address by opening this link:\n${params.verificationLink}\n\nIf you did not create an account, you can ignore this email.`,
    idempotent: false,
  });

  return { success: res.success, messageId: res.messageId, error: res.error };
}

/**
 * Sends a genuine password-reset email generated by Firebase Admin via the centralized email service.
 */
export async function sendPasswordResetEmailCustom(params: {
  userId: string;
  recipientEmail: string;
  recipientName?: string | null;
  resetLink: string;
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const name = params.recipientName?.trim() || "Streamly User";

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>We received a request to reset the password for your Streamly account (<strong>${params.recipientEmail}</strong>).</p>
    <p>Click the button below to choose a new password. This link is single-use and expires automatically.</p>
    <p style="font-size: 13px; color: #a1a1aa;">If you did not request a password reset, no changes have been made to your account.</p>
  `;

  const html = buildHtmlLayout({
    preheader: "Reset your Streamly account password.",
    title: "Reset Your Password",
    subtitle: "Single-use password recovery link",
    badgeText: "Password Recovery",
    badgeColor: "amber",
    contentHtml,
    callToActionUrl: params.resetLink,
    callToActionLabel: "Reset Password",
  });

  const res = await dispatchAuthEmail({
    userId: params.userId,
    recipientEmail: params.recipientEmail,
    emailType: "password_reset",
    subject: "Reset your STREAMLY password",
    eventKey: `reset_${params.userId}_${Date.now()}`,
    fromLabel: "Streamly Security",
    html,
    text: `Hi ${name},\n\nReset your Streamly password using this link:\n${params.resetLink}\n\nIf you did not request this, you can safely ignore this email.`,
    idempotent: false,
  });

  return { success: res.success, messageId: res.messageId, error: res.error };
}

/**
 * Sends a security alert email (e.g., new trusted device added or session revoked).
 */
export async function sendSecurityNotification(params: {
  userId: string;
  recipientEmail: string;
  recipientName?: string | null;
  title: string;
  message: string;
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const name = params.recipientName?.trim() || "Streamly User";
  const appUrl = getAppBaseUrl();

  const contentHtml = `
    <p>Hi ${name},</p>
    <p>${params.message}</p>
    <p style="font-size: 13px; color: #a1a1aa;">If you did not perform this action, review your active sessions in Account Security immediately.</p>
  `;

  const html = buildHtmlLayout({
    preheader: params.title,
    title: params.title,
    subtitle: "Streamly Account Security Notification",
    badgeText: "Security Alert",
    badgeColor: "amber",
    contentHtml,
    callToActionUrl: `${appUrl}/settings/security`,
    callToActionLabel: "Review Account Security",
  });

  const res = await dispatchAuthEmail({
    userId: params.userId,
    recipientEmail: params.recipientEmail,
    emailType: "security_alert",
    subject: `Streamly Security Alert: ${params.title}`,
    eventKey: `sec_alert_${params.userId}_${Date.now()}`,
    fromLabel: "Streamly Security",
    html,
    text: `Hi ${name},\n\n${params.title}\n${params.message}\n\nReview your Account Security: ${appUrl}/settings/security`,
    idempotent: false,
  });

  return { success: res.success, messageId: res.messageId, error: res.error };
}

// Part 11 named exports for centralized email service consistency
export const sendEmailVerification = sendEmailVerificationEmail;
export const sendLoginOtp = sendSecurityOtpEmail;
export const sendPasswordReset = sendPasswordResetEmailCustom;

