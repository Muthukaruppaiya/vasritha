import type { QueryResultRow } from "pg";
import { normalizeGstRate, summariseInclusiveLines } from "./gst";
import { ensurePosSchema } from "./pos";
import { ensureProductUnitsSchema, syncSellableStock } from "./product-units";

type Db = {
  query: <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>;
  queryOne: <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R | null>;
};

export type AmendDisposition = "restock" | "damage";

export type AmendLineInput = {
  orderItemId: string;
  quantity: number;
  disposition: AmendDisposition;
  /** Optional exact piece barcodes when removing tracked units. */
  unitCodes?: string[];
};

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function looksLikePieceCode(sku: string | null | undefined) {
  const value = String(sku || "").trim().toUpperCase();
  return Boolean(value && /-\d{3,}$/.test(value));
}

/**
 * Admin-only: reduce qty on a paid POS invoice, put pieces back to stock or damage,
 * recalculate bill totals, and record a cash refund payment for the difference.
 */
export async function amendInvoiceLines(
  db: Db,
  input: {
    orderId: string;
    lines: AmendLineInput[];
    note?: string | null;
    userId: string;
  }
) {
  await ensurePosSchema();
  await ensureProductUnitsSchema();

  if (!input.lines.length) throw new Error("Select at least one line to reduce");

  const order = await db.queryOne<{
    id: string;
    order_number: string;
    status: string;
    payment_status: string;
    channel: string | null;
    shop_id: string | null;
    subtotal: string;
    discount_amount: string;
    cashier_discount_amount: string;
    exchange_credit_amount: string;
    tax_amount: string;
    total_amount: string;
  }>(
    `select id, order_number, status::text as status, payment_status,
            coalesce(channel, 'online') as channel, shop_id,
            subtotal, coalesce(discount_amount, 0) as discount_amount,
            coalesce(cashier_discount_amount, 0) as cashier_discount_amount,
            coalesce(exchange_credit_amount, 0) as exchange_credit_amount,
            tax_amount, total_amount
     from orders where id = $1 for update`,
    [input.orderId]
  );
  if (!order) throw new Error("Invoice not found");
  if (String(order.channel || "") !== "pos") {
    throw new Error("Only store (POS) invoices can be amended");
  }
  if (String(order.status) === "cancelled") {
    throw new Error("Cancelled invoices cannot be amended");
  }

  const beforeTotal = round2(Number(order.total_amount));
  const shopId = order.shop_id;
  const touchedVariants = new Set<string>();
  const changes: Array<{
    orderItemId: string;
    productName: string;
    sku: string | null;
    removedQty: number;
    disposition: AmendDisposition;
    unitCodes: string[];
  }> = [];

  for (const line of input.lines) {
    const qty = Math.max(0, Math.trunc(Number(line.quantity) || 0));
    if (qty <= 0) continue;
    if (line.disposition !== "restock" && line.disposition !== "damage") {
      throw new Error("Each line must choose restock or damage");
    }

    const item = await db.queryOne<{
      id: string;
      order_id: string;
      product_id: string | null;
      variant_id: string | null;
      product_name: string;
      sku: string | null;
      unit_price: string;
      quantity: number;
      line_total: string;
      gst_rate: string | number | null;
    }>(
      `select id, order_id, product_id, variant_id, product_name, sku,
              unit_price, quantity, line_total, gst_rate
       from order_items where id = $1 for update`,
      [line.orderItemId]
    );
    if (!item || item.order_id !== input.orderId) {
      throw new Error("Line is not on this invoice");
    }

    const alreadyReturned = await db.queryOne<{ returned: string }>(
      `select coalesce(sum(ri.quantity), 0)::text as returned
       from return_items ri
       join order_returns r on r.id = ri.return_id
       where ri.order_item_id = $1 and r.status <> 'rejected'`,
      [item.id]
    );
    const remaining = Number(item.quantity) - Number(alreadyReturned?.returned || 0);
    if (qty > remaining) {
      throw new Error(
        `Cannot remove ${qty} of ${item.product_name} — only ${remaining} left on bill`
      );
    }

    const unitCodesWanted = (line.unitCodes || [])
      .map((c) => String(c || "").trim().toUpperCase())
      .filter(Boolean);
    const reclaimedCodes: string[] = [];

    if (item.variant_id) {
      const tracked = await db.queryOne<{ c: number }>(
        shopId
          ? `select count(*)::int as c from product_items
             where variant_id = $1 and shop_id = $2`
          : `select count(*)::int as c from product_items where variant_id = $1`,
        shopId ? [item.variant_id, shopId] : [item.variant_id]
      );

      if (Number(tracked?.c || 0) > 0) {
        let claimed: Array<{ id: string; unit_code: string | null; variant_id: string }> = [];

        const nextStatus = line.disposition === "damage" ? "damaged" : "to_sell";
        const damageNote =
          line.disposition === "damage" ? "Removed from invoice by admin" : null;

        if (unitCodesWanted.length) {
          claimed = await db.query<{ id: string; unit_code: string | null; variant_id: string }>(
            `with picked as (
               select i.id
               from product_items i
               where i.bill_id = $1
                 and i.variant_id = $2
                 and i.status = 'sold'
                 and upper(i.unit_code) = any($3::text[])
               order by i.seq asc
               limit $4::int
               for update
             )
             update product_items p
             set status = $5::product_item_status,
                 bill_id = null,
                 date_sold = null,
                 damage_detail = $6
             from picked
             where p.id = picked.id
             returning p.id, p.unit_code, p.variant_id`,
            [input.orderId, item.variant_id, unitCodesWanted, qty, nextStatus, damageNote]
          );
        }

        if (claimed.length < qty && looksLikePieceCode(item.sku) && claimed.length === 0) {
          const code = String(item.sku).trim().toUpperCase();
          const more = await db.query<{ id: string; unit_code: string | null; variant_id: string }>(
            `with picked as (
               select i.id
               from product_items i
               where i.bill_id = $1
                 and i.variant_id = $2
                 and i.status = 'sold'
                 and upper(i.unit_code) = $3
               order by i.seq asc
               limit $4::int
               for update
             )
             update product_items p
             set status = $5::product_item_status,
                 bill_id = null,
                 date_sold = null,
                 damage_detail = $6
             from picked
             where p.id = picked.id
             returning p.id, p.unit_code, p.variant_id`,
            [input.orderId, item.variant_id, code, qty, nextStatus, damageNote]
          );
          claimed = [...claimed, ...more];
        }

        if (claimed.length < qty) {
          const need = qty - claimed.length;
          const more = await db.query<{ id: string; unit_code: string | null; variant_id: string }>(
            `with picked as (
               select i.id
               from product_items i
               where i.bill_id = $1
                 and i.variant_id = $2
                 and i.status = 'sold'
               order by i.seq asc
               limit $3::int
               for update
             )
             update product_items p
             set status = $4::product_item_status,
                 bill_id = null,
                 date_sold = null,
                 damage_detail = $5
             from picked
             where p.id = picked.id
             returning p.id, p.unit_code, p.variant_id`,
            [input.orderId, item.variant_id, need, nextStatus, damageNote]
          );
          claimed = [...claimed, ...more];
        }

        if (claimed.length < qty) {
          throw new Error(
            `Could not find ${qty} sold piece(s) for ${item.product_name} on this bill (found ${claimed.length})`
          );
        }

        for (const piece of claimed) {
          if (piece.unit_code) reclaimedCodes.push(piece.unit_code);
          touchedVariants.add(`${piece.variant_id}:${shopId || ""}`);
        }
      } else if (line.disposition === "restock") {
        // Untracked variant — bump aggregate stock.
        if (shopId) {
          await db.query(
            `insert into shop_variant_stock (shop_id, variant_id, stock_quantity, updated_at)
             values ($1, $2, $3, now())
             on conflict (shop_id, variant_id) do update
               set stock_quantity = shop_variant_stock.stock_quantity + excluded.stock_quantity,
                   updated_at = now()`,
            [shopId, item.variant_id, qty]
          );
        }
        await db.query(
          `update product_variants
           set stock_quantity = stock_quantity + $2
           where id = $1`,
          [item.variant_id, qty]
        );
        await db.query(
          `update products p
           set stock_quantity = coalesce((
             select sum(pv.stock_quantity)::int from product_variants pv where pv.product_id = p.id
           ), 0),
           updated_at = now()
           where id = (select product_id from product_variants where id = $1)`,
          [item.variant_id]
        );
      }
      // damage + untracked: no stock add
    }

    const newQty = Number(item.quantity) - qty;
    const unitPrice = Number(item.unit_price);
    if (newQty <= 0) {
      // Keep the row if exchanges already reference it; otherwise remove the line.
      const linked = await db.queryOne<{ c: number }>(
        `select count(*)::int as c from return_items where order_item_id = $1`,
        [item.id]
      );
      if (Number(linked?.c || 0) > 0) {
        await db.query(
          `update order_items set quantity = 0, line_total = 0 where id = $1`,
          [item.id]
        );
      } else {
        await db.query(`delete from order_items where id = $1`, [item.id]);
      }
    } else {
      await db.query(
        `update order_items
         set quantity = $2, line_total = $3
         where id = $1`,
        [item.id, newQty, round2(unitPrice * newQty)]
      );
    }

    if (item.variant_id) {
      await db.query(
        `insert into inventory_movements
           (product_variant_id, type, quantity, reference_type, reference_id, note, created_by, shop_id)
         values ($1, $2, $3, 'invoice_amend', $4, $5, $6, $7)`,
        [
          item.variant_id,
          line.disposition === "damage" ? "damage" : "return",
          qty,
          input.orderId,
          `Invoice amend ${order.order_number} · ${line.disposition}${
            reclaimedCodes.length ? ` · ${reclaimedCodes.join(", ")}` : ""
          }`,
          input.userId,
          shopId
        ]
      ).catch(() => undefined);
    }

    changes.push({
      orderItemId: item.id,
      productName: item.product_name,
      sku: item.sku,
      removedQty: qty,
      disposition: line.disposition,
      unitCodes: reclaimedCodes
    });
  }

  if (!changes.length) throw new Error("Nothing to amend");

  for (const key of touchedVariants) {
    const [variantId, shop] = key.split(":");
    await syncSellableStock(db, variantId, shop || null);
  }

  const remainingItems = await db.query<{
    line_total: string;
    gst_rate: string | number | null;
  }>(
    `select line_total, gst_rate from order_items
     where order_id = $1 and quantity > 0`,
    [input.orderId]
  );

  const newSubtotal = round2(
    remainingItems.reduce((sum, row) => sum + Number(row.line_total || 0), 0)
  );

  // Keep the original discount RATE (e.g. 15%), not the old rupee amount.
  // Keeping the rupee amount makes the % jump after lines are removed.
  const oldSubtotal = round2(Number(order.subtotal) || 0);
  const oldDiscount = round2(Number(order.discount_amount) || 0);
  const oldCashier = round2(Number(order.cashier_discount_amount) || 0);
  const oldExchange = round2(Number(order.exchange_credit_amount) || 0);
  const discountRate = oldSubtotal > 0 ? oldDiscount / oldSubtotal : 0;
  const newDiscount = Math.min(newSubtotal, round2(newSubtotal * discountRate));

  const oldSplit = oldCashier + oldExchange;
  let cashierPart = 0;
  let exchangePart = 0;
  if (oldSplit > 0.009) {
    cashierPart = round2(newDiscount * (oldCashier / oldSplit));
    exchangePart = round2(Math.max(0, newDiscount - cashierPart));
  } else {
    cashierPart = newDiscount;
  }

  const taxSummary = summariseInclusiveLines(
    remainingItems.map((row) => ({
      line_total: Number(row.line_total),
      gst_rate: normalizeGstRate(row.gst_rate, 5)
    })),
    newDiscount,
    false
  );
  const newTotal = taxSummary.payable;
  const refundAmount = round2(Math.max(0, beforeTotal - newTotal));

  const noLinesLeft = remainingItems.length === 0;
  const changeSummary = changes
    .map(
      (c) =>
        `${c.productName} −${c.removedQty} (${c.disposition}${
          c.unitCodes.length ? ` ${c.unitCodes.join("/")}` : ""
        })`
    )
    .join("; ");
  const amendStamp = [
    `AMENDED INVOICE`,
    `${beforeTotal.toFixed(2)} → ${newTotal.toFixed(2)}`,
    `refund ${refundAmount.toFixed(2)}`,
    changeSummary,
    input.note ? `note: ${input.note}` : null
  ]
    .filter(Boolean)
    .join(" · ");

  if (noLinesLeft) {
    await db.query(
      `update orders
       set subtotal = 0,
           discount_amount = 0,
           cashier_discount_amount = 0,
           exchange_credit_amount = 0,
           tax_amount = 0,
           total_amount = 0,
           status = 'cancelled',
           is_amended = true,
           amended_at = now(),
           amend_note = case
             when coalesce(amend_note, '') = '' then $2
             else amend_note || E'\n' || $2
           end
       where id = $1`,
      [input.orderId, amendStamp]
    );
  } else {
    await db.query(
      `update orders
       set subtotal = $2,
           discount_amount = $3,
           cashier_discount_amount = $4,
           exchange_credit_amount = $5,
           tax_amount = $6,
           total_amount = $7,
           is_amended = true,
           amended_at = now(),
           amend_note = case
             when coalesce(amend_note, '') = '' then $8
             else amend_note || E'\n' || $8
           end
       where id = $1`,
      [
        input.orderId,
        newSubtotal,
        newDiscount,
        cashierPart,
        exchangePart,
        taxSummary.gst,
        newTotal,
        amendStamp
      ]
    );
  }

  if (refundAmount > 0) {
    // payments.amount check requires amount > 0 — never insert negatives.
    // 1) Audit row (refunded)
    // 2) Shrink paid rows so sum(paid) matches the new bill total
    await db.query(
      `insert into payments (order_id, provider, provider_payment_id, amount, status)
       values ($1, 'pos_refund', $2, $3, 'refunded')`,
      [input.orderId, `amend_refund_${Date.now()}`, refundAmount]
    );

    let left = refundAmount;
    const paidRows = await db.query<{ id: string; amount: string }>(
      `select id, amount::text as amount
       from payments
       where order_id = $1 and status = 'paid' and amount > 0
       order by created_at desc`,
      [input.orderId]
    );
    for (const row of paidRows) {
      if (left <= 0.001) break;
      const current = round2(Number(row.amount));
      const take = round2(Math.min(current, left));
      const next = round2(current - take);
      if (next <= 0.001) {
        await db.query(`delete from payments where id = $1 and status = 'paid'`, [
          row.id
        ]);
      } else {
        await db.query(`update payments set amount = $2 where id = $1`, [
          row.id,
          next
        ]);
      }
      left = round2(left - take);
    }
  }

  const paidSum = await db.queryOne<{ paid: string }>(
    `select coalesce(sum(amount), 0)::text as paid
     from payments where order_id = $1 and status = 'paid'`,
    [input.orderId]
  );
  const paid = round2(Number(paidSum?.paid || 0));
  if (!noLinesLeft && paid + 0.001 >= newTotal) {
    await db.query(`update orders set payment_status = 'paid' where id = $1`, [
      input.orderId
    ]);
  } else if (!noLinesLeft && paid + 0.001 < newTotal) {
    await db.query(`update orders set payment_status = 'pending' where id = $1`, [
      input.orderId
    ]);
  }

  return {
    orderId: input.orderId,
    orderNumber: order.order_number,
    beforeTotal,
    afterTotal: newTotal,
    refundAmount,
    cancelled: noLinesLeft,
    changes,
    note: input.note || null
  };
}
