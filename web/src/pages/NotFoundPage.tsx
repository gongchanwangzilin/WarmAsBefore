import { PageHeader } from '../components/kit';
import { PageShell } from '../components/PageShell';
import { SignalButton } from '../components/SignalButton';

/**
 * 认不出的地址。以前这类地址被 matchRoute 悄悄换成标题页 —— 用户写了错链接、
 * 宿主推来一个旧路由名，看到的是「回到首页」，会以为是自己点错了。
 * 现在明说找不到，并给两颗真实的出路：返回、回标题。
 */
export function NotFoundPage({
  path,
  onBack,
  onNavigate,
}: {
  path: string;
  onBack: () => void;
  onNavigate: (path: string) => void;
}) {
  return (
    <PageShell>
      <PageHeader title="这一页不存在" onBack={onBack} />
      <div className="screen screen--narrow">
        <div className="k-empty">
          <p className="k-empty__title">没有这个地址</p>
          <p className="k-empty__reason">
            这一页可能改名了，或者链接里的名字写错了（{path}）。
          </p>
          <div className="btnrow">
            <SignalButton onClick={() => onNavigate('/')}>回标题</SignalButton>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
