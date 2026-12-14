"use client";

import { useEffect, useMemo, useState } from "react";
import { Eye, Printer, Search, X } from "lucide-react";
import {
  AdminAlert,
  AdminBadge,
  AdminEmpty,
  AdminLoading,
  AdminPageHeader,
  AdminPanel,
  statusTone
} from "./admin-ui";
import { AdminPagination, useAdminPageSize } from "./admin-pagination";
import { InvoiceBill, type InvoiceBillData } from "./invoice-bill";
import { adminFetch, formatDate, formatMoney, getAdminUser } from "../../lib/admin-api";
import { useAdminQuery } from "../../hooks/use-admin-query";

type InvoiceDetail = InvoiceBillData & {
  payment?: {
    provider: string;
    provider_payment_id: string | null;
    amount: string;
    status: string;
  } | null;
};

type InvoiceRow = {
  id: string;
  order_number: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  payment_status: string;
  status: string;
  total_amount: string;
  created_at: string;
  is_amended?: boolean;
};

type InvoiceChannel = "online" | "pos";

const STORE_PAYMENT_FILTERS = [
  { value: "paid", label: "Paid" },
  { value: "", label: "All payments" },
  { value: "pending", label: "Pending" },
  { value: "failed", label: "Failed" },
  { value: "refunded", label: "Refunded" }
] as const;

function indiaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function formatIsoDay(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

const STORE_STATUS_FILTERS = [
  { value: "", label: "All statuses" },
  { value: "confirmed", label: "Confirmed" },
  { value: "pending", label: "Pending" },
  { value: "processing", label: "Packing" },
  { value: "shipped", label: "Shipped" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" }
] as const;

const STORE_AMENDED_FILTERS = [
  { value: "", label: "All invoices" },
  { value: "1", label: "Amended only" },
  { value: "0", label: "Not amended" }
] as const;

export function InvoiceDirectory({
  channel,
  title
}: {
  channel: InvoiceChannel;
  title: string;
}) {
  const [q, setQ] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [paymentFilter, setPaymentFilter] = useState(channel === "pos" ? "paid" : "");
  const [statusFilter, setStatusFilter] = useState("");
  const [amendedFilter, setAmendedFilter] = useState("");
  const [fromDate, setFromDate] = useState(() => (channel === "pos" ? indiaToday() : ""));
  const [toDate, setToDate] = useState(() => (channel === "pos" ? indiaToday() : ""));
  const [selected, setSelected] = useState<InvoiceDetail | null>(null);
  const [detailMode, setDetailMode] = useState<"bill" | "full" | null>(null);
  const [loadingInvoice, setLoadingInvoice] = useState(false);
  const [actionError, setActionError] = useState("");

  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useAdminPageSize();

  const isStore = channel === "pos";

  const path = useMemo(() => {
    const params = new URLSearchParams();
    params.set("channel", channel);
    params.set("sort", "asc");
    if (isStore && paymentFilter) params.set("paymentStatus", paymentFilter);
    if (isStore && statusFilter) params.set("status", statusFilter);
    if (isStore && amendedFilter) params.set("amended", amendedFilter);
    if (submitted) params.set("q", submitted);
    else {
      if (isStore && fromDate) params.set("from", fromDate);
      if (isStore && toDate) params.set("to", toDate);
    }
    const boundShopId = getAdminUser()?.shopId;
    if (boundShopId) params.set("shopId", boundShopId);
    params.set("limit", String(pageSize));
    params.set("offset", String(page * pageSize));
    return `/api/admin/orders?${params.toString()}`;
  }, [
    amendedFilter,
    channel,
    fromDate,
    isStore,
    page,
    pageSize,
    paymentFilter,
    statusFilter,
    submitted,
    toDate
  ]);

  const { data, error, loading } = useAdminQuery<{
    items: InvoiceRow[];
    total: number;
    sales_total?: number;
  }>(path);

  useEffect(() => {
    setPage(0);
  }, [amendedFilter, channel, submitted, pageSize, paymentFilter, statusFilter, fromDate, toDate]);

  const rows = data?.items || [];
  const filtersActive = Boolean(
    submitted ||
      statusFilter ||
      amendedFilter ||
      fromDate ||
      toDate ||
      (isStore && paymentFilter !== "paid")
  );

  const openInvoice = async (orderId: string, mode: "bill" | "full") => {
    setLoadingInvoice(true);
    setActionError("");
    const result = await adminFetch<InvoiceDetail>(`/api/admin/orders/${orderId}`);
    setLoadingInvoice(false);
    if (result.error || !result.data) {
      setActionError(result.error || "Could not load invoice");
      return;
    }
    setDetailMode(mode);
    setSelected(result.data);
  };

  const closeInvoice = () => {
    setSelected(null);
    setDetailMode(null);
  };

  return (
    <>
      <AdminPageHeader
        eyebrow="Billing"
        title={title}
        description={
          isStore
            ? "Today’s bills open first. Change From or To to see another day."
            : "Look up online storefront bills and reprint for a normal printer."
        }
      />

      <form
        className="admin-toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(q.trim());
        }}
      >
        <label className="admin-grow">
          <span>Search</span>
          <input
            placeholder="Invoice, customer, phone, or product number"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        {isStore ? (
          <>
            <label>
              <span>Payment</span>
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
              >
                {STORE_PAYMENT_FILTERS.map((option) => (
                  <option key={option.label} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Status</span>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                {STORE_STATUS_FILTERS.map((option) => (
                  <option key={option.label} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Amend</span>
              <select
                value={amendedFilter}
                onChange={(e) => setAmendedFilter(e.target.value)}
              >
                {STORE_AMENDED_FILTERS.map((option) => (
                  <option key={option.label} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>From</span>
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </label>
            <label>
              <span>To</span>
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </label>
          </>
        ) : null}
        <button
          type="submit"
          className="admin-icon-tip admin-action-btn--primary"
          data-tooltip="Search"
          aria-label="Search invoices"
        >
          <Search size={16} strokeWidth={2} />
          <span>Search</span>
        </button>
      </form>

      <AdminPanel title={isStore ? "Store invoices" : "Online invoices"}>
        {(loading || loadingInvoice) && <AdminLoading />}
        {error && <AdminAlert>{error}</AdminAlert>}
        {actionError && <AdminAlert>{actionError}</AdminAlert>}
        {!loading && !rows.length && (
          <AdminEmpty
            title={filtersActive ? "No matching invoices" : isStore ? "No store invoices yet" : "No online invoices yet"}
            body={
              filtersActive
                  ? submitted
                  ? "No bill matches that invoice, customer, or product number."
                  : isStore && fromDate
                    ? "No bills in this date range. Change From or To, or clear Search."
                    : "Try another invoice number, customer, date, or status."
                : isStore
                  ? "Paid in-store POS sales appear here."
                  : "Online storefront orders appear here."
            }
          />
        )}
        {rows.length > 0 && (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th>Date</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th>Total</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <b>INV-{order.order_number}</b>
                      {order.is_amended ? (
                        <div className="muted admin-sub">Amended invoice</div>
                      ) : null}
                    </td>
                    <td>
                      <div>{order.customer_name || "—"}</div>
                      <div className="muted admin-sub">
                        {order.customer_email || order.customer_phone || ""}
                      </div>
                    </td>
                    <td>{formatDate(order.created_at)}</td>
                    <td>
                      <AdminBadge tone={statusTone(order.payment_status)}>
                        {order.payment_status}
                      </AdminBadge>
                    </td>
                    <td>
                      <AdminBadge tone={statusTone(order.status)}>{order.status}</AdminBadge>
                    </td>
                    <td>{formatMoney(order.total_amount)}</td>
                    <td>
                      <div className="admin-row-actions" role="group" aria-label="Invoice actions">
                        <button
                          type="button"
                          className="admin-action-btn"
                          onClick={() => void openInvoice(order.id, "bill")}
                          title="View invoice"
                          aria-label={`View invoice INV-${order.order_number}`}
                        >
                          <Eye size={14} strokeWidth={2} />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          className="admin-action-btn"
                          onClick={() => void openInvoice(order.id, "full")}
                          title="Full details"
                          aria-label={`Full details for INV-${order.order_number}`}
                        >
                          <span>Full details</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {isStore && data ? (
          <div className="store-sales-total">
            <span>
              Total sales
              {submitted
                ? " · matching search"
                : fromDate && toDate
                  ? fromDate === toDate
                    ? ` · ${formatIsoDay(fromDate)}`
                    : ` · ${formatIsoDay(fromDate)} – ${formatIsoDay(toDate)}`
                  : ""}
            </span>
            <strong>{formatMoney(data.sales_total || 0)}</strong>
          </div>
        ) : null}
        <AdminPagination
          total={data?.total || 0}
          page={page}
          onPageChange={setPage}
          pageSize={pageSize}
          onPageSizeChange={setPageSize}
          noun="invoices"
        />
      </AdminPanel>

      {selected && detailMode === "full" ? (
        <InvoiceFullDetails data={selected} onClose={closeInvoice} />
      ) : null}

      {selected && detailMode === "bill" && (
        <div className="pos-invoice-overlay" role="dialog" aria-modal="true">
          <div className={`pos-invoice-sheet${isStore ? "" : " pos-invoice-sheet--a4"}`}>
            <div className="tvs-receipt-preview-label">
              {isStore ? "Store bill · 3″ (80mm) thermal" : "Tax invoice · A4"}
            </div>
            <InvoiceBill data={selected} id={`${channel}-invoice-print`} />
            <div className="pos-invoice-actions">
              <button
                type="button"
                className="admin-icon-tip admin-action-btn--primary"
                data-tooltip="Print bill"
                aria-label="Print bill"
                onClick={() => {
                  if (!isStore) document.body.classList.add("print-a4-invoice");
                  window.print();
                  window.setTimeout(() => document.body.classList.remove("print-a4-invoice"), 500);
                }}
              >
                <Printer size={16} strokeWidth={2} />
                <span>Print bill</span>
              </button>
              <button
                type="button"
                className="admin-icon-tip"
                onClick={closeInvoice}
                data-tooltip="Close"
                aria-label="Close"
              >
                <X size={16} strokeWidth={2} />
                <span>Close</span>
              </button>
            </div>
            <p className="tvs-print-hint muted">
              {isStore
                ? "Paper width 3 inch / 80 mm thermal · height follows bill length (auto-cut)."
                : "Print on A4 paper for customer tax invoice."}
            </p>
          </div>
        </div>
      )}
    </>
  );
}

function pieceLabel(item: InvoiceBillData["items"][number]) {
  const piece = String(item.piece_codes || "").trim();
  const sku = String(item.sku || "").trim();
  if (piece && sku && piece.toUpperCase() !== sku.toUpperCase()) return piece;
  return piece || sku || "—";
}

function InvoiceFullDetails({ data, onClose }: { data: InvoiceDetail; onClose: () => void }) {
  const lines = Array.isArray(data.items) ? data.items : [];
  const discount = Number(data.cashier_discount_amount || data.discount_amount || 0);
  const credit = Number(data.exchange_credit_amount || 0);
  const address = data.shipping_address;
  return (
    <div className="admin-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="admin-modal admin-modal--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="invoice-full-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="admin-modal-head">
          <div>
            <p className="eyebrow">Full invoice</p>
            <h2 id="invoice-full-title">INV-{data.order_number}</h2>
          </div>
          <button type="button" className="admin-modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="admin-modal-body">
          <div className="grn-detail-meta">
            <div>
              <span className="muted">Date</span>
              <strong>{formatDate(data.created_at)}</strong>
            </div>
            <div>
              <span className="muted">Customer</span>
              <strong>{data.customer_name || "—"}</strong>
            </div>
            <div>
              <span className="muted">Phone</span>
              <strong>{data.customer_phone || address?.phone || "—"}</strong>
            </div>
            <div>
              <span className="muted">Email</span>
              <strong>{data.customer_email || "—"}</strong>
            </div>
            <div>
              <span className="muted">Payment</span>
              <strong>
                {data.payment_status}
                {data.payment?.provider ? ` · ${data.payment.provider}` : ""}
              </strong>
            </div>
            <div>
              <span className="muted">Status</span>
              <strong>{data.status}</strong>
            </div>
            <div>
              <span className="muted">Shop</span>
              <strong>{data.seller?.shop_name || "—"}</strong>
            </div>
            <div>
              <span className="muted">Cashier</span>
              <strong>{data.cashier_name || "—"}</strong>
            </div>
          </div>
          {address ? (
            <p className="muted">
              {address.line1}
              {address.line2 ? `, ${address.line2}` : ""}, {address.city}, {address.state}{" "}
              {address.postal_code}
            </p>
          ) : null}
          <table className="admin-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Piece number</th>
                <th>HSN</th>
                <th>Qty</th>
                <th>Rate</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((item, index) => (
                <tr key={`${item.product_id}-${index}`}>
                  <td>
                    <b>{item.product_name}</b>
                    {item.variant_name ? (
                      <div className="muted admin-sub">{item.variant_name}</div>
                    ) : null}
                  </td>
                  <td>{pieceLabel(item)}</td>
                  <td>{item.hsn_code || "—"}</td>
                  <td>{item.quantity}</td>
                  <td>{formatMoney(item.unit_price)}</td>
                  <td>{formatMoney(item.line_total)}</td>
                </tr>
              ))}
              {!lines.length ? (
                <tr>
                  <td colSpan={6}>No products on this invoice.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
          <div className="grn-detail-meta">
            <div>
              <span className="muted">Subtotal</span>
              <strong>{formatMoney(data.subtotal)}</strong>
            </div>
            <div>
              <span className="muted">Discount</span>
              <strong>{formatMoney(discount)}</strong>
            </div>
            <div>
              <span className="muted">Exchange credit</span>
              <strong>{formatMoney(credit)}</strong>
            </div>
            <div>
              <span className="muted">Tax</span>
              <strong>{formatMoney(data.tax_amount)}</strong>
            </div>
            <div>
              <span className="muted">Total</span>
              <strong>{formatMoney(data.total_amount)}</strong>
            </div>
          </div>
          <div className="admin-modal-actions">
            <button type="button" className="admin-ghost-btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
