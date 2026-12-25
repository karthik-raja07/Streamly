/**
 * STREAMLY PDF INVOICE GENERATOR
 *
 * Generates an official GST tax invoice as a PDF Buffer using pdfkit.
 * Called server-side only, never exposed to the client.
 *
 * Returns a Buffer suitable for nodemailer attachment.
 */

import PDFDocument from "pdfkit";
import { calculateGstBreakdown } from "./subscription";

export interface InvoicePdfData {
  invoiceNumber: string;
  /** Verified payment timestamp (the actual paidAt from DB, NOT generation time) */
  paidAt: Date;
  plan: string;
  planName: string;
  billingPeriod: string;
  amount: number;
  currency: string;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  startDate?: Date | null;
  expiryDate?: Date | null;
  customerName?: string | null;
  customerEmail?: string | null;
  customerUid?: string | null;
  autoRenew?: boolean;
}

/** Formats a Date to IST date string: "24 Nov 2026" */
function toISTDateStr(date: Date): string {
  return date.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * Formats a Date to IST date + time string with seconds: "24 Nov 2026, 14:30:45 IST"
 */
function toISTDateTimeStr(date: Date): string {
  const datePart = date.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timePart = date.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return `${datePart}, ${timePart} IST`;
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * Generates a Streamly GST tax invoice PDF and returns it as a Buffer.
 * Uses the actual verified paidAt timestamp in IST for the payment date/time.
 */
export function generateInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const gst = calculateGstBreakdown(data.amount);

    const doc = new PDFDocument({
      size: "A4",
      margin: 0,
      info: {
        Title: `Streamly Tax Invoice ${data.invoiceNumber}`,
        Author: "Streamly Technologies India Pvt. Ltd.",
        Subject: `Subscription Invoice - ${data.planName}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const W = 595.28; // A4 width in points
    const MARGIN = 40;
    const contentWidth = W - MARGIN * 2;

    // ─────────────────────────── HEADER BAND ───────────────────────────
    doc.rect(0, 0, W, 90).fill("#18181b");

    // Logo play button
    doc.circle(MARGIN + 18, 45, 14).fillAndStroke("#dc2626", "#dc2626");
    doc
      .polygon([MARGIN + 13, 38], [MARGIN + 13, 52], [MARGIN + 27, 45])
      .fill("#ffffff");

    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(22)
      .text("STREAMLY", MARGIN + 38, 34);

    doc
      .fillColor("#a1a1aa")
      .font("Helvetica")
      .fontSize(9)
      .text("Streamly Technologies India Pvt. Ltd.", MARGIN + 38, 59);

    // PAID badge (top-right)
    const badgeX = W - MARGIN - 60;
    doc.rect(badgeX, 30, 60, 22).fill("#065f46");
    doc
      .fillColor("#34d399")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text("PAID", badgeX, 36, { width: 60, align: "center" });

    // ─────────────────────────── INVOICE TITLE SECTION ───────────────────────────
    let y = 108;
    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(18)
      .text("TAX INVOICE", W - MARGIN - 160, y, { width: 160, align: "right" });

    doc
      .fillColor("#dc2626")
      .font("Helvetica-Bold")
      .fontSize(11)
      .text(data.invoiceNumber, W - MARGIN - 160, y + 24, {
        width: 160,
        align: "right",
      });

    doc
      .fillColor("#71717a")
      .font("Helvetica")
      .fontSize(9)
      .text(`Date: ${toISTDateStr(data.paidAt)}`, W - MARGIN - 160, y + 40, {
        width: 160,
        align: "right",
      });

    // Seller info (left side, same y band)
    doc
      .fillColor("#27272a")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text("BILLED FROM", MARGIN, y);

    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(11).text(
      "Streamly Technologies India Pvt. Ltd.",
      MARGIN,
      y + 15
    );

    doc
      .fillColor("#a1a1aa")
      .font("Helvetica")
      .fontSize(9)
      .text(
        "DLF Cyber City, Tower 10, Annanagar\nTamilNAdu - 600057, India\nGSTIN: 06AABCS1429B1Z8\nSAC Code: 998439 (Streaming Media Services)\nSupport: billing@streamly.io",
        MARGIN,
        y + 28,
        { lineGap: 2 }
      );

    // ─────────────────────────── DIVIDER ───────────────────────────
    y = 215;
    doc.rect(MARGIN, y, contentWidth, 0.5).fill("#27272a");

    // ─────────────────────────── BILLED TO / PAYMENT GATEWAY ───────────────────────────
    y = 228;
    doc.fillColor("#27272a").font("Helvetica-Bold").fontSize(8).text("BILLED TO", MARGIN, y);
    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(11)
      .text(data.customerName || "Streamly Member", MARGIN, y + 12);

    doc
      .fillColor("#a1a1aa")
      .font("Helvetica")
      .fontSize(9)
      .text(data.customerEmail || "", MARGIN, y + 27);

    if (data.customerUid) {
      doc
        .fillColor("#52525b")
        .font("Helvetica")
        .fontSize(8)
        .text(`User UID: ${data.customerUid}`, MARGIN, y + 40);
    }

    // Payment gateway info (right)
    doc
      .fillColor("#27272a")
      .font("Helvetica-Bold")
      .fontSize(8)
      .text("PAYMENT GATEWAY", W - MARGIN - 200, y, { width: 200, align: "right" });

    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text("Razorpay", W - MARGIN - 200, y + 12, { width: 200, align: "right" });

    if (data.razorpayPaymentId) {
      doc
        .fillColor("#a1a1aa")
        .font("Helvetica")
        .fontSize(8)
        .text(`Pay ID: ${data.razorpayPaymentId}`, W - MARGIN - 200, y + 26, {
          width: 200,
          align: "right",
        });
    }
    if (data.razorpayOrderId) {
      doc
        .fillColor("#a1a1aa")
        .font("Helvetica")
        .fontSize(8)
        .text(`Order ID: ${data.razorpayOrderId}`, W - MARGIN - 200, y + 38, {
          width: 200,
          align: "right",
        });
    }

    // ─── PAYMENT DATE & TIME (IST) ───────────────────────────────────────────
    // Shows the actual verified payment timestamp with hours:minutes:seconds in IST
    y = 290;
    doc.rect(MARGIN, y, contentWidth, 0.5).fill("#27272a");
    y = 300;

    const paymentDateTimeLabel = "Payment Date & Time (IST):";
    const paymentDateTimeValue = toISTDateTimeStr(data.paidAt);

    doc
      .fillColor("#71717a")
      .font("Helvetica-Bold")
      .fontSize(8)
      .text(paymentDateTimeLabel, MARGIN, y);

    doc
      .fillColor("#f59e0b")
      .font("Helvetica-Bold")
      .fontSize(9)
      .text(paymentDateTimeValue, MARGIN + 160, y);

    // ─────────────────────────── LINE ITEMS TABLE ───────────────────────────
    y = 322;

    // Table header
    doc.rect(MARGIN, y, contentWidth, 22).fill("#27272a");
    doc.fillColor("#a1a1aa").font("Helvetica-Bold").fontSize(8);
    doc.text("DESCRIPTION", MARGIN + 8, y + 7);
    doc.text("BILLING CYCLE", MARGIN + 240, y + 7);
    doc.text("VALIDITY", MARGIN + 340, y + 7);
    doc.text("AMOUNT (INR)", W - MARGIN - 70, y + 7, { width: 70, align: "right" });

    // Table row
    y += 22;
    doc.rect(MARGIN, y, contentWidth, 55).fill("#09090b");
    doc.rect(MARGIN, y, contentWidth, 55).stroke("#27272a");

    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text(`Streamly ${data.planName} Membership`, MARGIN + 8, y + 8);

    doc
      .fillColor("#a1a1aa")
      .font("Helvetica")
      .fontSize(8)
      .text("SAC Code: 998439 (Streaming Media Services)", MARGIN + 8, y + 23);

    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text(capitalize(data.billingPeriod || "Monthly"), MARGIN + 240, y + 15, {
        width: 90,
        align: "left",
      });

    const validityStr =
      data.startDate && data.expiryDate
        ? `${toISTDateStr(data.startDate)} –\n${toISTDateStr(data.expiryDate)}`
        : "—";

    doc
      .fillColor("#ffffff")
      .font("Helvetica")
      .fontSize(8)
      .text(validityStr, MARGIN + 340, y + 11, { width: 90, lineGap: 2 });

    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(11)
      .text(`₹${gst.baseAmount.toFixed(2)}`, W - MARGIN - 70, y + 15, {
        width: 70,
        align: "right",
      });

    // ─────────────────────────── TOTALS ───────────────────────────
    y += 55;
    const totalsX = MARGIN + 300;
    const totalsW = contentWidth - 300;

    const drawTotalRow = (label: string, value: string, highlight = false) => {
      doc
        .fillColor(highlight ? "#a1a1aa" : "#71717a")
        .font(highlight ? "Helvetica-Bold" : "Helvetica")
        .fontSize(9)
        .text(label, totalsX, y, { width: totalsW - 80 });

      doc
        .fillColor(highlight ? "#ffffff" : "#a1a1aa")
        .font(highlight ? "Helvetica-Bold" : "Helvetica")
        .fontSize(9)
        .text(value, totalsX + totalsW - 80, y, { width: 80, align: "right" });

      y += 16;
    };

    y += 10;
    drawTotalRow("Taxable Base Amount:", `₹${gst.baseAmount.toFixed(2)}`);
    drawTotalRow(`GST (${gst.gstRatePercent}% Integrated Tax):`, `₹${gst.gstAmount.toFixed(2)}`);

    // Total paid row (highlighted)
    y += 4;
    doc.rect(totalsX - 4, y - 4, totalsW + 8, 28).fill("#1a1a1a").stroke("#27272a");
    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(11)
      .text("Total Amount Paid:", totalsX, y + 4, { width: totalsW - 80 });
    doc
      .fillColor("#22c55e")
      .font("Helvetica-Bold")
      .fontSize(13)
      .text(`₹${gst.totalAmount.toFixed(2)} INR`, totalsX + totalsW - 90, y + 2, {
        width: 90,
        align: "right",
      });

    y += 42;

    // ─────────────────────────── SUBSCRIPTION DETAILS GRID ───────────────────────────
    doc.rect(MARGIN, y, contentWidth, 0.5).fill("#27272a");
    y += 12;

    const details: [string, string][] = [
      ["Subscription Plan", `Streamly ${data.planName}`],
      ["Billing Period", capitalize(data.billingPeriod || "Monthly")],
      ["Auto-Renewal", data.autoRenew ? "Enabled" : "Manual Renewal"],
      ["Invoice Number", data.invoiceNumber],
      ["Razorpay Payment ID", data.razorpayPaymentId || "—"],
      ["Razorpay Order ID", data.razorpayOrderId || "—"],
    ];

    const colW = contentWidth / 2 - 10;
    for (let i = 0; i < details.length; i += 2) {
      const left = details[i];
      const right = details[i + 1];
      const rowY = y;

      doc.fillColor("#52525b").font("Helvetica").fontSize(7.5).text(left[0], MARGIN, rowY);
      doc.fillColor("#e4e4e7").font("Helvetica-Bold").fontSize(8.5).text(left[1], MARGIN, rowY + 11);

      if (right) {
        doc.fillColor("#52525b").font("Helvetica").fontSize(7.5).text(right[0], MARGIN + colW + 20, rowY);
        doc
          .fillColor("#e4e4e7")
          .font("Helvetica-Bold")
          .fontSize(8.5)
          .text(right[1], MARGIN + colW + 20, rowY + 11, { width: colW });
      }

      y += 32;
    }

    // ─────────────────────────── FOOTER ───────────────────────────
    const footerY = 760;
    doc.rect(MARGIN, footerY, contentWidth, 0.5).fill("#27272a");

    doc
      .fillColor("#71717a")
      .font("Helvetica")
      .fontSize(7.5)
      .text(
        "This is a computer-generated tax invoice for electronic service delivery. No physical signature required.",
        MARGIN,
        footerY + 10,
        { width: contentWidth, align: "center" }
      );

    doc
      .fillColor("#71717a")
      .font("Helvetica")
      .fontSize(7.5)
      .text(
        "Streamly Support: billing@streamly.io  •  Streamly Technologies India Pvt. Ltd., DLF Cyber City, annanagar",
        MARGIN,
        footerY + 22,
        { width: contentWidth, align: "center" }
      );

    doc.end();
  });
}
