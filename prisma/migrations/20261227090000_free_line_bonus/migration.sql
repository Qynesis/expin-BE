-- docs 14 §7b: free products as an offer (10 bought, 1 free). Same rules as the other free lines:
-- price 0, no discount (invoice_line_discount_ok / quote_line_discount_ok already cover it).
ALTER TYPE "FreeLineKind" ADD VALUE 'bonus';
