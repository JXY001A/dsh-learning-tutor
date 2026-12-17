import * as Tooltip from '@radix-ui/react-tooltip'
import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { Icon, type IconName } from '@/client/components/Icon'
import { cx } from '@/client/lib/cx'

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName
  label: string
  iconSize?: number
  tooltip?: boolean
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, iconSize = 18, tooltip = true, className, ...buttonProps },
  ref,
) {
  const button = (
    <button
      {...buttonProps}
      ref={ref}
      type="button"
      className={cx('lr-iconBtn', className)}
      aria-label={label}
      title={label}
    >
      <Icon name={icon} size={iconSize} />
    </button>
  )
  if (!tooltip) return button
  return (
    <Tooltip.Root delayDuration={450}>
      <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="lr-portal lr-tooltip" sideOffset={6} collisionPadding={8}>
          {label}
          <Tooltip.Arrow className="lr-tooltipArrow" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
})
