import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../utils/pagination';

// 1 ... 4 5 6 ... 20
const buildPageItems = (current, total) => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((p) => pages.add(p));
  if (current >= total - 2) [total - 1, total - 2, total - 3].forEach((p) => pages.add(p));

  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const items = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) items.push(`gap-${i}`);
    items.push(p);
  });
  return items;
};

/**
 * Footer pager for server-paginated tables.
 * props: page (1-based), pageSize, count (total rows on the server),
 *        onPageChange(page), onPageSizeChange(size), note (optional small hint), disabled
 */
export default function Pagination({
  page,
  pageSize,
  count,
  onPageChange,
  onPageSizeChange,
  note = '',
  disabled = false
}) {
  const total = Math.max(0, Number(count) || 0);
  const safePageSize = Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  const first = total === 0 ? 0 : (current - 1) * safePageSize + 1;
  const last = Math.min(current * safePageSize, total);
  const items = buildPageItems(current, totalPages);

  const buttonBase =
    'min-w-[30px] h-[30px] px-2 rounded-lg border text-[11px] font-black transition-all active:scale-95 cursor-pointer disabled:cursor-not-allowed';

  return (
    <div className="px-4 sm:px-5 py-3 border-t border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
      <div>
        <span className="text-[11px] text-gray-500 font-bold block">
          {total === 0 ? 'No entries' : `Showing ${first}-${last} of ${total}`}
        </span>
        {note && <span className="text-[10px] text-amber-600 font-semibold block mt-0.5">{note}</span>}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500">
          Rows
          <select
            value={safePageSize}
            disabled={disabled}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="bg-white border border-gray-300 rounded-lg px-2 py-1 text-[11px] font-black text-gray-700 focus:outline-none cursor-pointer"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPageChange(current - 1)}
            disabled={disabled || current <= 1}
            className={`${buttonBase} bg-white border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40`}
            title="Previous page"
          >
            <ChevronLeft size={15} className="mx-auto" />
          </button>

          {items.map((item) =>
            typeof item === 'string' ? (
              <span key={item} className="px-1 text-gray-400 text-[11px] font-black select-none">…</span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                disabled={disabled}
                className={`${buttonBase} ${
                  item === current
                    ? 'bg-gray-900 border-gray-900 text-white'
                    : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                }`}
              >
                {item}
              </button>
            )
          )}

          <button
            type="button"
            onClick={() => onPageChange(current + 1)}
            disabled={disabled || current >= totalPages}
            className={`${buttonBase} bg-white border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40`}
            title="Next page"
          >
            <ChevronRight size={15} className="mx-auto" />
          </button>
        </div>
      </div>
    </div>
  );
}