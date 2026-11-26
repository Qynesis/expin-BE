-- CreateIndex
CREATE INDEX "transfer_files" ON "AccountTransfer" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "advance_files" ON "Advance" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "collection_files" ON "Collection" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "dealer_name_trgm" ON "Dealer" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "expense_files" ON "Expense" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "expense_entry_files" ON "ExpenseEntry" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "factory_payment_files" ON "FactoryPayment" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "investor_txn_files" ON "InvestorTxn" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "product_name_trgm" ON "Product" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "supplier_name_trgm" ON "Supplier" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "supplier_payment_files" ON "SupplierPayment" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "tax_payment_files" ON "TaxPayment" USING GIN ("attachments" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "user_name_trgm" ON "User" USING GIN ("name" gin_trgm_ops);
