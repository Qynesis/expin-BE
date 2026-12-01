import { Module } from '@nestjs/common';
import { AuditLogController } from './controllers/audit-log.controller.js';
import { AuditLogService } from './services/audit-log.service.js';

/** Reading the audit log (writing it is infra/audit). */
@Module({ controllers: [AuditLogController], providers: [AuditLogService] })
export class AuditLogModule {}
