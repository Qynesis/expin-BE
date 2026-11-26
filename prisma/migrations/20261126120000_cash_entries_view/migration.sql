-- exin-be: every movement of money, derived from the records (the app's calc/cashbook.ts cashEntries).
-- The cashbook, account balances and reports read this one view, so they can never disagree.
-- Return and closed-remainder credits are not cash and never appear. Sample bills never appear.
CREATE VIEW v_cash_entries AS
SELECT i.date, i."createdAt" AS at,
       d.name || ' · ' || CASE WHEN i.received < i.total THEN 'part payment' ELSE 'payment' END || ' on ' || i.no AS details,
       'Sales'::text AS head, i.received AS "in", 0::numeric AS "out", i.method, NULL::text AS target, i.id AS "refId"
FROM "Invoice" i JOIN "Dealer" d ON d.id = i."dealerId"
WHERE i.status = 'final' AND NOT i.sample AND i.received > 0
UNION ALL
SELECT c.date, c."createdAt", d.name || ' · due collection', 'Collection', c.amount, 0, c.method, 'collection', c.id
FROM "Collection" c JOIN "Dealer" d ON d.id = c."dealerId"
UNION ALL
SELECT e.date, e."createdAt", COALESCE(NULLIF(e.details, ''), e.head || ' expense'), e.head || ' expense', 0, e.amount, e.method, 'expense', e.id
FROM "Expense" e
UNION ALL
SELECT a.date, a."createdAt", 'Salary advance · ' || emp.name, 'Employee expense', 0, a.amount, a.method, 'advance', a.id
FROM "Advance" a JOIN "Employee" emp ON emp.id = a."employeeId"
UNION ALL
SELECT p.date, p."createdAt", s.name || COALESCE(' · ' || NULLIF(pu."billNo", ''), ''), 'Supplier payment', 0, p.amount, p.method, 'supplierPayment', p.id
FROM "SupplierPayment" p JOIN "Supplier" s ON s.id = p."supplierId" LEFT JOIN "Purchase" pu ON pu.id = p."purchaseId"
UNION ALL
SELECT fp.date, fp."createdAt", f.name || ' · ' || COALESCE(NULLIF(fp.note, ''), o.no), 'Factory payment', 0, fp.amount, fp.method, 'factoryPayment', fp.id
FROM "FactoryPayment" fp JOIN "FactoryOrder" o ON o.id = fp."orderId" JOIN "Factory" f ON f.id = o."factoryId"
UNION ALL
-- export proceeds: what the bank actually paid, at its rate, when known
SELECT st.date, s."createdAt", s.no || ' · export proceeds', 'Export sales',
       ROUND(CASE WHEN COALESCE((s.trade->>'realisedFc')::numeric, 0) > 0
                  THEN (s.trade->>'realisedFc')::numeric * COALESCE(NULLIF((s.trade->>'realisedRate')::numeric, 0), s.rate)
                  ELSE s.usd * s.rate END, 2), 0, 'Bank transfer', NULL, s.id
FROM "Shipment" s JOIN "ShipmentStep" st ON st."shipmentId" = s.id AND st.key = 'paid' AND st.date IS NOT NULL
WHERE s.direction = 'export'
UNION ALL
SELECT st.date, s."createdAt", s.no || ' · LC invoice value', 'Import', 0, ROUND(s.usd * s.rate, 2), 'Bank transfer', NULL, s.id
FROM "Shipment" s JOIN "ShipmentStep" st ON st."shipmentId" = s.id AND st.key = 'lc' AND st.date IS NOT NULL
WHERE s.direction = 'import'
UNION ALL
SELECT c.date, c."createdAt", s.no || ' · ' || c.type, CASE WHEN s.direction = 'export' THEN 'Export cost' ELSE 'Import cost' END, 0, c.amount, c.method, NULL, c.id
FROM "ShipmentCost" c JOIN "Shipment" s ON s.id = c."shipmentId"
UNION ALL
SELECT c."refundedOn", c."createdAt", s.no || ' · ' || c.type || ' refunded', 'Import cost', c.amount, 0, c.method, NULL, c.id
FROM "ShipmentCost" c JOIN "Shipment" s ON s.id = c."shipmentId" WHERE c."refundedOn" IS NOT NULL
UNION ALL
SELECT r.date, r."createdAt",
       CASE g.grp WHEN 'salary' THEN 'Salaries · ' WHEN 'commission' THEN 'Sales commission · ' ELSE 'Workers'' wages · ' END || r.month,
       CASE g.grp WHEN 'salary' THEN 'Salary' WHEN 'commission' THEN 'Commission' ELSE 'Wages' END,
       0, g.amount, r.method, NULL, r.id
FROM "PayrollRun" r
JOIN (SELECT "runId", CASE WHEN kind IN ('wage', 'contract') THEN 'wages' ELSE kind::text END AS grp, SUM(amount) AS amount
      FROM "PayrollLine" GROUP BY 1, 2) g ON g."runId" = r.id
WHERE g.amount > 0
UNION ALL
SELECT a.date, a."createdAt", 'Fixed asset bought: ' || a.name || ' (' || a.no || ')', 'Fixed asset', 0, a.cost, a."paidFrom", NULL, a.id
FROM "FixedAsset" a WHERE a."paidFrom" <> '' AND a.cost > 0
UNION ALL
SELECT a."disposedOn", a."createdAt", 'Fixed asset sold: ' || a.name || ' (' || a.no || ')', 'Asset sale', a."disposalAmount", 0, COALESCE(a."disposalMethod", 'Cash'), NULL, a.id
FROM "FixedAsset" a WHERE a.status = 'disposed' AND a."disposedOn" IS NOT NULL AND COALESCE(a."disposalAmount", 0) > 0
UNION ALL
SELECT e.date, e."createdAt", ac.name || ' · payment' || COALESCE(' · ' || NULLIF(e.note, ''), ''), ac.head || ' expense', 0, e.amount, e.method, 'expenseEntry', e.id
FROM "ExpenseEntry" e JOIN "ExpenseAccount" ac ON ac.id = e."accountId" WHERE e.kind = 'payment'
UNION ALL
SELECT t.date, t."createdAt", upper(t.kind::text) || ' paid for ' || t.period || COALESCE(' · ' || NULLIF(t.ref, ''), ''), 'VAT and tax paid', 0, t.amount, t.method, 'taxPayment', t.id
FROM "TaxPayment" t
UNION ALL
SELECT x.date, x."createdAt",
       inv.name || CASE x.kind WHEN 'invest' THEN ' · capital added' WHEN 'withdraw' THEN ' · capital taken back' ELSE ' · profit paid' END,
       CASE x.kind WHEN 'invest' THEN 'Investor capital' WHEN 'withdraw' THEN 'Capital returned' ELSE 'Profit to investor' END,
       CASE WHEN x.kind = 'invest' THEN x.amount ELSE 0 END, CASE WHEN x.kind = 'invest' THEN 0 ELSE x.amount END,
       COALESCE(NULLIF(x.method, ''), 'Cash'), 'investorTxn', x.id
FROM "InvestorTxn" x JOIN "Investor" inv ON inv.id = x."investorId" WHERE x.kind IN ('invest', 'withdraw', 'payout');
