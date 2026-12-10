"use client";

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import {
  AdminAlert,
  AdminEmpty,
  AdminLoading,
  AdminPageHeader,
  AdminPanel
} from "../../../../components/admin/admin-ui";
import {
  adminFetch,
  formatDate,
  formatMoney,
  getAdminUser
} from "../../../../lib/admin-api";
import { INVOICE_AMEND_ROLES } from "../../../../lib/auth/rbac";

type SearchHit = {
  id: string;
  order_number: string;
  created_at: string;
  total_amount: string;
  customer_name: string | null;
  customer_phone: string | null;
  line_count: number;
  is_amended?: boolean;
};

type OrderItem = {
  id: string;
  product_name: string;
  variant_name: string | null;
  sku: string | null;
  piece_codes: string | null;
  unit_price: number;
  quantity: number;
  line_total: number;
  remaining_qty: number;
};

type OrderDetail = {
  id: string;
  order_number: string;
  created_at: string;
  total_amount: string;
  subtotal: string;
  discount_amount: string;
  customer_name: string | null;
  customer_phone: string | null;
  items: OrderItem[];
};

type LineEdit = {
  removeQty: number;
  disposition: "restock" | "damage";
};

type AmendResult = {
  orderNumber: string;
  beforeTotal: number;
  afterTotal: number;
  refundAmount: number;
  cancelled: boolean;
  changes: Array<{
    productName: string;
    removedQty: number;
    disposition: string;
    unitCodes: string[];
  }>;
};

function canAmendInvoice() {
  const user = getAdminUser();
  const roles = user?.roles || [];
  return roles.some((role) =>
    INVOICE_AMEND_ROLES.includes(role as (typeof INVOICE_AMEND_ROLES)[number])
  );
}

export default function AmendInvoicePage() {
  const allowed = useMemo(() => canAmendInvoice(), []);
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [edits, setEdits] = useState<Record<string, LineEdit>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<AmendResult | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [successOpen, setSuccessOpen] = useState(false);

  if (!allowed) {
    return (
      <div className="admin-stack">
        <AdminPageHeader title="Amend invoice" />
        <AdminAlert tone="error">
          Only Super Admin or Business Owner can amend invoices.
        </AdminAlert>
      </div>
    );
  }

  const search = async () => {
    setError("");
    setMessage("");
    setResult(null);
    setDetail(null);
    setSearching(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    const res = await adminFetch<SearchHit[]>(
      `/api/admin/pos/invoices?${params.toString()}`
    );
    setSearching(false);
    if (res.error) {
      setError(res.error);
      setHits([]);
      return;
    }
    setHits(res.data || []);
    if (!(res.data || []).length) setMessage("No matching store invoices.");
  };

  const openInvoice = async (id: string) => {
    setError("");
    setMessage("");
    setResult(null);
    setConfirmOpen(false);
    setLoadingDetail(true);
    const res = await adminFetch<OrderDetail & { items?: OrderItem[] }>(
      `/api/admin/orders/${id}`
    );
    setLoadingDetail(false);
    if (res.error || !res.data) {
      setError(res.error || "Could not load invoice");
      setDetail(null);
      return;
    }
    const order = res.data;
    const items = (order.items || []).map((item) => ({
      ...item,
      remaining_qty:
        item.remaining_qty != null
          ? Number(item.remaining_qty)
          : Number(item.quantity)
    }));
    setDetail({ ...order, items });
    const next: Record<string, LineEdit> = {};
    for (const item of items) {
      next[item.id] = { removeQty: 0, disposition: "restock" };
    }
    setEdits(next);
    setNote("");
  };

  const setLine = (id: string, patch: Partial<LineEdit>) => {
    setEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || { removeQty: 0, disposition: "restock" }), ...patch }
    }));
  };

  const selectedLines = useMemo(() => {
    if (!detail) return [];
    return detail.items
      .map((item) => {
        const edit = edits[item.id];
        const removeQty = Math.max(0, Math.trunc(Number(edit?.removeQty) || 0));
        if (!edit || removeQty <= 0) return null;
        return {
          item,
          removeQty: Math.min(removeQty, Number(item.remaining_qty || item.quantity)),
          disposition: edit.disposition
        };
      })
      .filter(Boolean) as Array<{
      item: OrderItem;
      removeQty: number;
      disposition: "restock" | "damage";
    }>;
  }, [detail, edits]);

  const estimatedRefund = useMemo(() => {
    if (!detail || !selectedLines.length) return 0;
    const subtotal = Number(detail.subtotal) || 0;
    const discount = Number(detail.discount_amount) || 0;
    const total = Number(detail.total_amount) || 0;
    const removeGross = selectedLines.reduce(
      (sum, row) => sum + Number(row.item.unit_price) * row.removeQty,
      0
    );
    if (subtotal <= 0) return Math.round(removeGross * 100) / 100;
    const share = removeGross / subtotal;
    const removeNet = removeGross - discount * share;
    return Math.round(Math.min(total, Math.max(0, removeNet)) * 100) / 100;
  }, [detail, selectedLines]);

  const removeCount = selectedLines.reduce((s, r) => s + r.removeQty, 0);

  const applyAmend = async () => {
    if (!detail || !selectedLines.length) {
      setError("Enter how many pieces to remove on at least one line.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    const res = await adminFetch<AmendResult>("/api/admin/invoices/amend", {
      method: "POST",
      json: {
        orderId: detail.id,
        note: note.trim() || null,
        lines: selectedLines.map((row) => ({
          orderItemId: row.item.id,
          quantity: row.removeQty,
          disposition: row.disposition
        }))
      }
    });
    setBusy(false);
    setConfirmOpen(false);
    if (res.error || !res.data) {
      setError(res.error || "Amend failed");
      return;
    }
    setResult(res.data);
    setDetail(null);
    setEdits({});
    setNote("");
    setHits((prev) =>
      prev.map((hit) =>
        hit.id === detail.id
          ? {
              ...hit,
              total_amount: String(res.data!.afterTotal),
              is_amended: true
            }
          : hit
      )
    );
    setSuccessOpen(true);
  };

  const closeSuccess = () => {
    setSuccessOpen(false);
  };

  return (
    <div className="admin-stack">
      <AdminPageHeader
        title="Amend invoice"
        description="Remove sold pieces from a store bill. Restock to POS or mark damaged."
      />

      {error ? <AdminAlert tone="error">{error}</AdminAlert> : null}
      {message ? <AdminAlert tone="ok">{message}</AdminAlert> : null}

      <AdminPanel title="Find store invoice">
        <div className="admin-inline-form" style={{ gap: 10, flexWrap: "wrap" }}>
          <input
            className="admin-input"
            style={{ minWidth: 240, flex: 1 }}
            placeholder="Bill no. / mobile / customer name"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void search();
            }}
          />
          <button
            type="button"
            className="btn"
            onClick={() => void search()}
            disabled={searching}
          >
            <Search size={16} style={{ marginRight: 6 }} />
            {searching ? "Searching…" : "Search"}
          </button>
        </div>

        {hits.length ? (
          <div className="admin-table-wrap" style={{ marginTop: 16 }}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Lines</th>
                  <th>Total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {hits.map((hit) => (
                  <tr key={hit.id}>
                    <td>
                      <strong>{hit.order_number}</strong>
                      {hit.is_amended ? (
                        <div className="muted admin-sub">Amended invoice</div>
                      ) : null}
                    </td>
                    <td>{formatDate(hit.created_at)}</td>
                    <td>
                      {hit.customer_name || "—"}
                      {hit.customer_phone ? (
                        <div className="muted admin-sub">{hit.customer_phone}</div>
                      ) : null}
                    </td>
                    <td>{hit.line_count}</td>
                    <td>{formatMoney(Number(hit.total_amount))}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void openInvoice(hit.id)}
                      >
                        Open bill
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </AdminPanel>

      {loadingDetail ? <AdminLoading /> : null}

      {detail && !loadingDetail ? (
        <AdminPanel title={`Bill ${detail.order_number}`}>
          <div className="grn-detail-meta" style={{ marginBottom: 16 }}>
            <div>
              <span className="muted">Customer</span>
              <strong>{detail.customer_name || "—"}</strong>
            </div>
            <div>
              <span className="muted">Phone</span>
              <strong>{detail.customer_phone || "—"}</strong>
            </div>
            <div>
              <span className="muted">Date</span>
              <strong>{formatDate(detail.created_at)}</strong>
            </div>
            <div>
              <span className="muted">Bill total</span>
              <strong>{formatMoney(Number(detail.total_amount))}</strong>
            </div>
          </div>

          {!detail.items.length ? (
            <AdminEmpty title="No lines left on this invoice" />
          ) : (
            <>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>SKU / pieces</th>
                      <th>On bill</th>
                      <th>Remove</th>
                      <th>Stock action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.items.map((item) => {
                      const maxQty = Number(item.remaining_qty || item.quantity);
                      const edit = edits[item.id] || {
                        removeQty: 0,
                        disposition: "restock" as const
                      };
                      return (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.product_name}</strong>
                            {item.variant_name ? (
                              <div className="muted admin-sub">{item.variant_name}</div>
                            ) : null}
                            <div className="muted admin-sub">
                              {formatMoney(item.unit_price)} each
                            </div>
                          </td>
                          <td>
                            <div>{item.sku || "—"}</div>
                            {item.piece_codes ? (
                              <div className="muted admin-sub">{item.piece_codes}</div>
                            ) : null}
                          </td>
                          <td>{maxQty}</td>
                          <td>
                            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <button
                                type="button"
                                className="admin-ghost-btn"
                                disabled={edit.removeQty <= 0}
                                onClick={() =>
                                  setLine(item.id, {
                                    removeQty: Math.max(0, edit.removeQty - 1)
                                  })
                                }
                              >
                                −
                              </button>
                              <input
                                className="admin-input"
                                type="number"
                                min={0}
                                max={maxQty}
                                style={{ width: 64, textAlign: "center" }}
                                value={edit.removeQty}
                                onChange={(e) =>
                                  setLine(item.id, {
                                    removeQty: Math.min(
                                      maxQty,
                                      Math.max(0, Math.trunc(Number(e.target.value) || 0))
                                    )
                                  })
                                }
                              />
                              <button
                                type="button"
                                className="admin-ghost-btn"
                                disabled={edit.removeQty >= maxQty}
                                onClick={() =>
                                  setLine(item.id, {
                                    removeQty: Math.min(maxQty, edit.removeQty + 1)
                                  })
                                }
                              >
                                +
                              </button>
                            </div>
                          </td>
                          <td>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                              <button
                                type="button"
                                className={
                                  edit.disposition === "restock"
                                    ? "btn"
                                    : "admin-ghost-btn"
                                }
                                onClick={() =>
                                  setLine(item.id, { disposition: "restock" })
                                }
                              >
                                Back to stock
                              </button>
                              <button
                                type="button"
                                className={
                                  edit.disposition === "damage"
                                    ? "btn"
                                    : "admin-ghost-btn"
                                }
                                onClick={() =>
                                  setLine(item.id, { disposition: "damage" })
                                }
                              >
                                Damaged
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div style={{ marginTop: 16, maxWidth: 520 }}>
                <label className="muted">Note (optional)</label>
                <textarea
                  className="admin-input"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Customer returned 1 piece at counter…"
                />
              </div>

              <div
                className="admin-modal-actions"
                style={{
                  marginTop: 20,
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 12
                }}
              >
                <div>
                  <div className="muted">Pieces to remove</div>
                  <strong>{removeCount}</strong>
                  <span className="muted"> · Estimated refund </span>
                  <strong>{formatMoney(estimatedRefund)}</strong>
                </div>
                <button
                  type="button"
                  className="btn admin-modal-primary"
                  disabled={busy || removeCount <= 0}
                  onClick={() => {
                    if (!selectedLines.length) {
                      setError("Enter how many pieces to remove on at least one line.");
                      return;
                    }
                    setConfirmOpen(true);
                  }}
                >
                  Apply amend
                </button>
              </div>
            </>
          )}
        </AdminPanel>
      ) : null}

      {confirmOpen && detail ? (
        <div
          className="admin-modal-backdrop"
          role="presentation"
          onClick={() => !busy && setConfirmOpen(false)}
        >
          <div
            className="admin-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="amend-confirm-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="admin-modal-head">
              <div>
                <p className="eyebrow">Confirm amend</p>
                <h2 id="amend-confirm-title">{detail.order_number}</h2>
              </div>
              <button
                type="button"
                className="admin-modal-close"
                aria-label="Close"
                disabled={busy}
                onClick={() => setConfirmOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="admin-modal-body">
              <p>
                Remove <strong>{removeCount}</strong> piece(s) from this bill.
              </p>
              <ul>
                {selectedLines.map((row) => (
                  <li key={row.item.id}>
                    {row.item.product_name}: −{row.removeQty} →{" "}
                    {row.disposition === "restock" ? "back to stock" : "damaged"}
                  </li>
                ))}
              </ul>
              <p>
                Estimated refund to customer:{" "}
                <strong>{formatMoney(estimatedRefund)}</strong>
              </p>
              <div className="admin-modal-actions">
                <button
                  type="button"
                  className="admin-ghost-btn"
                  disabled={busy}
                  onClick={() => setConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn admin-modal-primary"
                  disabled={busy}
                  onClick={() => void applyAmend()}
                >
                  {busy ? "Saving…" : "Confirm & update"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {successOpen && result ? (
        <div
          className="admin-modal-backdrop"
          role="presentation"
          onClick={closeSuccess}
        >
          <div
            className="admin-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="amend-success-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="admin-modal-head">
              <div>
                <p className="eyebrow">Done</p>
                <h2 id="amend-success-title">Invoice amended</h2>
              </div>
              <button
                type="button"
                className="admin-modal-close"
                aria-label="Close"
                onClick={closeSuccess}
              >
                <X size={18} />
              </button>
            </div>
            <div className="admin-modal-body">
              <p>
                <strong>{result.orderNumber}</strong> is marked as an{" "}
                <strong>amended invoice</strong> in the database.
              </p>
              <p>
                Total: {formatMoney(result.beforeTotal)} →{" "}
                {formatMoney(result.afterTotal)}
              </p>
              <p>
                Refund to customer:{" "}
                <strong>{formatMoney(result.refundAmount)}</strong>
                {result.cancelled ? " · bill cancelled (no lines left)" : ""}
              </p>
              <ul>
                {result.changes.map((change, idx) => (
                  <li key={`${change.productName}-${idx}`}>
                    {change.productName}: −{change.removedQty} (
                    {change.disposition === "restock" ? "back to stock" : "damaged"}
                    )
                    {change.unitCodes?.length
                      ? ` · ${change.unitCodes.join(", ")}`
                      : ""}
                  </li>
                ))}
              </ul>
              <div className="admin-modal-actions">
                <button
                  type="button"
                  className="btn admin-modal-primary"
                  onClick={closeSuccess}
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
