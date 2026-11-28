import { useCallback, useEffect, useState } from 'react';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { Grid2, PageHeader } from '../../components/kit';
import type { SubProfileView } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Caption, DangerBtn, Hair, Note, Stack } from './parts';

/**
 * 主设定 × 副设定：Views/Character/SubProfilePage.xaml（176 行）+ SubProfileViewModel.cs。
 * 左边主设定（内核，运行时不改），右边副设定（随经历漂移的当下之我），下面心事与漂移留影。
 */

/** 时间只读到分钟：`11-26 22:41`（SubProfileViewModel 的 `MM-dd HH:mm`）。 */
function stamp(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export function SubProfile({ bridge, query, back }: ScreenProps) {
  const [view, setView] = useState<SubProfileView | null>(null);
  const [status, setStatus] = useState('');
  const [ticket, setTicket] = useState(0);
  const [busy, setBusy] = useState(false);

  const wanted = query.get('id')?.trim() ?? '';

  useEffect(() => {
    let alive = true;
    void bridge
      .request('characters.list', {})
      .then(async (roster) => {
        // 带了 id 就看那一个人；没带就看角色库里第一个（从记忆页跳过来时总会带上）。
        const target = roster.characters.find((row) => row.id === wanted) ?? roster.characters[0];
        if (!target) throw new Error('角色库里还没有人。');
        const result = await bridge.request('characters.subProfile', { charId: target.id });
        if (alive) setView(result);
      })
      .catch((cause: unknown) => {
        if (alive) setStatus(cause instanceof Error ? cause.message : '副设定读不出来。');
      });
    return () => {
      alive = false;
    };
  }, [bridge, ticket, wanted]);

  const reset = useCallback(async () => {
    if (!view || !view.exists || busy) return;
    if (!window.confirm('把副设定退回主设定的副本？会清空累积的心境、心事与留影，主设定不受影响。')) return;
    setBusy(true);
    setStatus('');
    try {
      await bridge.request('characters.subProfile.reset', { charId: view.charId });
      setStatus('已回正到主设定。');
      setTicket((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '副设定没有回正。');
    } finally {
      setBusy(false);
    }
  }, [bridge, view, busy]);

  if (!view) {
    return (
      <PageShell>
        <PageHeader title="主设定 × 副设定" onBack={back} />
        <div className="screen" style={{ maxWidth: 860 }}>
          <Note>{status || '正在读副设定…'}</Note>
        </div>
      </PageShell>
    );
  }

  if (!view.exists) {
    return (
      <PageShell>
        <PageHeader title="主设定 × 副设定" onBack={back} />
        <div className="screen" style={{ maxWidth: 860 }}>
          <Note>角色不存在。</Note>
        </div>
      </PageShell>
    );
  }

  const same = (a: string, b: string) => (a ?? '').trim() === (b ?? '').trim();
  const drift =
    view.driftCount === 0
      ? '还没有漂移过——TA 就是主设定里的样子。'
      : `已漂移 ${view.driftCount} 次，最近一次 ${stamp(view.updatedAt)}` +
        (view.lastReason.trim() ? `（${view.lastReason}）` : '');

  return (
    <PageShell>
      <PageHeader title="主设定 × 副设定" onBack={back} />

      <div className="screen" style={{ maxWidth: 860 }}>
        <Stack gap={4}>
          <Stack gap={1}>
            <h2
              style={{
                margin: 0,
                fontSize: 'var(--w-size-display)',
                fontWeight: 600,
                color: 'var(--w-ink-display)',
                lineHeight: 1.35,
              }}
            >
              {`${view.name}：主设定 × 副设定`}
            </h2>
            <Caption>左边是主设定（角色库规定，运行时不改）；右边是副设定（随经历漂移的当下之我）。</Caption>
            <span style={{ fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>{drift}</span>
          </Stack>

          <Grid2>
            <Glass as="section" tone="card" radius={12} style={{ padding: 0 }}>
              <Row title="主设定（内核）" />
              <Hair />
              <Row title="性格" body={view.mainPersonality.trim() || '（空）'} />
              <Hair />
              <Row title="背景" body={view.mainDescription.trim() || '（空）'} />
            </Glass>

            <Glass as="section" tone="card" radius={12} style={{ padding: 0 }}>
              <Row title="副设定（当下之我）" />
              <Hair />
              <Row
                title="性格"
                body={view.subPersonality.trim() || '（未建立）'}
                note={same(view.mainPersonality, view.subPersonality) ? '与主设定一致' : '已被经历改写'}
              />
              <Hair />
              <Row
                title="背景"
                body={view.subDescription.trim() || '（未建立）'}
                note={same(view.mainDescription, view.subDescription) ? '与主设定一致' : '已被经历改写'}
              />
              <Hair />
              <Row title="此刻心境" value={view.tone.trim() || '（未建立）'} />
            </Glass>
          </Grid2>

          <Glass as="section" tone="card" radius={12} style={{ padding: 0 }}>
            <Row title="近期心事（TA 自己放在心上的事）" />
            <Hair />
            <div style={{ padding: '10px var(--w-pad-card)' }}>
              {view.notes.length === 0 ? (
                <Stack gap={1}>
                  <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>暂无心事</span>
                  <Caption>心事由每次折叠出的记忆要点累积而来，最多保留 8 条、留影 12 份。</Caption>
                </Stack>
              ) : (
                <Stack gap={1}>
                  {view.notes.map((note, index) => (
                    <span key={`${index}-${note}`} style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>
                      {`· ${note}`}
                    </span>
                  ))}
                </Stack>
              )}
            </div>
          </Glass>

          {view.history.length > 0 ? (
            <Glass as="section" tone="card" radius={12} style={{ padding: 0 }}>
              <Row title="漂移留影（TA 是怎么一步步走到现在的）" />
              {view.history.map((shot, index) => (
                <div key={shot.at}>
                  <Hair />
                  <div style={{ padding: '10px var(--w-pad-card)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>
                      {`${stamp(shot.at)} · ${shot.reason.trim() || '（未记录原因）'}`}
                    </span>
                    {shot.tone.trim() ? <Caption>{`心境：${shot.tone}`}</Caption> : null}
                    {shot.notes.length > 0 ? <Caption>{shot.notes.join('；')}</Caption> : null}
                    {index === view.history.length - 1 ? null : null}
                  </div>
                </div>
              ))}
            </Glass>
          ) : null}

          <div style={{ display: 'flex', justifyContent: 'center', gap: 'var(--w-space-3)', alignItems: 'center' }}>
            <GlassButton size="sm" onClick={() => setTicket((n) => n + 1)}>
              刷新
            </GlassButton>
            <DangerBtn onClick={() => void reset()}>{busy ? '回正中…' : '副设定回正'}</DangerBtn>
          </div>

          {status ? <Note>{status}</Note> : null}

          <Note>
            在设置里打开「让模型参与副设定改写」后，TA 会每 12 轮对话重新表述一次「自己现在的样子」（默认关闭，因为要花钱）。
          </Note>
        </Stack>
      </div>
    </PageShell>
  );
}

/** 对比卡里的一行：标题（+ 正文）在左，值 / 差异标记在右。 */
function Row({ title, body, note, value }: { title: string; body?: string; note?: string; value?: string }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--w-space-3)',
        padding: '10px var(--w-pad-card)',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
        <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>{title}</span>
        {body ? <Caption>{body}</Caption> : null}
      </div>
      {note ? (
        <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-signal)', textAlign: 'right' }}>{note}</span>
      ) : null}
      {value ? (
        <span style={{ fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)', textAlign: 'right', maxWidth: '55%' }}>
          {value}
        </span>
      ) : null}
    </div>
  );
}
