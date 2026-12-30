import { loadEnv } from '../../../core/config/env.js';
import { ALLOWED_TYPES } from '../domain/file-types.js';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.error.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { levelFor, type PageId } from '../../roles/domain/permissions.js';
import type { AttachDto, AttachTarget } from '../dto/files.dto.js';

/** What a payment keeps about each file (docs 04 §4.19). */
export interface AttachmentRef {
  id: string;
  name: string;
  type: string;
  size: number;
}

export async function collectionReceipts(tx: Tx, who: AuthUser, ids: string[]) {
  if (!ids.length) return [];
  const files = await tx.storedFile.findMany({
    where: { id: { in: ids }, uploadedBy: who.userId },
    select: { id: true, name: true, type: true, size: true },
  });
  if (files.length !== ids.length) throw DomainError.badRequest('Choose distinct receipts uploaded by you.');
  const max = loadEnv().FILE_MAX_BYTES;
  if (files.some(f => !ALLOWED_TYPES.some(type => type === f.type) || f.size <= 0 || f.size > max))
    throw DomainError.badRequest('Invalid receipt type or size.');
  return ids.map(id => files.find(f => f.id === id)!);
}

export const MAX_ATTACHMENTS = 10;

/**
 * Every payment that can carry receipts, the screen whose edit right is needed, and its table.
 * Adding a new kind of payment = one line here.
 */
const TARGETS: Record<AttachTarget, { pages: PageId[]; model: Prisma.ModelName }> = {
  collection: { pages: ['cashbook', 'sell'], model: 'Collection' },
  supplierPayment: { pages: ['suppliers'], model: 'SupplierPayment' },
  factoryPayment: { pages: ['factory-orders'], model: 'FactoryPayment' },
  expense: { pages: ['expenses'], model: 'Expense' },
  advance: { pages: ['employees'], model: 'Advance' },
  investorTxn: { pages: ['investors'], model: 'InvestorTxn' },
  transfer: { pages: ['cashbook'], model: 'AccountTransfer' },
  taxPayment: { pages: ['accounts'], model: 'TaxPayment' },
  expenseEntry: { pages: ['expenses'], model: 'ExpenseEntry' },
};

/** The three calls we need, which every one of those tables has. */
interface AttachableDelegate {
  findUnique(args: { where: { id: string }; select: { attachments: true } }): Promise<{ attachments: Prisma.JsonValue } | null>;
  update(args: { where: { id: string }; data: { attachments: Prisma.InputJsonValue } }): Promise<unknown>;
  count(args: { where: Record<string, unknown> }): Promise<number>;
}
const delegate = (tx: Tx, model: Prisma.ModelName) =>
  tx[(model.charAt(0).toLowerCase() + model.slice(1)) as keyof Tx] as unknown as AttachableDelegate;

export function parseAttachments(raw: Prisma.JsonValue | null | undefined): AttachmentRef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is Prisma.JsonObject => !!a && typeof a === 'object' && !Array.isArray(a) && typeof (a as Prisma.JsonObject).id === 'string')
    // stored JSON could hold anything: keep only values of the right type
    .map((a) => ({
      id: a.id as string,
      name: typeof a.name === 'string' ? a.name : '',
      type: typeof a.type === 'string' ? a.type : '',
      size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : 0,
    }));
}

/**
 * Point 8: money receipts, bank slips and challans kept with the payment they prove.
 * Detaching keeps the stored file for the audit trail (docs 04 §4.19).
 */
@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertCanEdit(who: AuthUser, target: AttachTarget): void {
    if (!TARGETS[target].pages.some((p) => levelFor(roleOf(who), who.employeeId, p) === 'edit')) {
      throw DomainError.forbidden('Your role cannot change this payment.');
    }
  }

  /** File ids → attachment list, for services that create a payment with receipts in one go. */
  async refsFor(tx: Tx, fileIds: string[]): Promise<AttachmentRef[]> {
    const unique = [...new Set(fileIds)];
    if (unique.length > MAX_ATTACHMENTS) throw DomainError.badRequest(`At most ${MAX_ATTACHMENTS} files per payment.`);
    if (unique.length === 0) return [];
    const files = await tx.storedFile.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, type: true, size: true } });
    if (files.length !== unique.length) throw DomainError.badRequest('One of the attached files was not found. Upload it again.');
    return unique.map((id) => files.find((f) => f.id === id)!);
  }

  /** Lock the payment row, read its list, write the new list. */
  private change(who: AuthUser, dto: AttachDto, edit: (list: AttachmentRef[], tx: Tx) => Promise<AttachmentRef[]>, action: string) {
    this.assertCanEdit(who, dto.target);
    const { model } = TARGETS[dto.target];
    return this.prisma.tx(async (tx) => {
      // the table name comes from TARGETS above, never from the request
      await tx.$executeRawUnsafe(`SELECT 1 FROM "${model}" WHERE id = $1::uuid FOR UPDATE`, dto.id);
      const row = await delegate(tx, model).findUnique({ where: { id: dto.id }, select: { attachments: true } });
      if (!row) throw DomainError.notFound('That payment');
      const next = await edit(parseAttachments(row.attachments), tx);
      await delegate(tx, model).update({ where: { id: dto.id }, data: { attachments: next as unknown as Prisma.InputJsonValue } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action, target: `${dto.target}:${dto.id}`, detail: { file: dto.file } });
      return { attachments: next };
    });
  }

  attach(who: AuthUser, dto: AttachDto) {
    return this.change(who, dto, async (list, tx) => {
      if (list.some((a) => a.id === dto.file)) return list;
      if (list.length >= MAX_ATTACHMENTS) throw DomainError.badRequest(`At most ${MAX_ATTACHMENTS} files per payment.`);
      const refs = dto.target === 'collection' ? await collectionReceipts(tx, who, [dto.file]) : await this.refsFor(tx, [dto.file]);
      return [...list, ...refs];
    }, 'file.attached');
  }

  detach(who: AuthUser, dto: AttachDto) {
    return this.change(who, dto, async (list) => list.filter((a) => a.id !== dto.file), 'file.detached');
  }

  /**
   * Is the file on any payment? One query over all nine tables (each uses its GIN index from
   * prisma/sql/03_indexes.sql) instead of nine round trips. A file in use cannot be deleted.
   */
  async isAttached(tx: Tx, fileId: string): Promise<boolean> {
    const probe = JSON.stringify([{ id: fileId }]);
    const sql = Object.values(TARGETS)
      .map(({ model }) => `EXISTS (SELECT 1 FROM "${model}" WHERE attachments @> $1::jsonb)`) // table names from TARGETS, never from input
      .join(' OR ');
    const [row] = await tx.$queryRawUnsafe<{ used: boolean }[]>(`SELECT (${sql}) AS used`, probe);
    return row.used;
  }
}
