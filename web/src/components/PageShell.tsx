import type { ReactNode } from 'react';

/**
 * 一页的内容容器。**不自己再开一个滚动区**：页面栈（PageDeck）已经给每一层铺了
 * 一个 `.page`（height:100% + overflow-y:auto），这里再包一层 `.page` 会让每一页
 * 变成两层嵌套滚动容器 —— 滚轮先滚内层、页头 sticky 认错祖先、过场时外层又是空滚。
 * 所以这里只把内容交出去，滚动归栈。
 */
export function PageShell({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
