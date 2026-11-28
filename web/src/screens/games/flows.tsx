import { useEffect, useState } from 'react';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import type { FlowRuleRow } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Cap } from './parts';

/**
 * 流程图：Views/Games/FlowEditorPage.xaml（70 行）+ 同名 code-behind。
 * 一条规则用人话读三行：什么时候看（触发）· 当什么成立（条件）· 那么做什么（动作）；
 * 一条一段，靠发丝线分，不再一摞同款卡片。规则读自地图（flows.list），改完立刻落盘。
 */

export function Flows({ bridge, back }: ScreenProps) {
  const [rows, setRows] = useState<FlowRuleRow[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(0);

  useEffect(() => {
    let alive = true;
    void bridge
      .request('flows.list', {})
      .then((result) => {
        if (!alive) return;
        setRows(result.rules);
        setStatus(
          result.rules.length === 0
            ? '还没有规则。点「＋ 新规则」写一条；多层与/或的条件可以让 AI 帮你写。'
            : `共 ${result.rules.length} 条规则。`,
        );
      })
      .catch((cause: unknown) => {
        if (alive) setStatus(cause instanceof Error ? cause.message : '流程图规则读不出来。');
      });
    return () => {
      alive = false;
    };
  }, [bridge, ticket]);

  /** 每条规则的写操作都走同一扇门：真的发给宿主，回来重读；失败就把宿主那句原话留在页头。 */
  const write = async (work: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      setStatus(await work());
      setTicket((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '宿主没有应答，这一步没做完。');
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const name = window.prompt('新规则：给这条规则起个名字（例：天黑了开门口的灯）');
    if (name === null || name.trim().length === 0) return;
    const what = window.prompt('提示什么？一句话，规则跑起来时会弹出来');
    if (what === null || what.trim().length === 0) return;
    void write(async () => {
      await bridge.request('flows.save', {
        name: name.trim(),
        trigger: 'manual',
        actions: [{ kind: 'notify', text: what.trim() }],
      });
      return '新建了一条规则（触发方式：手动）。';
    });
  };

  const edit = (row: FlowRuleRow) => {
    const name = window.prompt('改规则：这条规则叫什么？', row.name);
    if (name === null || name.trim().length === 0) return;
    void write(async () => {
      await bridge.request('flows.save', { id: row.id, name: name.trim(), enabled: row.enabled, trigger: row.trigger });
      return '名字改好了。';
    });
  };

  const toggle = (row: FlowRuleRow) => {
    void write(async () => {
      await bridge.request('flows.save', { id: row.id, name: row.name, enabled: !row.enabled });
      return row.enabled ? '已停用：这条规则不再自动触发，手动跑仍可用。' : '已启用。';
    });
  };

  const remove = (row: FlowRuleRow) => {
    if (!window.confirm(`删掉这条规则？${row.name}`)) return;
    void write(async () => {
      await bridge.request('flows.delete', { id: row.id });
      return '已删掉。';
    });
  };

  const run = (row: FlowRuleRow) =>
    void write(async () => {
      const result = await bridge.request('flows.run', { nameOrId: row.id });
      return result.message;
    });

  return (
    <PageShell>
      <div className="screen" style={{ gap: 'var(--w-space-3)' }}>
        <Glass tone="card" radius={12}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--w-space-2)',
              padding: 'var(--w-space-2)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
              <span style={{ fontSize: 'var(--w-size-title)', fontWeight: 600, color: 'var(--w-ink-display)' }}>
                流程图
              </span>
              <Cap>{status}</Cap>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
              <GlassButton size="sm" onClick={add}>
                ＋ 新规则
              </GlassButton>
              <GlassButton size="sm" onClick={back}>
                返回
              </GlassButton>
            </div>
          </div>
        </Glass>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {rows.map((row) => (
            <div key={row.id} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-1)', padding: '10px 4px' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) auto',
                  columnGap: 'var(--w-space-3)',
                  rowGap: 'var(--w-space-1)',
                  alignItems: 'center',
                }}
              >
                <span
                  style={{
                    fontSize: 'var(--w-size-body)',
                    color: 'var(--w-ink-body)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {row.name}
                </span>
                <Cap style={{ whiteSpace: 'nowrap' }}>{row.enabled ? '● 启用' : '○ 停用'}</Cap>

                <Cap style={{ gridColumn: '1 / -1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {row.trigger}
                </Cap>
                <span style={{ gridColumn: '1 / -1', fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)', lineHeight: 1.55 }}>
                  {row.when}
                </span>
                <span style={{ fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)', lineHeight: 1.55 }}>
                  {row.then}
                </span>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 'var(--w-space-1)' }}>
                  <GlassButton size="sm" onClick={() => run(row)}>
                    试跑
                  </GlassButton>
                  <GlassButton size="sm" onClick={() => edit(row)}>
                    改
                  </GlassButton>
                  <GlassButton size="sm" onClick={() => toggle(row)}>
                    启停
                  </GlassButton>
                  <GlassButton size="sm" onClick={() => remove(row)}>
                    删
                  </GlassButton>
                </div>
              </div>
              <div className="k-sep" style={{ margin: '8px 0 0' }} role="presentation" />
            </div>
          ))}
        </div>
      </div>
    </PageShell>
  );
}
