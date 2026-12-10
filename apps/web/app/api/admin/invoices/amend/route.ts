import { NextRequest } from "next/server";
import {
  fail,
  ok,
  requirePermission,
  writeAuditLog
} from "../../../../../lib/auth/api";
import { withTransaction } from "../../../../../lib/db/pool";
import {
  amendInvoiceLines,
  type AmendDisposition,
  type AmendLineInput
} from "../../../../../lib/invoice-amend";
import { INVOICE_AMEND_ROLES } from "../../../../../lib/auth/rbac";
import { ensurePosSchema } from "../../../../../lib/pos";
import { resolveShopScope } from "../../../../../lib/shop-scope";

function canAmend(roles: string[]) {
  return roles.some((role) => INVOICE_AMEND_ROLES.includes(role as (typeof INVOICE_AMEND_ROLES)[number]));
}

export async function POST(request: NextRequest) {
  const { error, ctx } = await requirePermission(request, "invoices:amend");
  if (error || !ctx) return error;
  if (!canAmend(ctx.roles)) {
    return fail("Only Super Admin or Business Owner can amend invoices", 403);
  }

  const body = await request.json().catch(() => null);
  const orderId = String(body?.orderId || "").trim();
  if (!orderId) return fail("orderId is required");

  const rawLines = Array.isArray(body?.lines) ? body.lines : [];
  const lines: AmendLineInput[] = [];
  for (const row of rawLines) {
    const orderItemId = String(row?.orderItemId || "").trim();
    const quantity = Math.trunc(Number(row?.quantity) || 0);
    const disposition = String(row?.disposition || "").trim() as AmendDisposition;
    if (!orderItemId || quantity <= 0) continue;
    if (disposition !== "restock" && disposition !== "damage") {
      return fail("Each line needs disposition: restock or damage");
    }
    const unitCodes = Array.isArray(row?.unitCodes)
      ? row.unitCodes.map((c: unknown) => String(c || "").trim()).filter(Boolean)
      : undefined;
    lines.push({ orderItemId, quantity, disposition, unitCodes });
  }
  if (!lines.length) return fail("Select at least one product quantity to remove");

  const note = body?.note != null ? String(body.note).trim() || null : null;

  try {
    await ensurePosSchema();
    const scope = await resolveShopScope(ctx, body?.shopId ? String(body.shopId) : null);
    const result = await withTransaction(async (db) => {
      if (scope.mode === "one") {
        const orderShop = await db.queryOne<{ shop_id: string | null }>(
          `select shop_id from orders where id = $1`,
          [orderId]
        );
        if (!orderShop) throw new Error("Invoice not found");
        if (orderShop.shop_id && orderShop.shop_id !== scope.shopId) {
          throw new Error("Invoice not found");
        }
      }
      return amendInvoiceLines(db, {
        orderId,
        lines,
        note,
        userId: ctx.userId
      });
    });

    await writeAuditLog({
      actorUserId: ctx.userId,
      action: "invoice_amend",
      entityType: "orders",
      entityId: orderId,
      before: { total: result.beforeTotal },
      after: result
    });

    return ok(result);
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Could not amend invoice", 400);
  }
}
