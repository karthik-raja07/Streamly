import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes } from "@/lib/database";
import {
  getUserSubscriptionNotifications,
  markSubscriptionNotificationRead,
} from "@/lib/subscription";
import { getUserSubscriptionEmailLogs } from "@/lib/email";

export const runtime = "nodejs";

/**
 * GET /api/subscription/notifications
 * Retrieves subscription lifecycle and billing notifications for the user,
 * along with verified email delivery logs to confirm delivery status.
 */
export async function GET(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to view notifications." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const [notifications, emailLogs] = await Promise.all([
      getUserSubscriptionNotifications(authUser.uid),
      getUserSubscriptionEmailLogs(authUser.uid),
    ]);

    return NextResponse.json({
      success: true,
      notifications: notifications.map((n) => ({
        id: n._id.toString(),
        type: n.type,
        title: n.title,
        message: n.message,
        data: n.data || null,
        isRead: n.isRead,
        createdAt: n.createdAt.toISOString(),
      })),
      emailLogs: emailLogs.map((log) => ({
        id: log._id.toString(),
        recipientEmail: log.recipientEmail,
        emailType: log.emailType,
        subject: log.subject,
        status: log.status,
        messageId: log.messageId || null,
        deliveryResponse: log.deliveryResponse || null,
        invoiceNumber: log.invoiceNumber || null,
        amount: log.amount ?? null,
        currency: log.currency || "INR",
        plan: log.plan || null,
        errorDetails: log.errorDetails || null,
        sentAt: log.sentAt ? log.sentAt.toISOString() : null,
        createdAt: log.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("Fetch notifications error:", error);
    return NextResponse.json(
      { error: "Failed to retrieve subscription notifications." },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/subscription/notifications
 * Marks a notification as read.
 */
export async function PATCH(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { notificationId } = body;

    if (!notificationId || typeof notificationId !== "string") {
      return NextResponse.json(
        { error: "Notification ID is required." },
        { status: 400 }
      );
    }

    const success = await markSubscriptionNotificationRead(
      notificationId,
      authUser.uid
    );

    return NextResponse.json({ success });
  } catch (error) {
    console.error("Mark notification read error:", error);
    return NextResponse.json(
      { error: "Failed to update notification." },
      { status: 500 }
    );
  }
}
