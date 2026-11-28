import type { KeyboardEvent, ReactNode } from 'react';
import { Glass } from './Glass';
import { usePress } from '../lib/usePress';

type Props = {
  children: ReactNode;
  onClick?: () => void;
  /** sm = 34（页脚、行内动作）/ md = 40（存档卡）/ lg = 46（主按钮） */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  ariaLabel?: string;
  /** 不能点：条件不满足（例如没进存档），或者请求正在跑 */
  disabled?: boolean;
  /** 请求进行中：禁用、压暗、读屏报忙碌；文案交给调用方换「…中」 */
  busy?: boolean;
  title?: string;
};

const INERT_HINT = '这一项还没接到后端，先不可用';

/** 玻璃按钮（源码里的 GlassButton / BtnGhost）：底、环、光都来自材质，尺寸只有三档。 */
export function GlassButton({
  children,
  onClick,
  size = 'md',
  className = '',
  ariaLabel,
  disabled,
  busy,
  title,
}: Props) {
  const press = usePress<HTMLButtonElement>();
  // 没有 onClick 的钮就是「还没接到后端」：不给它可点的样子，也不让它假装按过。
  // 以前这些钮照样有悬停与按下反馈，点了什么都不发生 —— 用户只会以为软件坏了。
  const inert = !onClick && !disabled && !busy;

  return (
    <Glass
      as="button"
      type="button"
      tone="button"
      radius={8}
      className={`gbtn gbtn--${size} ${className}`.trim()}
      elementRef={press.ref as unknown as React.RefObject<HTMLElement | null>}
      aria-label={ariaLabel}
      aria-busy={busy || undefined}
      title={title ?? (inert ? INERT_HINT : undefined)}
      disabled={disabled || busy || inert}
      aria-disabled={inert || undefined}
      // 禁用态压暗、指针不给「可以点」：.gbtn 本身一直是 cursor:pointer
      style={disabled || busy || inert ? { opacity: busy ? 0.6 : 0.45, cursor: 'default' } : undefined}
      onPointerDown={press.down}
      onPointerUp={press.up}
      onPointerLeave={press.up}
      onPointerCancel={press.up}
      onClick={onClick}
      onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'Enter' || event.key === ' ') press.flash();
      }}
    >
      {children}
    </Glass>
  );
}
