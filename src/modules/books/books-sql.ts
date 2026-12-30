/**
 * Every table the books are made of, read in ONE round trip to the database: one statement that
 * returns `{ "<table>": [rows…] }` as JSON. Postgres does the work; Node only maps the rows.
 *
 * Raw JSON is what we want here: enum values come back as stored ('import', 'on-the-way', 'Fuel' –
 * the app's own words), DATE columns as 'YYYY-MM-DD', money as plain numbers.
 *
 * Secrets never leave the database through this: User is read column by column (no password hash);
 * sessions, reset codes, integration keys and the audit log are not part of the books.
 */

/** table → the SELECT list (default every column). */
export const BOOK_TABLES: Record<string, string> = {
  Company: '*',
  User: 'id, name, email, "roleId", "employeeId", status',
  Role: '*',
  FieldDef: '*',
  Counter: '*',
  Category: '*',
  Product: '*',
  ProductSupplier: '*',
  RecipeLine: '*',
  StockAdjustment: '*',
  Production: '*',
  ProductionMaterial: '*',
  Factory: '*',
  FactoryEstimate: '*',
  EstimateMaterial: '*',
  FactoryOrder: '*',
  OrderMaterial: '*',
  FactoryReceipt: '*',
  FactoryBill: '*',
  FactoryPayment: '*',
  OrderAmendment: '*',
  MaterialSettlement: '*',
  Supplier: '*',
  Purchase: '*',
  SupplierPayment: '*',
  Shipment: '*',
  ShipmentStep: '*',
  ShipmentCost: '*',
  CustomsInfo: '*',
  Dealer: '*',
  SalesQuote: '*',
  QuoteLine: '*',
  Invoice: '*',
  InvoiceLine: '*',
  InvoiceTax: '*',
  InvoiceOfficeCost: '*',
  SubInvoice: '*',
  SubInvoiceLine: '*',
  Delivery: '*',
  DeliveryLine: '*',
  SalesReturn: '*',
  ReturnLine: '*',
  Collection: '*',
  MessageLog: '*',
  Expense: '*',
  Vehicle: '*',
  VehiclePaper: '*',
  Trip: '*',
  Advance: '*',
  Employee: '*',
  JobEvent: '*',
  PayrollRun: '*',
  PayrollLine: '*',
  FixedAsset: '*',
  AssetDepreciation: '*',
  Investor: '*',
  InvestorTxn: '*',
  ProfitDistribution: '*',
  AccountTransfer: '*',
  TaxRate: '*',
  TaxPayment: '*',
  ChangeNote: '*',
  AccountHead: '*',
  ExpenseAccount: '*',
  ExpenseEntry: '*',
  Parcel: '*',
  ParcelEvent: '*',
  WarehouseSite: '*',
  WorkDay: '*',
  StockTransfer: '*',
  LeaveRequest: '*',
  WorkPlace: '*',
  StaffTransfer: '*',
  WorkReport: '*',
  ReportReply: '*',
};

// oxlint-disable-next-line typescript/no-explicit-any -- raw JSON rows, mapped field by field in books-projection.ts
export type BookRows = Record<keyof typeof BOOK_TABLES, Record<string, any>[]>;

/**
 * jsonb_build_object takes at most 100 arguments (50 tables), so the tables are built in groups
 * and merged with ||. Table names come from the constant above, never from a request.
 */
export function booksSql(): string {
  const parts = Object.entries(BOOK_TABLES).map(
    ([t, cols]) => `'${t}', COALESCE((SELECT jsonb_agg(x) FROM (SELECT ${cols} FROM "${t}") x), '[]'::jsonb)`,
  );
  const groups: string[] = [];
  for (let i = 0; i < parts.length; i += 40) groups.push(`jsonb_build_object(${parts.slice(i, i + 40).join(', ')})`);
  return `SELECT (${groups.join(' || ')}) AS books`;
}
