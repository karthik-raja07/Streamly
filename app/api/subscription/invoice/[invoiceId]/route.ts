import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import { calculateGstBreakdown } from "@/lib/subscription";
import type { SubscriptionBillingRecordDocument } from "@/lib/models";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ invoiceId: string }>;
};

/**
 * GET /api/subscription/invoice/[invoiceId]
 * Retrieves a detailed tax invoice for an authentic paid transaction.
 * Rejects failed/cancelled transactions from generating success invoices.
 * Prevents unauthorized users from accessing other users' invoices.
 */
export async function GET(request: Request, { params }: RouteContext) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to view invoice." },
        { status: 401 }
      );
    }

    const { invoiceId } = await params;
    if (!invoiceId || typeof invoiceId !== "string") {
      return NextResponse.json(
        { error: "Invalid invoice identifier." },
        { status: 400 }
      );
    }

    const db = await getDatabase();

    const query = ObjectId.isValid(invoiceId)
      ? { $or: [{ _id: new ObjectId(invoiceId) }, { invoiceNumber: invoiceId }] }
      : { invoiceNumber: invoiceId };

    const invoice = await db
      .collection<SubscriptionBillingRecordDocument>("subscriptionBillingHistory")
      .findOne(query);

    if (!invoice) {
      return NextResponse.json(
        { error: "Invoice not found." },
        { status: 404 }
      );
    }

    // Security check: Verify user ownership
    if (invoice.userId !== authUser.uid) {
      return NextResponse.json(
        { error: "Access denied. You do not have permission to view this invoice." },
        { status: 403 }
      );
    }

    // Requirement 6: Do not generate successful invoices for failed or cancelled payments.
    if (invoice.status !== "paid") {
      return NextResponse.json(
        { error: "Invoices are only issued for successfully verified payments." },
        { status: 400 }
      );
    }

    const gst = calculateGstBreakdown(invoice.amount);

    return NextResponse.json({
      success: true,
      invoice: {
        id: invoice._id.toString(),
        invoiceNumber: invoice.invoiceNumber,
        date: invoice.paidAt ? invoice.paidAt.toISOString() : invoice.createdAt.toISOString(),
        paymentStatus: invoice.status,
        plan: invoice.plan,
        planName: invoice.planName,
        billingPeriod: invoice.billingPeriod,
        startDate: invoice.startDate ? invoice.startDate.toISOString() : null,
        expiryDate: invoice.expiryDate ? invoice.expiryDate.toISOString() : null,
        razorpayOrderId: invoice.razorpayOrderId,
        razorpayPaymentId: invoice.razorpayPaymentId,
        seller: {
          name: "Streamly Technologies India Pvt. Ltd.",
          address: "DLF Cyber City, Tower 10, annanagar-600056",
          gstin: "06AABCS1429B1Z8",
          supportEmail: "billing@streamly.io",
        },
        customer: {
          userId: invoice.userId,
          name: invoice.customerName || authUser.name || "Streamly Member",
          email: invoice.customerEmail || authUser.email || "",
        },
        pricing: {
          currency: invoice.currency,
          baseAmount: gst.baseAmount,
          gstRatePercent: gst.gstRatePercent,
          gstAmount: gst.gstAmount,
          totalAmount: gst.totalAmount,
        },
      },
    });
  } catch (error) {
    console.error("Invoice retrieval error:", error);
    return NextResponse.json(
      { error: "Failed to generate invoice." },
      { status: 500 }
    );
  }
}
