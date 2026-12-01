/**
 * Business days are Asia/Dhaka days (docs 01 §1.7). The shared calc code (src/shared, the app's own
 * functions) reads "today" from the process clock zone, as the browser does in Bangladesh. Pin the
 * process to Dhaka so a server running in UTC (containers, cloud hosts) agrees with the app between
 * midnight and 6 a.m. – otherwise "today", overdue days and alert ids would differ.
 * Imported first in main.ts; database dates are written as UTC midnights (common/dates.ts), so this
 * changes nothing stored.
 */
import { BUSINESS_TZ } from '../../common/dates.js';

process.env.TZ = BUSINESS_TZ;
