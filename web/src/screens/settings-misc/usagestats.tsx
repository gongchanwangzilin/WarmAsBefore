import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { Card, Field, PageHeader, Sep, TextBtn } from '../../components/kit';
import { Segmented, type SegmentedOption } from '../../components/Segmented';
import { useIsWide } from '../../lib/useIsWide';
import type { UsageDayRow, UsageStatsView } from '../../bridge/protocol';
import type { ScreenProps } from '../types';

/**
 * 用量统计（Views/Settings/UsageStatsPage.xaml）：总览 / 成本构成 / 时间序列 / 分组明细在左列，
 * Token 活跃度与模型价格设定在右列。数字全部来自本地账本（CostEstimatorService），
 * 一笔没记的时候是空态，不拿占位数字凑一页。
 */

const section: CSSProperties = {
  margin: 0,
  fontSize: 'var(--w-size-subhead)',
  fontWeight: 600,
  color: 'var(--w-ink-display)',
};
const caption: CSSProperties = { fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' };
const muted: CSSProperties = {
  margin: 0,
  fontSize: 'var(--w-size-small)',
  color: 'var(--w-ink-muted)',
  lineHeight: 1.6,
};
const bodySm: CSSProperties = {
  margin: 0,
  fontSize: 'var(--w-size-small)',
  color: 'var(--w-ink-body)',
  lineHeight: 1.5,
};
const display: CSSProperties = {
  fontSize: 'var(--w-size-display)',
  fontWeight: 600,
  color: 'var(--w-ink-display)',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

const HEAT_DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const FMT_EMPTY_HINT = '还没有用量记录——端点返回 usage 后会自动记账（部分服务不返回 usage，则无法统计）。';
const FMT_COST_NOTE = '未录单价，只统计 token——在下方「模型价格设定」录入后这里自动变成成本构成。';

const TREND_OPTIONS: SegmentedOption<'7' | '14' | '30'>[] = [
  { value: '7', label: '7 天' },
  { value: '14', label: '14 天' },
  { value: '30', label: '30 天' },
];

const GROUP_OPTIONS: SegmentedOption<'model' | 'day' | 'character'>[] = [
  { value: 'model', label: '按模型' },
  { value: 'day', label: '按天' },
  { value: 'character', label: '按角色' },
];

const TABLE_HEADS = ['名称', '调用', '输入', '输出', '缓存输入', '缓存输出', '成本'];

const TABLE_ROW: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1.6fr 0.6fr 0.8fr 0.8fr 0.9fr 0.9fr 0.8fr',
  gap: 'var(--w-space-1)',
  padding: '8px 12px',
};

/** token 计数：1234 → 1.2k，2_340_000 → 2.34M。 */
function tok(n: number): string {
  if (!Number.isFinite(n) || n === 0) return '0';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** 花费：0.0042 → 0.0042，整数不带小数点。 */
const money = (n: number) => (Number.isFinite(n) ? (n === 0 ? '0' : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')) : '0');

const mmdd = (day: string) => day.slice(5);

export function Usagestats({ bridge, back }: ScreenProps) {
  const wide = useIsWide(820);
  const [trendDays, setTrendDays] = useState<7 | 14 | 30>(14);
  const [detailGroup, setDetailGroup] = useState<'model' | 'day' | 'character'>('model');
  const [pricesOpen, setPricesOpen] = useState(false);
  const [priceNote, setPriceNote] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [stats, setStats] = useState<UsageStatsView | null>(null);
  const [ticket, setTicket] = useState(0);
  const [newPrice, setNewPrice] = useState({ model: '', input: '', output: '', cachedInput: '', cachedOutput: '' });

  useEffect(() => {
    let alive = true;
    void bridge
      .request('usage.stats', { days: trendDays })
      .then((view) => {
        if (alive) setStats(view);
      })
      .catch((cause: unknown) => {
        if (alive) setStatus(cause instanceof Error ? cause.message : '用量账本读不出来。');
      });
    return () => {
      alive = false;
    };
  }, [bridge, ticket, trendDays]);

  const run = useCallback(
    async (work: () => Promise<string>) => {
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
    },
    [busy],
  );

  const savePrice = () => {
    const model = newPrice.model.trim();
    if (model.length === 0) {
      setPriceNote('先填模型名（要和请求里用的模型名一致）。');
      return;
    }
    const num = (raw: string) => (raw.trim().length === 0 ? undefined : Number(raw));
    void run(async () => {
      const result = await bridge.request('usage.price.set', {
        model,
        input: num(newPrice.input),
        output: num(newPrice.output),
        cachedInput: num(newPrice.cachedInput),
        cachedOutput: num(newPrice.cachedOutput),
      });
      setNewPrice({ model: '', input: '', output: '', cachedInput: '', cachedOutput: '' });
      return result.message;
    });
  };

  const exportCsv = () =>
    void run(async () => {
      const result = await bridge.request('usage.export', {});
      return result.message || (result.cancelled ? '没有选保存位置，账本没导出。' : `已导出 ${result.fileName}。`);
    });

  const overview = stats?.overview;
  const days: UsageDayRow[] = stats?.byDay ?? [];
  const maxCalls = Math.max(1, ...days.map((row) => row.calls));
  const peak = Math.max(1, ...(stats?.heat ?? []).map((cell) => cell.tokens));

  const detailRows =
    detailGroup === 'model'
      ? (stats?.byModel ?? []).map((row) => ({
          name: row.model,
          calls: row.calls,
          prompt: row.prompt,
          completion: row.completion,
          cachedInput: row.cachedInput,
          cachedOutput: row.cachedOutput,
          cost: row.cost,
        }))
      : detailGroup === 'character'
        ? (stats?.byCharacter ?? []).map((row) => ({
            name: row.name,
            calls: row.calls,
            prompt: row.prompt,
            completion: row.completion,
            cachedInput: row.cachedInput,
            cachedOutput: row.cachedOutput,
            cost: row.cost,
          }))
        : days.map((row) => ({
            name: row.day,
            calls: row.calls,
            prompt: row.prompt,
            completion: row.completion,
            cachedInput: row.cachedInput,
            cachedOutput: row.cachedOutput,
            cost: row.cost,
          }));

  const headBlock = (label: string, span: typeof overview extends undefined ? never : NonNullable<typeof overview>['today'], sub?: string) => (
    <HeadBlock
      label={label}
      head={stats?.hasPrices ? money(span.cost) : tok(span.prompt + span.completion)}
      meta={`${span.calls} 次调用 · ${tok(span.prompt + span.completion)} tok`}
      sub={sub ?? (stats?.hasPrices ? `均 ${money(span.pricePerMillion)} / 百万 tok` : undefined)}
    />
  );

  const left = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-3)', minWidth: 0 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
        <p style={section}>{stats?.hasPrices ? '花费（已录单价）' : '未录单价，只统计 token'}</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1px 1fr 1px 1fr', gap: 'var(--w-space-3)' }}>
          {headBlock('今日', overview?.today ?? zeroSpan)}
          <span style={{ background: 'var(--w-hairline)' }} />
          {headBlock('近 7 天', overview?.last7 ?? zeroSpan)}
          <span style={{ background: 'var(--w-hairline)' }} />
          {headBlock('累计', overview?.all ?? zeroSpan)}
        </div>
        <p style={{ ...muted, margin: 0 }}>
          {`累计输入 ${tok(overview?.all.prompt ?? 0)}（其中缓存命中 ${tok(overview?.all.cachedInput ?? 0)}） · ` +
            `累计输出 ${tok(overview?.all.completion ?? 0)}（外加思考/缓存 ${tok(overview?.all.cachedOutput ?? 0)}）`}
        </p>
        {overview && overview.all.calls === 0 ? <p style={{ ...caption, margin: 0, lineHeight: 1.6 }}>{FMT_EMPTY_HINT}</p> : null}
        {status ? <p style={caption}>{status}</p> : null}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
        <p style={section}>成本构成</p>
        {stats && stats.byModel.length > 0 ? (
          <Card>
            {stats.byModel.map((row, index) => {
              const total = stats.byModel.reduce((sum, item) => sum + item.cost, 0);
              const share = total > 0 ? Math.round((row.cost / total) * 100) : 0;
              return (
                <div key={row.model}>
                  {index > 0 ? <Sep /> : null}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)', padding: '6px 2px' }}>
                    <span style={{ ...bodySm, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {row.model}
                    </span>
                    <span style={{ ...caption, width: 60, textAlign: 'right' }}>{`${tok(row.prompt + row.completion)} tok`}</span>
                    <span style={{ ...caption, width: 64, textAlign: 'right' }}>{stats.hasPrices ? money(row.cost) : '—'}</span>
                    <span
                      style={{
                        width: 72,
                        height: 6,
                        borderRadius: 3,
                        background: `color-mix(in srgb, var(--w-signal) ${Math.max(6, share)}%, transparent)`,
                      }}
                      title={`${share}%`}
                    />
                  </div>
                </div>
              );
            })}
          </Card>
        ) : (
          <p style={muted}>{FMT_COST_NOTE}</p>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
        <p style={section}>时间序列（按天）</p>
        <Card>
          <Segmented
            label="时间序列范围"
            tone="ghost"
            value={String(trendDays) as '7' | '14' | '30'}
            options={TREND_OPTIONS}
            onChange={(next) => setTrendDays(Number(next) as 7 | 14 | 30)}
          />
          <div
            style={{ height: 116, display: 'flex', justifyContent: 'center', alignItems: 'flex-end', overflow: 'hidden' }}
            aria-label={`最近 ${trendDays} 天用量`}
          >
            {days.map((row) => {
              const height = Math.round((row.calls / maxCalls) * 100);
              return (
                <div
                  key={row.day}
                  style={{ flex: 1, minWidth: 4, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}
                >
                  <div
                    style={{
                      width: '70%',
                      maxWidth: 34,
                      height: `${Math.max(row.calls > 0 ? 4 : 0, height)}%`,
                      borderRadius: 2,
                      background: row.calls > 0 ? 'var(--w-signal)' : 'transparent',
                      opacity: row.calls > 0 ? 0.72 : 0,
                    }}
                    title={`${mmdd(row.day)} · ${row.calls} 次 · 输入 ${tok(row.prompt)}（缓存 ${tok(row.cachedInput)}） · 输出 ${tok(row.completion)}`}
                  />
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
            <span style={{ ...caption, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
              {days.length > 0 ? mmdd(days[0].day) : ''}
            </span>
            <span style={{ ...caption, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
              {days.length > 0 ? mmdd(days[days.length - 1].day) : ''}
            </span>
          </div>
          <p style={bodySm}>
            {`最近 ${trendDays} 天：${days.reduce((sum, row) => sum + row.calls, 0)} 次 · ` +
              `${tok(days.reduce((sum, row) => sum + row.prompt + row.completion, 0))} tok · 缓存命中 ${tok(
                days.reduce((sum, row) => sum + row.cachedInput, 0),
              )} tok`}
          </p>
          <p style={{ ...caption, margin: 0, lineHeight: 1.6 }}>柱子高度 = 当天调用次数；悬停能看到当天的 token 拆分。</p>
        </Card>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
          <p style={{ ...section, marginLeft: 4 }}>分组明细</p>
          <Segmented label="分组明细维度" tone="ghost" value={detailGroup} options={GROUP_OPTIONS} onChange={setDetailGroup} />
        </div>
        <div style={{ overflowX: 'auto', scrollbarWidth: 'none' }}>
          <Card>
            <div style={{ minWidth: 560, display: 'flex', flexDirection: 'column' }}>
              <div style={TABLE_ROW}>
                {TABLE_HEADS.map((head, i) => (
                  <span key={head} style={{ ...caption, textAlign: i === 0 ? 'left' : 'right' }}>
                    {head}
                  </span>
                ))}
              </div>
              <Sep />
              {detailRows.length === 0 ? (
                <p style={{ ...caption, margin: 0, padding: '10px 12px' }}>还没有可分组的记录。</p>
              ) : (
                detailRows.map((row) => (
                  <div key={row.name} style={TABLE_ROW}>
                    <span style={{ ...bodySm, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.name}</span>
                    <span style={{ ...caption, textAlign: 'right' }}>{row.calls}</span>
                    <span style={{ ...caption, textAlign: 'right' }}>{tok(row.prompt)}</span>
                    <span style={{ ...caption, textAlign: 'right' }}>{tok(row.completion)}</span>
                    <span style={{ ...caption, textAlign: 'right' }}>{tok(row.cachedInput)}</span>
                    <span style={{ ...caption, textAlign: 'right' }}>{tok(row.cachedOutput)}</span>
                    <span style={{ ...caption, textAlign: 'right' }}>{stats?.hasPrices ? money(row.cost) : '—'}</span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );

  const right = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-3)', minWidth: 0 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
        <p style={section}>Token 活跃度（星期 × 小时）</p>
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '32px 1fr', gap: 'var(--w-space-1)', alignItems: 'center' }}>
              <span style={caption}>时</span>
              <div style={{ display: 'flex', gap: 2 }}>
                {Array.from({ length: 24 }, (_, h) => (
                  <span
                    key={h}
                    style={{
                      width: 12,
                      fontSize: 'var(--w-size-caption)',
                      lineHeight: 'var(--w-lh-caption)',
                      textAlign: 'center',
                      color: 'var(--w-ramp-4)',
                    }}
                  >
                    {h % 6 === 0 ? h : ''}
                  </span>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {HEAT_DAYS.map((day, weekday) => (
                <div key={day} style={{ display: 'grid', gridTemplateColumns: '32px 1fr', gap: 'var(--w-space-1)', alignItems: 'center' }}>
                  <span style={{ ...caption, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{day}</span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    {Array.from({ length: 24 }, (_, h) => {
                      const cell = stats?.heat.find((row) => row.weekday === weekday && row.hour === h);
                      const strength = cell ? cell.tokens / peak : 0;
                      return (
                        <span
                          key={h}
                          title={`${day} ${h}:00–${(h + 1) % 24}:00 · ${cell?.calls ?? 0} 次 · ${tok(cell?.tokens ?? 0)} tok`}
                          style={{
                            width: 11,
                            height: 15,
                            borderRadius: 2,
                            background:
                              strength > 0
                                ? `color-mix(in srgb, var(--w-signal) ${Math.round(12 + strength * 82)}%, transparent)`
                                : 'color-mix(in srgb, var(--w-signal) 10%, transparent)',
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <p style={{ ...caption, margin: '6px 0 0', lineHeight: 1.6 }}>颜色越深那一小时用得越多。</p>
          </div>
        </Card>
      </div>

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
          <p style={section}>模型价格设定</p>
          <TextBtn onClick={() => setPricesOpen((open) => !open)}>{pricesOpen ? '收起' : '展开'}</TextBtn>
        </div>
        {stats && stats.prices.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
            {stats.prices.map((price) => (
              <div key={price.model} style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
                <span style={{ ...bodySm, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {price.model}
                </span>
                <span style={caption}>{`进 ${money(price.input)} · 出 ${money(price.output)}`}</span>
              </div>
            ))}
          </div>
        ) : (
          <p style={{ ...caption, marginTop: 6 }}>还没录过单价：现在只统计 token。</p>
        )}
        {pricesOpen ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)', marginTop: 'var(--w-space-2)' }}>
            <p style={muted}>
              算钱口径：(输入 − 缓存输入)×输入价 ＋ 缓存输入×缓存输入价 ＋ 输出×输出价 ＋ 缓存输出×缓存输出价。缓存输入本就算在输入里，所以是减法改价、不是加一笔。
            </p>
            <Card>
              <p style={{ ...bodySm, fontWeight: 600 }}>＋ 给没出现过的模型录价</p>
              <Field value={newPrice.model} onChange={(model) => setNewPrice({ ...newPrice, model })} placeholder="模型名（与请求里一致）" label="模型名" />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--w-space-1)' }}>
                <Field value={newPrice.input} onChange={(input) => setNewPrice({ ...newPrice, input })} placeholder="输入价/百万" label="输入价/百万" type="number" />
                <Field value={newPrice.output} onChange={(output) => setNewPrice({ ...newPrice, output })} placeholder="输出价/百万" label="输出价/百万" type="number" />
                <Field value={newPrice.cachedInput} onChange={(cachedInput) => setNewPrice({ ...newPrice, cachedInput })} placeholder="缓存输入价/百万（可留空）" label="缓存输入价/百万（可留空）" type="number" />
                <Field value={newPrice.cachedOutput} onChange={(cachedOutput) => setNewPrice({ ...newPrice, cachedOutput })} placeholder="缓存输出价/百万（可留空）" label="缓存输出价/百万（可留空）" type="number" />
              </div>
              <div>
                <GlassButton size="sm" onClick={savePrice}>
                  {busy ? '正在存…' : '保存单价'}
                </GlassButton>
              </div>
              {priceNote ? <p style={caption}>{priceNote}</p> : null}
            </Card>
          </div>
        ) : null}
      </Card>
    </div>
  );

  return (
    <PageShell>
      <PageHeader
        onBack={back}
        variant="ground"
        eyebrow="// USAGE"
        title="用量统计"
        subtitle="每次请求的真实 token 记在本地账上：缓存命中的输入按缓存价重算，思考/缓存输出另计一笔。"
        right={
          <>
            <GlassButton size="sm" onClick={() => setTicket((n) => n + 1)}>
              刷新
            </GlassButton>
            <GlassButton size="sm" onClick={exportCsv}>
              导出 CSV
            </GlassButton>
          </>
        }
      />
      <main className="screen">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: wide ? '1.7fr 1fr' : 'minmax(0, 1fr)',
            gap: 'var(--w-space-3)',
            alignItems: 'start',
          }}
        >
          {left}
          {right}
        </div>
      </main>
    </PageShell>
  );
}

const zeroSpan = {
  calls: 0,
  prompt: 0,
  completion: 0,
  cachedInput: 0,
  cachedOutput: 0,
  cost: 0,
  billed: 0,
  pricePerMillion: 0,
};

function HeadBlock({ label, head, meta, sub }: { label: string; head: string; meta: string; sub?: string }): ReactNode {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span style={caption}>{label}</span>
      <span style={display}>{head}</span>
      <span style={{ ...bodySm, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{meta}</span>
      {sub ? (
        <span style={{ ...caption, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{sub}</span>
      ) : null}
    </div>
  );
}
