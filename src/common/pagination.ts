import type { PageQuery } from './validation.js';

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
  pages: number;
}

export const skipTake = (q: Pick<PageQuery, 'page' | 'size'>) => ({ skip: (q.page - 1) * q.size, take: q.size });

export const toPage = <T>(items: T[], total: number, q: Pick<PageQuery, 'page' | 'size'>): Page<T> => ({
  items,
  page: q.page,
  size: q.size,
  total,
  pages: Math.max(1, Math.ceil(total / q.size)),
});
