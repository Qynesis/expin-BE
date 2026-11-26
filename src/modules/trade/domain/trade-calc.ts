/**
 * Imports, exports and customs – the app's calc/shipments.ts, calc/customs.ts and tradeCatalog.ts,
 * as pure functions (docs 04 §4.8, §4.20b, §4.23).
 *
 *   landed (import)  usd × rate + Σ costs that are not recoverable (VAT/AT/AIT claimed back stay out)
 *   per unit         landed ÷ qty – the product's cost when the goods reach the warehouse
 *   steps            import lc → shipped → port → customs → warehouse; export contract → ready → customs → shipped → paid
 *                    each in date order, never in the future
 *   duty (BD)        CIF + 1% landing = AV; CD, RD on AV; SD on AV+CD+RD; VAT, AT on AV+CD+RD+SD; AIT on AV
 *   duty (others)    CIF = AV; duty and excise on AV; VAT on AV + duty + excise
 */
import { DomainError } from '../../../common/errors/domain.error.js';

export type Dir = 'import' | 'export';
export const IMPORT_STEPS = ['lc', 'shipped', 'port', 'customs', 'warehouse'] as const;
export const EXPORT_STEPS = ['contract', 'ready', 'customs', 'shipped', 'paid'] as const;
export type StepKey = (typeof IMPORT_STEPS)[number] | (typeof EXPORT_STEPS)[number];
export const stepKeys = (dir: Dir): readonly StepKey[] => (dir === 'export' ? EXPORT_STEPS : IMPORT_STEPS);
/** The step that moves stock: an import entering the warehouse, an export leaving. */
export const stockStep = (dir: Dir): StepKey => (dir === 'export' ? 'shipped' : 'warehouse');

export const STEP_LABEL: Record<StepKey, (dir: Dir) => string> = {
  lc: () => 'LC opened / order confirmed',
  contract: () => 'Order / contract received',
  ready: () => 'Goods ready and packed',
  shipped: (dir) => (dir === 'export' ? 'Shipped to buyer' : 'Shipped from origin'),
  port: () => 'Arrived at port',
  customs: (dir) => (dir === 'export' ? 'Export customs cleared' : 'Customs cleared'),
  warehouse: () => 'Received in warehouse',
  paid: () => 'Payment realised at bank',
};

/** docs 04 §4.23 stepInOrder: not before an earlier done step, not after a later one. */
export function assertStepInOrder(dir: Dir, steps: Partial<Record<string, string | null>>, key: StepKey, date: string): void {
  const keys = stepKeys(dir);
  const i = keys.indexOf(key);
  if (i < 0) throw DomainError.badRequest('No such step.');
  for (const k of keys.slice(0, i)) {
    const at = steps[k];
    if (at && date < at) throw DomainError.badRequest(`“${STEP_LABEL[key](dir)}” cannot be before “${STEP_LABEL[k](dir)}” on ${at}.`);
  }
  for (const k of keys.slice(i + 1)) {
    const at = steps[k];
    if (at && date > at) throw DomainError.badRequest(`“${STEP_LABEL[key](dir)}” cannot be after “${STEP_LABEL[k](dir)}” on ${at}.`);
  }
}

export const CUSTOMS_STAGES = ['docs', 'boe', 'assess', 'duty', 'exam', 'release'] as const;
export type CustomsStage = (typeof CUSTOMS_STAGES)[number];

export interface ShipmentFacts { direction: Dir; qty: number; usd: number; rate: number; unitCost?: number | null; productCost?: number | null; sourcePerUnit?: number | null; costs: { amount: number; recoverable: boolean }[]; steps: Partial<Record<string, string | null>> }

const r2 = (n: number) => Math.round(n * 100) / 100;

export function shipmentCalc(s: ShipmentFacts) {
  const exp = s.direction === 'export';
  const keys = stepKeys(s.direction);
  const invoiceTk = r2(s.usd * s.rate);
  const extra = r2(s.costs.filter((c) => !c.recoverable).reduce((a, c) => a + c.amount, 0));
  const landed = exp ? extra : r2(invoiceTk + extra);
  const goodsCost = exp ? r2(s.qty * (s.unitCost ?? s.sourcePerUnit ?? s.productCost ?? 0)) : 0;
  const done = keys.filter((k) => s.steps[k]);
  return {
    invoiceTk, extra, landed, goodsCost,
    margin: exp ? r2(invoiceTk - extra - goodsCost) : 0,
    perUnit: s.qty > 0 ? landed / s.qty : 0,
    last: done[done.length - 1] ?? null,
    next: keys.find((k) => !s.steps[k]) ?? null,
    done: done.length,
  };
}

// ------------------------------------------------------------------ Incoterms and regimes
export const INCOTERMS: Record<string, { freight: 'buyer' | 'seller'; insurance: 'buyer' | 'seller'; seaOnly?: boolean; inland: string }> = {
  EXW: { freight: 'buyer', insurance: 'buyer', inland: 'FCA' }, FCA: { freight: 'buyer', insurance: 'buyer', inland: 'FCA' },
  FAS: { freight: 'buyer', insurance: 'buyer', seaOnly: true, inland: 'FCA' }, FOB: { freight: 'buyer', insurance: 'buyer', seaOnly: true, inland: 'FCA' },
  CFR: { freight: 'seller', insurance: 'buyer', seaOnly: true, inland: 'CPT' }, CIF: { freight: 'seller', insurance: 'seller', seaOnly: true, inland: 'CIP' },
  CPT: { freight: 'seller', insurance: 'buyer', inland: 'CPT' }, CIP: { freight: 'seller', insurance: 'seller', inland: 'CIP' },
  DAP: { freight: 'seller', insurance: 'seller', inland: 'DAP' }, DPU: { freight: 'seller', insurance: 'seller', inland: 'DPU' }, DDP: { freight: 'seller', insurance: 'seller', inland: 'DDP' },
};
export const PAYMENT_TERMS = ['lc-sight', 'lc-usance', 'tt-advance', 'tt-after', 'cad', 'da', 'contract', 'open'] as const;
export const MODES = ['sea', 'air', 'road', 'rail', 'courier'] as const;

export type DutyKey = 'cd' | 'rd' | 'sd' | 'vat' | 'ait' | 'at' | 'excise';
export interface Regime { code: 'BD' | 'GCC' | 'GEN'; duties: readonly (readonly [DutyKey, string])[]; landingPct: number; insurancePct: number; recoverable: DutyKey[] }
export const REGIMES: Record<'BD' | 'GCC' | 'GEN', Regime> = {
  BD: { code: 'BD', duties: [['cd', 'Customs duty (CD)'], ['rd', 'Regulatory duty (RD)'], ['sd', 'Supplementary duty (SD)'], ['vat', 'VAT'], ['ait', 'Advance income tax (AIT)'], ['at', 'Advance tax (AT)']], landingPct: 1, insurancePct: 1, recoverable: ['vat', 'at', 'ait'] },
  GCC: { code: 'GCC', duties: [['cd', 'Customs duty'], ['excise', 'Excise tax'], ['vat', 'Import VAT']], landingPct: 0, insurancePct: 0, recoverable: ['vat'] },
  GEN: { code: 'GEN', duties: [['cd', 'Customs duty'], ['excise', 'Excise'], ['vat', 'Import VAT / GST']], landingPct: 0, insurancePct: 0, recoverable: ['vat'] },
};
/** The company's country (Company.taxSettings.country) decides the customs regime; Bangladesh when unset. */
export function regimeFor(country: string | null | undefined): Regime {
  const c = country || 'BD';
  if (c === 'BD') return REGIMES.BD;
  if (c === 'AE' || c === 'SA') return REGIMES.GCC;
  return REGIMES.GEN;
}

export function dutyQuote(p: { invoiceTk: number; freightTk: number; insuranceTk: number; exportShipment?: boolean; rates: Partial<Record<DutyKey, number>>; avOverride?: number; regime: Regime; procedure?: string | null }) {
  const regime = p.regime;
  const cif = p.invoiceTk + p.freightTk + p.insuranceTk;
  const landing = p.exportShipment ? 0 : cif * (regime.landingPct / 100);
  const av = (p.avOverride || 0) > 0 ? (p.avOverride as number) : p.exportShipment ? p.invoiceTk : cif + landing;
  const r = (k: DutyKey) => (Number(p.rates[k]) || 0) / 100;
  const amounts: Partial<Record<DutyKey, number>> = {};
  if (regime.code === 'BD') {
    const cd = av * r('cd');
    const rd = av * r('rd');
    const sd = (av + cd + rd) * r('sd');
    const vatBase = av + cd + rd + sd;
    Object.assign(amounts, { cd, rd, sd, vat: vatBase * r('vat'), ait: av * r('ait'), at: vatBase * r('at') });
  } else {
    const cd = av * r('cd');
    const excise = av * r('excise');
    Object.assign(amounts, { cd, excise, vat: (av + cd + excise) * r('vat') });
  }
  const duties = regime.duties.map(([key, label]) => ({ key, label, rate: Number(p.rates[key]) || 0, amount: Math.round(amounts[key] || 0) })).filter((x) => x.rate > 0);
  const all = duties.reduce((a, x) => a + x.amount, 0);
  const suspended = !p.exportShipment && (p.procedure === 'freezone' || p.procedure === 'transit');
  const reexport = !p.exportShipment && p.procedure === 'reexport';
  const deposit = reexport ? duties.filter((x) => x.key === 'cd' || x.key === 'excise').reduce((a, x) => a + x.amount, 0) : 0;
  const rec = duties.filter((x) => regime.recoverable.includes(x.key)).reduce((a, x) => a + x.amount, 0);
  return {
    cif: Math.round(cif), landing: Math.round(landing), av: Math.round(av), duties,
    dutyTotal: suspended ? 0 : reexport ? deposit : all,
    costDuty: suspended || reexport ? 0 : all - rec,
    recoverable: suspended || reexport ? 0 : rec,
    tti: av ? Math.round((all / av) * 1000) / 10 : 0, suspended, deposit,
  };
}

/** Customs valuation for a shipment: freight and insurance count only when the terms leave them to us. */
export function customsValuation(s: { direction: Dir; usd: number; rate: number; costs: { type: string; amount: number }[] }, trade: { incoterm?: string; freight?: number; insurance?: number } | null, regime: Regime) {
  const invoiceTk = s.usd * s.rate;
  const term = trade?.incoterm ? INCOTERMS[trade.incoterm] : null;
  const costOf = (re: RegExp) => s.costs.filter((c) => re.test(c.type)).reduce((a, c) => a + c.amount, 0);
  const freightTk = term?.freight === 'seller' ? 0 : trade?.freight != null ? trade.freight * s.rate : costOf(/freight/i);
  const knownIns = trade?.insurance != null ? trade.insurance * s.rate : costOf(/^insurance/i);
  const insuranceAssumed = term?.insurance !== 'seller' && !knownIns && s.direction !== 'export' && regime.insurancePct > 0;
  const insuranceTk = term?.insurance === 'seller' ? 0 : knownIns || (insuranceAssumed ? (invoiceTk + freightTk) * (regime.insurancePct / 100) : 0);
  return { invoiceTk, freightTk, insuranceTk, insuranceAssumed };
}

/** Cost group from the cost name (tradeCatalog.groupOf) when the app does not send one. */
export function groupOf(type: string): string {
  if (/duty|vat|tax|ait|\(cd\)|\(rd\)|\(sd\)|deposit/i.test(type)) return 'duty';
  if (/freight|insurance/i.test(type)) return 'freight';
  if (/bank|lc /i.test(type)) return 'bank';
  if (/port|demurrage|detention/i.test(type)) return 'port';
  if (/c&f|clear/i.test(type)) return 'clearance';
  if (/transport/i.test(type)) return 'inland';
  return 'other';
}
