import type { ReactNode } from 'react';
import { Glass } from './Glass';
import { usePress } from '../lib/usePress';

type Props = {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
  className?: string;
};

/** 一屏只响一次的那颗钮（Signal 档）。 */
export function SignalButton({ children, onClick, disabled, busy, className = '' }: Props) {
  const press = usePress<HTMLDivElement>();
  // 同 GlassButton：没有 onClick 就是没接上，按禁用态画，不做假的可点件。
  const inert = !onClick && !disabled;
  const dim = disabled || inert;

  return (
    <Glass
      as="button"
      type="button"
      tone="signal"
      radius={8}
      className={`signal ${className}`.trim()}
      elementRef={press.ref}
      disabled={disabled || inert}
      aria-disabled={inert || undefined}
      aria-busy={busy || undefined}
      title={inert ? '这一项还没接到后端，先不可用' : undefined}
      style={dim ? { opacity: 0.45, cursor: 'default' } : undefined}
      onPointerDown={press.down}
      onPointerUp={press.up}
      onPointerLeave={press.up}
      onPointerCancel={press.up}
      onClick={onClick}
    >
      <span className="signal__label">{children}</span>
    </Glass>
  );
}
