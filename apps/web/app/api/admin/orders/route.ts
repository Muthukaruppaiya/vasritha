import { NextRequest } from "next/server";
import { fail, ok, requireAnyPermission, requirePermission, writeAuditLog } from "../../../../lib/auth/api";
import { query, queryOne } from "../../../../lib/db/pool";
import { ensureOrderCourierSchema } from "../../../../lib/order-courier";
import {
  isAllowedOrderTransition,
  isOrderStatus,
  ORDER_FULFILLMENT_STATUSES,
  orderStatusLabel
} from "../../../../lib/order-status";
import { ensurePosSchema } from "../../../../lib/pos";
import { resolveShopScope } from "../../../../lib/shop-scope";

const FULFILLMENT_STATUSES = new Set<string>(ORDER_FULFILLMENT_STATUSES);

export async function GET(request: NextRequest) {
  const { error, ctx } = await requireAnyPermission(request, [
    "orders:view",
    "orders:manage",
    "orders:fulfill",
    "pos:create"
  ]);
  if (error || !ctx) return error;

  await ensureOrderCourierSchema();
  await ensurePosSchema();

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const channel = searchParams.get("channel");
  const paymentStatus = searchParams.get("paymentStatus");
  const preferredShop = searchParams.get("shopId");
  const amendedRaw = (searchParams.get("amended") || "").trim().toLowerCase();
  const amendedFilter =
    amendedRaw === "1" || amendedRaw === "true" || amendedRaw === "yes"
      ? true
      : amendedRaw === "0" || amendedRaw === "false" || amendedRaw === "no"
        ? false
        : null;
  const qRaw = (searchParams.get("q") || "").trim().replace(/^inv[-\s]*/i, "");
  const q = qRaw.replace(/[%_]/g, "").trim() || null;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get("from") || "")
    ? searchParams.get("from")
    : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get("to") || "")
    ? searchParams.get("to")
    : null;
  const limitRaw = Number(searchParams.get("limit") || "10");
  const offsetRaw = Number(searchParams.get("offset") || "0");
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 10;
  const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;
  const sortAsc = searchParams.get("sort") === "asc";
  const scope = await resolveShopScope(ctx, preferredShop);
  const shopId = scope.mode === "one" ? scope.shopId : preferredShop || null;
  const filters = [status, channel, paymentStatus, shopId, q, from, to, amendedFilter];

  const totalRow = await queryOne<{ c: number; sales_total: string }>(
    `select count(*)::int as c, coalesce(sum(o.total_amount), 0)::text as sales_total
     from orders o
     left join customers c on c.id = o.customer_id
     where ($1::text is null or o.status::text = $1)
       and ($2::text is null or coalesce(o.channel, 'online') = $2)
       and ($3::text is null or o.payment_status::text = $3)
       and ($4::uuid is null or o.shop_id = $4)
       and (
         $5::text is null
         or o.order_number ilike '%' || $5 || '%'
         or coalesce(o.pos_customer_name, '') ilike '%' || $5 || '%'
         or coalesce(c.full_name, '') ilike '%' || $5 || '%'
         or coalesce(o.pos_customer_phone, '') ilike '%' || $5 || '%'
         or coalesce(c.phone, '') ilike '%' || $5 || '%'
         or coalesce(o.pos_customer_email, '') ilike '%' || $5 || '%'
         or coalesce(c.email, '') ilike '%' || $5 || '%'
         or exists (
           select 1 from order_items oi
           where oi.order_id = o.id
             and (
               coalesce(oi.sku, '') ilike '%' || $5 || '%'
               or coalesce(oi.product_name, '') ilike '%' || $5 || '%'
               or coalesce(oi.variant_name, '') ilike '%' || $5 || '%'
             )
         )
         or exists (
           select 1 from product_items i
           where i.bill_id = o.id
             and (
               coalesce(i.unit_code, '') ilike '%' || $5 || '%'
               or coalesce(i.barcode, '') ilike '%' || $5 || '%'
             )
         )
       )
       and ($6::date is null or (o.created_at at time zone 'Asia/Kolkata')::date >= $6::date)
       and ($7::date is null or (o.created_at at time zone 'Asia/Kolkata')::date <= $7::date)
       and ($8::boolean is null or coalesce(o.is_amended, false) = $8)`,
    filters
  );

  const data = await query(
    `select o.id, o.order_number, o.customer_id, o.status, o.payment_status, o.subtotal,
            coalesce(o.discount_amount, 0) as discount_amount,
            o.tax_amount, o.shipping_amount, o.total_amount,
            coalesce(o.channel, 'online') as channel, o.shop_id, o.created_at,
            o.courier_name, o.courier_awb, o.courier_note, o.created_by,
            coalesce(o.is_amended, false) as is_amended,
            o.amended_at,
            o.amend_note,
            coalesce(nullif(o.pos_customer_name, ''), c.full_name) as customer_name,
            coalesce(nullif(o.pos_customer_email, ''), c.email) as customer_email,
            coalesce(nullif(o.pos_customer_phone, ''), c.phone) as customer_phone,
            u.full_name as cashier_name
     from orders o
     left join customers c on c.id = o.customer_id
     left join users u on u.id = o.created_by
     where ($1::text is null or o.status::text = $1)
       and ($2::text is null or coalesce(o.channel, 'online') = $2)
       and ($3::text is null or o.payment_status::text = $3)
       and ($4::uuid is null or o.shop_id = $4)
       and (
         $5::text is null
         or o.order_number ilike '%' || $5 || '%'
         or coalesce(o.pos_customer_name, '') ilike '%' || $5 || '%'
         or coalesce(c.full_name, '') ilike '%' || $5 || '%'
         or coalesce(o.pos_customer_phone, '') ilike '%' || $5 || '%'
         or coalesce(c.phone, '') ilike '%' || $5 || '%'
         or coalesce(o.pos_customer_email, '') ilike '%' || $5 || '%'
         or coalesce(c.email, '') ilike '%' || $5 || '%'
         or exists (
           select 1 from order_items oi
           where oi.order_id = o.id
             and (
               coalesce(oi.sku, '') ilike '%' || $5 || '%'
               or coalesce(oi.product_name, '') ilike '%' || $5 || '%'
               or coalesce(oi.variant_name, '') ilike '%' || $5 || '%'
             )
         )
         or exists (
           select 1 from product_items i
           where i.bill_id = o.id
             and (
               coalesce(i.unit_code, '') ilike '%' || $5 || '%'
               or coalesce(i.barcode, '') ilike '%' || $5 || '%'
             )
         )
       )
       and ($6::date is null or (o.created_at at time zone 'Asia/Kolkata')::date >= $6::date)
       and ($7::date is null or (o.created_at at time zone 'Asia/Kolkata')::date <= $7::date)
       and ($8::boolean is null or coalesce(o.is_amended, false) = $8)
     order by o.created_at ${sortAsc ? "asc" : "desc"}
     limit $9 offset $10`,
    [...filters, limit, offset]
  );
  return ok({
    items: data,
    total: Number(totalRow?.c || 0),
    sales_total: Number(totalRow?.sales_total || 0),
    limit,
    offset
  });
}

export async function PATCH(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    orderId?: string;
    status?: string;
    courier_name?: string | null;
    courier_awb?: string | null;
    courier_note?: string | null;
  } | null;

  if (!body?.orderId) return fail("orderId is required");

  await ensureOrderCourierSchema();

  const hasStatus = body.status != null && String(body.status).trim() !== "";
  const hasCourier =
    "courier_name" in body || "courier_awb" in body || "courier_note" in body;

  if (!hasStatus && !hasCourier) {
    return fail("Provide status and/or courier details");
  }

  if (hasStatus) {
    const nextStatus = String(body.status).toLowerCase().trim();
    if (!isOrderStatus(nextStatus)) {
      return fail(`Invalid order status: ${body.status}`, 400);
    }

    const wantsFulfillment = FULFILLMENT_STATUSES.has(nextStatus);
    const { error, ctx } = wantsFulfillment
      ? await requireAnyPermission(request, ["orders:fulfill", "orders:manage"])
      : await requirePermission(request, "orders:manage");

    if (error || !ctx) return error;

    const before = await queryOne<{ id: string; status: string; shop_id: string | null }>(
      `select id, status, shop_id from orders where id = $1`,
      [body.orderId]
    );
    if (!before) return fail("Order not found", 404);

    const scope = await resolveShopScope(ctx, null);
    if (scope.mode === "one" && before.shop_id && before.shop_id !== scope.shopId) {
      return fail("Order not found", 404);
    }

    const fromStatus = String(before.status || "").toLowerCase();
    if (!isAllowedOrderTransition(fromStatus, nextStatus)) {
      return fail(
        `Invalid status transition: ${orderStatusLabel(fromStatus)} → ${orderStatusLabel(nextStatus)}`,
        400
      );
    }

    const data = await queryOne(
      `update orders
       set status = $2,
           courier_name = coalesce($3, courier_name),
           courier_awb = coalesce($4, courier_awb),
           courier_note = coalesce($5, courier_note)
       where id = $1
       returning *`,
      [
        body.orderId,
        nextStatus,
        body.courier_name !== undefined ? body.courier_name : null,
        body.courier_awb !== undefined ? body.courier_awb : null,
        body.courier_note !== undefined ? body.courier_note : null
      ]
    );

    await writeAuditLog({
      actorUserId: ctx.userId,
      action: "update_status",
      entityType: "orders",
      entityId: body.orderId,
      before,
      after: data
    });

    return ok(data);
  }

  const { error, ctx } = await requireAnyPermission(request, [
    "orders:fulfill",
    "orders:manage"
  ]);
  if (error || !ctx) return error;

  const before = await queryOne<{ shop_id?: string | null }>(
    `select * from orders where id = $1`,
    [body.orderId]
  );
  if (!before) return fail("Order not found", 404);

  const courierScope = await resolveShopScope(ctx, null);
  if (
    courierScope.mode === "one" &&
    before.shop_id &&
    before.shop_id !== courierScope.shopId
  ) {
    return fail("Order not found", 404);
  }

  const data = await queryOne(
    `update orders
     set courier_name = coalesce($2, courier_name),
         courier_awb = coalesce($3, courier_awb),
         courier_note = coalesce($4, courier_note)
     where id = $1
     returning *`,
    [
      body.orderId,
      body.courier_name !== undefined ? body.courier_name : null,
      body.courier_awb !== undefined ? body.courier_awb : null,
      body.courier_note !== undefined ? body.courier_note : null
    ]
  );

  await writeAuditLog({
    actorUserId: ctx.userId,
    action: "update_courier",
    entityType: "orders",
    entityId: body.orderId,
    before,
    after: data
  });

  return ok(data);
}
