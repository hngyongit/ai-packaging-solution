'use client'

import { Tooltip } from '@base-ui/react/tooltip'
import { PlusMinus } from '@phosphor-icons/react'

import { VARIANCE_TEXT } from './price-estimate-notice'

/**
 * Dấu ± cạnh giá tạm tính — hover (hoặc focus bàn phím) hiện tooltip bám con
 * trỏ giải thích giá có thể chênh 5–10%. Dùng ở mọi nơi hiển thị giá chưa
 * chốt; màn giá đã chốt (staff duyệt đơn) thì không.
 */
export function PriceVarianceMark({ className = '' }: { className?: string }) {
  return (
    <Tooltip.Root trackCursorAxis="both">
      <Tooltip.Trigger
        delay={150}
        aria-label="Giá này là ước tính, di chuột để xem chi tiết"
        className={`inline-flex h-4 w-4 shrink-0 cursor-help items-center justify-center rounded text-amber-600 underline-offset-2 transition-colors hover:text-amber-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${className}`}
      >
        <PlusMinus className="h-3.5 w-3.5" weight="bold" aria-hidden="true" />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className="z-50 outline-none">
          <Tooltip.Popup className="max-w-[15rem] rounded-md bg-gray-950 px-2.5 py-1.5 text-xs leading-5 text-white shadow-lg transition-opacity duration-150 data-closed:opacity-0 data-open:opacity-100">
            {VARIANCE_TEXT}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
