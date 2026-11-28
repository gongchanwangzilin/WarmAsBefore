import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { CloudSaveRow } from '../../bridge/protocol';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { Card, Empty, PageHeader } from '../../components/kit';
import type { ScreenProps } from '../types';

/**
 * 云存档（Views/Settings/CloudSavesPage.xaml）：私人仓库门禁、本机与远端的存档列表。
 *
 * 列表与状态全部来自宿主的 CloudSyncService（`cloud.list`），取回走 `cloud.pull`：
 * 没开开关、没配仓库、令牌失效，都把宿主那句原话摆在门禁卡上，不假装「还没有同步记录」。
 */

/** 小字一行（与 games/parts 的 Cap 同档，组间不互相 import）。 */
function Cap({ children, tone = 'muted', style }: { children: ReactNode; tone?: 'muted' | 'body' | 'signal' | 'faint'; style?: CSSProperties }) {
  const color =
    tone === 'body'
      ? 'var(--w-ink-body)'
      : tone === 'signal'
        ? 'var(--w-signal)'
        : tone === 'faint'
          ? 'var(--w-ink-faint)'
          : 'var(--w-ink-muted)';
  return <span style={{ fontSize: 'var(--w-size-caption)', color, lineHeight: 1.6, ...style }}>{children}</span>;
}

const when = (iso: string) => {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
};

const size = (bytes: number) => (bytes <= 0 ? '' : `${(bytes / 1024).toFixed(0)} KB`);

export function Cloudsaves({ bridge, back }: ScreenProps) {
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; ok: boolean; message: string; deviceName: string; lastSyncUtc: string; saves: CloudSaveRow[] }
  >({ status: 'loading' });
  const [pulling, setPulling] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const next = await bridge.request('cloud.list', {});
      setState({ status: 'ready', ...next });
    } catch (cause) {
      setState({ status: 'error', message: cause instanceof Error ? cause.message : '云存档没有读出来。' });
    }
  }, [bridge]);

  useEffect(() => {
    void load();
  }, [load]);

  const pull = async (row: CloudSaveRow) => {
    if (pulling) return;
    setPulling(row.key);
    setNotice(null);
    try {
      const result = await bridge.request('cloud.pull', { key: row.key });
      setNotice({ tone: result.ok ? 'ok' : 'warn', text: result.message });
      if (result.ok) await load();
    } catch (cause) {
      setNotice({ tone: 'warn', text: cause instanceof Error ? cause.message : '这一份没有取回来。' });
    } finally {
      setPulling('');
    }
  };

  const ready = state.status === 'ready' ? state : null;
  const mine = ready?.saves.filter((row) => row.currentDevice) ?? [];
  const others = ready?.saves.filter((row) => !row.currentDevice) ?? [];
  const lastSync = ready?.lastSyncUtc ? `上次同步：${when(ready.lastSyncUtc)}` : '上次同步：还没有同步记录';

  return (
    <PageShell>
      <PageHeader
        title="云存档"
        subtitle={lastSync}
        onBack={back}
        right={
          <GlassButton size="sm" busy={state.status === 'loading'} onClick={() => void load()}>
            刷新
          </GlassButton>
        }
      />

      <main className="screen">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--w-step-3)',
            width: '100%',
            maxWidth: 880,
          }}
        >
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
              <span style={{ fontSize: 'var(--w-size-subhead)', fontWeight: 600, color: 'var(--w-ink-display)' }}>
                云存档只写私人仓库
              </span>
              <Cap tone={ready?.ok ? 'body' : 'signal'}>
                {ready ? (ready.ok ? '仓库可用' : '仓库不可用') : state.status === 'loading' ? '正在验证…' : '未验证'}
              </Cap>
            </div>
            <p style={{ margin: 0, fontSize: 'var(--w-size-small)', color: 'var(--w-ink-muted)', lineHeight: 1.6 }}>
              {state.status === 'loading'
                ? '正在向远端要一份清单…'
                : state.status === 'error'
                  ? state.message
                  : ready?.message || '远端没有说话。'}
            </p>
            <Cap style={{ display: 'block' }}>
              填了公开仓库，存档就会跟着公开。访问令牌就是登录凭据：只保存在这台设备，不会上传到任何服务器；请使用只有
              repo（私有仓库读写）权限的令牌。
            </Cap>
          </Card>

          {notice ? (
            <Cap tone={notice.tone === 'ok' ? 'body' : 'signal'} style={{ display: 'block' }}>
              {notice.text}
            </Cap>
          ) : null}

          {state.status === 'error' ? (
            <Empty
              title="读不到云存档"
              reason={state.message}
              hint="确认网络与仓库配置，再点右上角「刷新」"
            />
          ) : null}

          {ready && ready.saves.length === 0 ? (
            <Empty
              title="远端还没有存档"
              reason={ready.message || '这台设备还没有把任何一局同步上去'}
              hint="先在存档页里存一份，等它同步完成再回来刷新"
            />
          ) : null}

          {mine.length > 0 ? (
            <>
              <Cap tone="body">这台设备上传的</Cap>
              {mine.map((row) => (
                <Card key={row.key}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>{row.name || row.saveId}</span>
                      <Cap>
                        {row.device} · {when(row.savedAtUtc)} {size(row.sizeBytes)}
                      </Cap>
                    </div>
                    <Cap tone="faint">本机</Cap>
                  </div>
                </Card>
              ))}
            </>
          ) : null}

          {others.length > 0 ? (
            <>
              <Cap tone="body">其他设备与历史副本</Cap>
              {others.map((row) => (
                <Card key={row.key}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>{row.name || row.saveId}</span>
                      <Cap>
                        {row.device} · {when(row.savedAtUtc)} {size(row.sizeBytes)}
                        {row.existsLocally ? ' · 本机已有同名档，取回会先留底' : ''}
                      </Cap>
                    </div>
                    <GlassButton size="sm" busy={pulling === row.key} onClick={() => void pull(row)}>
                      取回
                    </GlassButton>
                  </div>
                </Card>
              ))}
            </>
          ) : null}

          <Cap style={{ display: 'block' }}>
            历史副本保存在本机，断网时也能看、能恢复；访问令牌不会离开这台设备。
          </Cap>
        </div>
      </main>
    </PageShell>
  );
}
