import { query, queryOne } from "./db/pool";
import { resolveMediaUrl } from "./product-image-storage";
import {
  ensureProductUnitsSchema,
  listSellableColourOptions,
  lookupNextSellableUnit,
  lookupUnitByCode,
  lookupUnitsPartial
} from "./product-units";
export const WALK_IN_EMAIL = "pos@vasritha.local";
export const WALK_IN_NAME = "Walk-in Customer";

let posSchemaReady = false;

export async function ensurePosSchema() {
  if (posSchemaReady) return;
  await query(`
    alter table public.orders
      add column if not exists discount_amount numeric(12,2) not null default 0
  `);
  await query(`
    alter table public.orders
      add column if not exists channel text not null default 'online'
  `);
  await query(`
    alter table public.orders
      add column if not exists pos_customer_name text
  `);
  await query(`
    alter table public.orders
      add column if not exists pos_customer_phone text
  `);
  await query(`
    alter table public.orders
      add column if not exists pos_customer_email text
  `);
  // Split combined discount_amount for invoice labels (Discount vs Exchange credit).
  await query(`
    alter table public.orders
      add column if not exists cashier_discount_amount numeric(12,2) not null default 0
  `);
  await query(`
    alter table public.orders
      add column if not exists exchange_credit_amount numeric(12,2) not null default 0
  `);
  await query(`
    alter table public.orders
      add column if not exists created_by uuid references public.users(id) on delete set null
  `);
  await query(`
    create index if not exists orders_created_by_idx on public.orders (created_by)
  `);
  await query(`
    alter table public.orders
      add column if not exists is_amended boolean not null default false
  `);
  await query(`
    alter table public.orders
      add column if not exists amended_at timestamptz
  `);
  await query(`
    alter table public.orders
      add column if not exists amend_note text
  `);
  posSchemaReady = true;
}

/** Normalize Indian mobile: digits only, strip leading 91 if 12 digits. */
export function normalizePosPhone(raw: string) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function validatePosCustomer(input: {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}) {
  const name = String(input.name || "").trim();
  const phone = normalizePosPhone(String(input.phone || ""));
  const emailRaw = String(input.email || "").trim();
  const email = emailRaw || null;

  if (!name) return { error: "Customer name is required" as const };
  if (name.length < 2) return { error: "Enter a valid customer name" as const };
  if (!phone || phone.length !== 10) {
    return { error: "Enter a valid 10-digit mobile number" as const };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid email address" as const };
  }

  return { name, phone, email };
}

export async function getWalkInCustomerId() {
  const existing = await queryOne<{ id: string }>(
    `select id from customers where email = $1`,
    [WALK_IN_EMAIL]
  );
  if (existing) return existing.id;

  const user = await queryOne<{ id: string }>(
    `select id from users where email = $1`,
    [WALK_IN_EMAIL]
  );
  if (user) {
    await query(
      `insert into customers (id, full_name, email, phone)
       values ($1, $2, $3, null)
       on conflict (id) do nothing`,
      [user.id, WALK_IN_NAME, WALK_IN_EMAIL]
    );
    return user.id;
  }

  throw new Error(
    "Walk-in customer missing. Run: npm run db:patch:pos"
  );
}

export type PosSellable = {
  productId: string;
  variantId: string | null;
  itemId?: string | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  variantName: string | null;
  price: number;
  stock: number;
  imageSrc: string | null;
  /** Piece or product colour label. */
  color?: string | null;
  /** True when colours must be chosen at POS for name/SKU search (not piece barcode). */
  isMulticolour?: boolean;
};

export type PosColourOption = {
  color: string;
  available: number;
  /** Sellable piece ids for this colour, ordered by seq. */
  itemIds: string[];
  unitCodes: string[];
  barcodes: string[];
  price: number;
};

export async function listPosColourOptions(
  productId: string,
  variantId?: string | null,
  shopId?: string | null
): Promise<PosColourOption[]> {
  await ensureProductUnitsSchema();
  const rows = await listSellableColourOptions(productId, variantId, shopId);
  return rows.map((row) => ({
    color: row.color,
    available: Number(row.available),
    itemIds: Array.isArray(row.item_ids) ? row.item_ids.map(String) : [],
    unitCodes: Array.isArray(row.unit_codes) ? row.unit_codes.map(String) : [],
    barcodes: Array.isArray(row.barcodes) ? row.barcodes.map(String) : [],
    price: Number(row.price)
  }));
}

function mapUnitSellable(unit: {
  product_id: string;
  variant_id: string;
  item_id: string;
  name: string;
  unit_code: string;
  barcode: string;
  tag: string;
  color: string | null;
  price: string;
  image_path: string | null;
}): PosSellable {
  return {
    productId: unit.product_id,
    variantId: unit.variant_id,
    itemId: unit.item_id,
    name: unit.name,
    sku: unit.unit_code,
    barcode: unit.barcode,
    variantName: unit.tag,
    price: Number(unit.price),
    stock: 1,
    imageSrc: unit.image_path ? resolveMediaUrl(unit.image_path) : null,
    color: unit.color || null,
    // Piece already identifies colour — never prompt.
    isMulticolour: false
  };
}

export async function nextSellablePiece(input: {
  productId: string;
  variantId?: string | null;
  shopId?: string | null;
  excludeItemIds?: string[];
}): Promise<PosSellable | null> {
  await ensureProductUnitsSchema();
  const unit = await lookupNextSellableUnit(input);
  return unit ? mapUnitSellable(unit) : null;
}

export async function lookupSellable(
  q: string,
  shopId?: string | null
): Promise<PosSellable[]> {
  const term = q.trim();
  if (!term) return [];

  await ensureProductUnitsSchema();

  const exact = term.toUpperCase();
  const like = `%${term}%`;

  const unit = await lookupUnitByCode(exact, shopId).catch(() => null);
  if (unit) {
    return [mapUnitSellable(unit)];
  }

  const stockExpr = shopId
    ? `coalesce((
         select s.stock_quantity from shop_variant_stock s
         where s.variant_id = pv.id and s.shop_id = $2
       ), 0)`
    : `pv.stock_quantity`;

  // Prefer exact barcode / SKU matches first.
  const exactRows = await query<{
    product_id: string;
    variant_id: string | null;
    name: string;
    product_sku: string | null;
    product_barcode: string | null;
    product_color: string | null;
    is_multicolour: boolean;
    variant_name: string | null;
    variant_sku: string | null;
    variant_barcode: string | null;
    product_price: string;
    variant_price: string | null;
    product_stock: number;
    variant_stock: number | null;
    image_path: string | null;
  }>(
    `select
       p.id as product_id,
       pv.id as variant_id,
       p.name,
       p.sku as product_sku,
       p.barcode as product_barcode,
       nullif(trim(p.color), '') as product_color,
       coalesce(p.is_multicolour, false) as is_multicolour,
       pv.name as variant_name,
       pv.sku as variant_sku,
       pv.barcode as variant_barcode,
       p.price as product_price,
       pv.price as variant_price,
       p.stock_quantity as product_stock,
       ${stockExpr} as variant_stock,
       (
         select pi.storage_path from product_images pi
         where pi.product_id = p.id
         order by
           case when coalesce(pi.image_kind::text, 'website') = 'internal' then 0 else 1 end,
           pi.sort_order asc
         limit 1
       ) as image_path
     from products p
     left join product_variants pv on pv.product_id = p.id
     where p.status = 'active'
       and (
         upper(coalesce(p.barcode, '')) = $1
         or upper(coalesce(p.sku, '')) = $1
         or upper(coalesce(pv.barcode, '')) = $1
         or upper(coalesce(pv.sku, '')) = $1
       )
     order by p.name asc, pv.name asc nulls first
     limit 20`,
    shopId ? [exact, shopId] : [exact]
  );

  if (exactRows.length) {
    return exactRows.map(mapSellable);
  }

  // Partial piece codes / serial (0001, 001) / piece colour
  const partialUnits = await lookupUnitsPartial(term, shopId, 20).catch(() => []);
  const unitHits = partialUnits.map(mapUnitSellable);
  const seenProducts = new Set(unitHits.map((row) => row.productId));

  const fuzzyParams = shopId ? [like, shopId] : [like];
  const fuzzyStockExpr = shopId
    ? `coalesce((
         select s.stock_quantity from shop_variant_stock s
         where s.variant_id = pv.id and s.shop_id = $2
       ), 0)`
    : `pv.stock_quantity`;

  const fuzzy = await query<{
    product_id: string;
    variant_id: string | null;
    name: string;
    product_sku: string | null;
    product_barcode: string | null;
    product_color: string | null;
    is_multicolour: boolean;
    variant_name: string | null;
    variant_sku: string | null;
    variant_barcode: string | null;
    product_price: string;
    variant_price: string | null;
    product_stock: number;
    variant_stock: number | null;
    image_path: string | null;
  }>(
    `select
       p.id as product_id,
       pv.id as variant_id,
       p.name,
       p.sku as product_sku,
       p.barcode as product_barcode,
       nullif(trim(p.color), '') as product_color,
       coalesce(p.is_multicolour, false) as is_multicolour,
       pv.name as variant_name,
       pv.sku as variant_sku,
       pv.barcode as variant_barcode,
       p.price as product_price,
       pv.price as variant_price,
       p.stock_quantity as product_stock,
       ${fuzzyStockExpr} as variant_stock,
       (
         select pi.storage_path from product_images pi
         where pi.product_id = p.id
         order by
           case when coalesce(pi.image_kind::text, 'website') = 'internal' then 0 else 1 end,
           pi.sort_order asc
         limit 1
       ) as image_path
     from products p
     left join product_variants pv on pv.product_id = p.id
     left join categories c on c.id = p.category_id
     left join subcategories sc on sc.id = p.subcategory_id
     where p.status = 'active'
       and (
         p.name ilike $1
         or coalesce(p.sku, '') ilike $1
         or coalesce(p.barcode, '') ilike $1
         or coalesce(p.tag, '') ilike $1
         or coalesce(p.short_name, '') ilike $1
         or coalesce(p.color, '') ilike $1
         or coalesce(pv.sku, '') ilike $1
         or coalesce(pv.barcode, '') ilike $1
         or coalesce(pv.name, '') ilike $1
         or coalesce(c.name, '') ilike $1
         or coalesce(sc.name, '') ilike $1
         or exists (
           select 1 from product_items i
           where i.product_id = p.id
             and i.status = 'to_sell'
             and ($2::uuid is null or i.shop_id = $2::uuid)
             and (
               i.unit_code ilike $1
               or i.barcode ilike $1
               or coalesce(i.color, '') ilike $1
             )
         )
       )
     order by p.name asc, pv.name asc nulls first
     limit 30`,
    [like, shopId || null]
  );

  // Digit / code fragment searches: prefer matching pieces first.
  const prefersPieces =
    unitHits.length > 0 &&
    (/^\d+$/.test(term) || /[A-Za-z0-9]{3,}/.test(term));

  const productHits = fuzzy
    .map(mapSellable)
    .filter((row) => !seenProducts.has(row.productId));

  if (prefersPieces) {
    return [...unitHits, ...productHits].slice(0, 20);
  }

  // Colour / category / name: product rows first, then leftover pieces.
  return [...productHits, ...unitHits].slice(0, 20);
}

function mapSellable(row: {
  product_id: string;
  variant_id: string | null;
  name: string;
  product_sku: string | null;
  product_barcode: string | null;
  product_color: string | null;
  is_multicolour: boolean;
  variant_name: string | null;
  variant_sku: string | null;
  variant_barcode: string | null;
  product_price: string;
  variant_price: string | null;
  product_stock: number;
  variant_stock: number | null;
  image_path: string | null;
}): PosSellable {
  const hasVariant = Boolean(row.variant_id);
  return {
    productId: row.product_id,
    variantId: row.variant_id,
    itemId: null,
    name: row.name,
    sku: hasVariant ? row.variant_sku || row.product_sku : row.product_sku,
    barcode: hasVariant ? row.variant_barcode || row.product_barcode : row.product_barcode,
    variantName: row.variant_name,
    price: Number(hasVariant && row.variant_price != null ? row.variant_price : row.product_price),
    stock: Number(
      hasVariant && row.variant_stock != null ? row.variant_stock : row.product_stock
    ),
    imageSrc: row.image_path ? resolveMediaUrl(row.image_path) : null,
    color: row.is_multicolour ? null : row.product_color,
    isMulticolour: Boolean(row.is_multicolour)
  };
}
