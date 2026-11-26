import { Module } from '@nestjs/common';
import { PeopleController } from './controllers/people.controller.js';
import { PresenceService } from './services/presence.service.js';
import { StaffService } from './services/staff.service.js';

/** Employees, pay, workplaces, attendance, leave, written reports and My work. */
@Module({ controllers: [PeopleController], providers: [StaffService, PresenceService], exports: [StaffService] })
export class PeopleModule {}
