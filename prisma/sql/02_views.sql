-- Reporting views (docs/backend/02 §2.4). Reports read from these, so services don't load whole tables.

-- what each final bill still has to deliver, per product (closed remainders count as gone)
CREATE VIEW v_invoice_to_go AS
SELECT i.id AS "invoiceId", l."productId",
       SUM(l.qty) - COALESCE((
         SELECT SUM(dl.qty) FROM "Delivery" d JOIN "DeliveryLine" dl ON dl."deliveryId" = d.id
         WHERE d."invoiceId" = i.id AND dl."productId" = l."productId"), 0) AS "toGo"
FROM "Invoice" i JOIN "InvoiceLine" l ON l."invoiceId" = i.id
WHERE i.status = 'final' AND i."stockOnDelivery"
GROUP BY i.id, l."productId";

-- reserved = held for real bills not yet delivered; available = stock − reserved
CREATE VIEW v_product_available AS
SELECT p.id AS "productId", p.stock,
       COALESCE(SUM(t."toGo") FILTER (WHERE NOT i.sample), 0) AS reserved,
       p.stock - COALESCE(SUM(t."toGo") FILTER (WHERE NOT i.sample), 0) AS available
FROM "Product" p
LEFT JOIN v_invoice_to_go t ON t."productId" = p.id AND t."toGo" > 0
LEFT JOIN "Invoice" i ON i.id = t."invoiceId"
GROUP BY p.id, p.stock;

-- daily sales facts (mirrors saleFacts() in shared/domain/calc/sales.ts)
CREATE VIEW v_sale_facts AS
SELECT i.date, i.id AS "invoiceId", i."dealerId", i."soldById",
       l."productId", l.qty, l.price, l.qty * l.price - l.discount AS amount, l.qty * COALESCE(l.cost, 0) AS cost
FROM "Invoice" i JOIN "InvoiceLine" l ON l."invoiceId" = i.id
WHERE i.status = 'final' AND NOT i.sample;
