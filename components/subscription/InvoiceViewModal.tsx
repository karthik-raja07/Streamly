"use client";

import React, { useEffect, useState } from "react";
import { auth } from "@/lib/firebase";

interface InvoiceData {
  id: string;
  invoiceNumber: string;
  date: string;
  paymentStatus: string;
  plan: string;
  planName: string;
  billingPeriod: string;
  startDate: string | null;
  expiryDate: string | null;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  seller: {
    name: string;
    address: string;
    gstin: string;
    supportEmail: string;
  };
  customer: {
    userId: string;
    name: string;
    email: string;
  };
  pricing: {
    currency: string;
    baseAmount: number;
    gstRatePercent: number;
    gstAmount: number;
    totalAmount: number;
  };
}

interface InvoiceViewModalProps {
  invoiceId: string | null;
  isOpen: boolean;
  onClose: () => void;
}

export default function InvoiceViewModal({
  invoiceId,
  isOpen,
  onClose,
}: InvoiceViewModalProps) {
  const [invoice, setInvoice] = useState<InvoiceData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !invoiceId) return;

    let isMounted = true;
    async function fetchInvoice() {
      setLoading(true);
      setError(null);
      try {
        const user = auth.currentUser;
        if (!user) {
          setError("Authentication required to view invoice.");
          return;
        }

        const token = await user.getIdToken();
        const res = await fetch(`/api/subscription/invoice/${encodeURIComponent(invoiceId!)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Invoice retrieval failed (HTTP ${res.status})`);
        }

        const data = await res.json();
        if (isMounted) {
          setInvoice(data.invoice);
        }
      } catch (err) {
        if (isMounted) {
          setError((err as Error).message || "Could not load invoice.");
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    fetchInvoice();

    return () => {
      isMounted = false;
    };
  }, [isOpen, invoiceId]);

  if (!isOpen) return null;

  function handlePrint() {
    window.print();
  }

  function formatDate(iso?: string | null) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleDateString("en-IN", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    } catch {
      return iso;
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/85 p-4 sm:p-6 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex min-h-full items-start justify-center py-6 sm:py-10"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="relative w-full max-w-2xl overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#121212]">
          {/* Top Action Bar */}
          <div className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-200 bg-white/95 px-6 py-4 backdrop-blur-xs dark:border-zinc-800 dark:bg-[#121212]/95 print:hidden">
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 rounded-full bg-emerald-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                Official Tax Invoice
              </span>
            </div>

            <div className="flex items-center gap-2">
              {invoice && (
                <button
                  type="button"
                  onClick={handlePrint}
                  className="flex items-center gap-1.5 cursor-pointer rounded-xl bg-zinc-900 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 shadow-xs"
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 6 2 18 2 18 9" />
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                    <rect x="6" y="14" width="12" height="8" />
                  </svg>
                  <span>Print / Save PDF</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                aria-label="Close"
              >
                ✕
              </button>
            </div>
          </div>

        {/* Modal Body */}
        <div className="p-6 sm:p-8">
          {loading ? (
            <div className="flex min-h-[300px] flex-col items-center justify-center gap-3">
              <div className="h-8 w-8 animate-spin rounded-full border-3 border-red-600 border-t-transparent" />
              <p className="text-xs text-zinc-500 font-medium">Generating official tax invoice...</p>
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
              <p className="font-bold text-sm">Failed to Load Invoice</p>
              <p className="mt-1">{error}</p>
            </div>
          ) : invoice ? (
            <div className="space-y-6 text-xs text-zinc-800 dark:text-zinc-200">
              {/* Header Details */}
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-zinc-200 pb-6 dark:border-zinc-800">
                <div>
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-9 items-center justify-center rounded-xl bg-red-600 text-white font-black text-xs">
                      ▶
                    </div>
                    <span className="text-xl font-extrabold tracking-tight text-zinc-900 dark:text-white">
                      STREAMLY
                    </span>
                  </div>
                  <p className="mt-2 font-bold text-zinc-900 dark:text-white">
                    {invoice.seller.name}
                  </p>
                  <p className="mt-0.5 text-zinc-500 dark:text-zinc-400 max-w-xs">
                    {invoice.seller.address}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-zinc-600 dark:text-zinc-300">
                    GSTIN: {invoice.seller.gstin}
                  </p>
                </div>

                <div className="sm:text-right">
                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-[10px] font-black uppercase text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400">
                    {invoice.paymentStatus}
                  </span>
                  <h2 className="mt-2 text-lg font-black text-zinc-900 dark:text-white">
                    TAX INVOICE
                  </h2>
                  <p className="font-mono text-xs font-bold text-red-600 dark:text-red-400">
                    {invoice.invoiceNumber}
                  </p>
                  <p className="mt-1 text-zinc-500">Date: {formatDate(invoice.date)}</p>
                </div>
              </div>

              {/* Billed To & Transaction Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-b border-zinc-200 pb-6 dark:border-zinc-800">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Billed To
                  </span>
                  <p className="mt-1 font-bold text-zinc-900 dark:text-white text-sm">
                    {invoice.customer.name}
                  </p>
                  <p className="text-zinc-500">{invoice.customer.email}</p>
                  <p className="font-mono text-[10px] text-zinc-400 mt-1">
                    User UID: {invoice.customer.userId}
                  </p>
                </div>

                <div className="sm:text-right">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Payment Gateway
                  </span>
                  <p className="mt-1 font-bold text-zinc-900 dark:text-white">
                    Razorpay
                  </p>
                  <p className="font-mono text-[11px] text-zinc-500">
                    Pay ID: {invoice.razorpayPaymentId}
                  </p>
                  <p className="font-mono text-[11px] text-zinc-500">
                    Order ID: {invoice.razorpayOrderId}
                  </p>
                </div>
              </div>

              {/* Plan Item Line */}
              <div>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50">
                      <th className="py-2.5 px-3 font-bold">Description</th>
                      <th className="py-2.5 px-3 font-bold">Billing Cycle</th>
                      <th className="py-2.5 px-3 font-bold">Validity</th>
                      <th className="py-2.5 px-3 font-bold text-right">Amount (INR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    <tr>
                      <td className="py-3 px-3">
                        <p className="font-bold text-zinc-900 dark:text-white">
                          Streamly {invoice.planName} Membership
                        </p>
                        <p className="text-[11px] text-zinc-400">SAC Code: 998439 (Streaming Media Services)</p>
                      </td>
                      <td className="py-3 px-3 capitalize font-medium">{invoice.billingPeriod}</td>
                      <td className="py-3 px-3 text-zinc-500">
                        {formatDate(invoice.startDate)} - {formatDate(invoice.expiryDate)}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold">
                        ₹{invoice.pricing.baseAmount.toFixed(2)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Price Calculations */}
              <div className="flex justify-end pt-2">
                <div className="w-full max-w-xs space-y-1.5 border-t border-zinc-200 pt-3 dark:border-zinc-800 text-xs">
                  <div className="flex justify-between text-zinc-500">
                    <span>Taxable Base Amount:</span>
                    <span>₹{invoice.pricing.baseAmount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-500">
                    <span>GST (18% Integrated Tax):</span>
                    <span>₹{invoice.pricing.gstAmount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between border-t border-zinc-200 pt-2 text-sm font-extrabold text-zinc-900 dark:border-zinc-700 dark:text-white">
                    <span>Total Amount Paid:</span>
                    <span>₹{invoice.pricing.totalAmount.toFixed(2)} INR</span>
                  </div>
                </div>
              </div>

              {/* Invoice Footer */}
              <div className="border-t border-zinc-200 pt-4 text-center text-[11px] text-zinc-400 dark:border-zinc-800">
                <p>This is a computer-generated tax invoice for electronic service delivery. No physical signature required.</p>
                <p className="mt-0.5">Streamly Support: {invoice.seller.supportEmail}</p>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      </div>
    </div>
  );
}
