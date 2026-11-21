import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const code = "VAS20260159-0001";
const items = await c.query(
  `select i.id, i.unit_code, i.barcode, i.status, i.shop_id, i.bill_id, i.seq,
          i.color, i.tag, i.date_sold, i.damage_detail, i.source_return_id,
          p.name, p.sku as family_sku, p.status as product_status, p.price,
          s.name as shop_name
   from product_items i
   join products p on p.id = i.product_id
   left join shops s on s.id = i.shop_id
   where upper(i.unit_code) = $1 or upper(i.barcode) = $1
      or upper(i.unit_code) like 'VAS20260159%'
      or upper(p.sku) = 'VAS20260159'`,
  [code]
);
console.log(JSON.stringify(items.rows, null, 2));
await c.end();
