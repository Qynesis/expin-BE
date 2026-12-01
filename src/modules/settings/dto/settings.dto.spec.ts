import { describe, expect, it } from 'vitest';
import { AccountHeadSchema, CourierSettingsSchema, FieldSchema, HeadListQuery, MessagingSettingsSchema } from './settings.dto.js';
import { CategorySchema } from '../../products/dto/categories.dto.js';

describe('settings DTOs', () => {
  it('a list field needs options; other fields drop them', () => {
    expect(FieldSchema.safeParse({ entity: 'dealer', label: 'Licence', type: 'select', options: [] }).success).toBe(false);
    expect(FieldSchema.parse({ entity: 'dealer', label: 'Licence' })).toEqual({ entity: 'dealer', label: 'Licence', type: 'text', options: [] });
    expect(FieldSchema.safeParse({ entity: 'employee', label: 'X' }).success).toBe(false); // not a custom entity in the database
  });

  it('account heads: a name is required, group defaults to expense', () => {
    expect(AccountHeadSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(AccountHeadSchema.parse({ name: 'Rent' })).toMatchObject({ name: 'Rent', group: 'expense', code: '' });
    expect(HeadListQuery.parse({ archived: 'false' })).toEqual({ archived: false });
  });

  it('courier and messaging settings fill their defaults', () => {
    expect(CourierSettingsSchema.parse({ provider: 'steadfast' })).toEqual({ provider: 'steadfast', autoBook: false, testMode: false });
    expect(CourierSettingsSchema.safeParse({ provider: 'fedex' }).success).toBe(false);
    expect(MessagingSettingsSchema.parse({})).toEqual({ whatsapp: 'link', sms: 'off', auto: {}, reminderDays: 7, templates: {}, testMode: false });
    expect(MessagingSettingsSchema.safeParse({ auto: { invoice: ['fax'] } }).success).toBe(false);
  });

  it('categories: an empty parent means top level', () => {
    expect(CategorySchema.parse({ name: 'Oil', parentId: '' })).toEqual({ name: 'Oil', parentId: null });
  });
});
