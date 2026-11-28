import { useCallback, useEffect, useMemo, useState } from 'react';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { Empty, PageHeader } from '../../components/kit';
import type { ShopItemRow } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Cap, InlineField, Section, ToolRow, Well } from './parts';

/**
 * 商店「美了么」：Views/Games/ShopPage.xaml（304 行）。
 * 页头（身体状态 + 钱包）· 战绩条 · AI 选品 · GitHub 仓库同步 · 搜索 · 分类 · 商品清单。
 *
 * 商品、钱包、战绩、已购数量全部来自宿主的 ShopService（`shop.catalog`）；
 * 买 / 送 / 用 / 上新 / 同步各自是一条真请求，失败就把宿主那句原话上屏，不谎报成功。
 */

const priceText = (price: number) => (price < 0 ? '价格异常' : `${price.toLocaleString('en-US')} 币`);

type Catalog = { coins: number; wallet: string; record: string; syncRepo: string; items: ShopItemRow[] };

export function Shop({ bridge, back }: ScreenProps) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [aiPrompt, setAiPrompt] = useState('');
  const [repo, setRepo] = useState('');
  const [bodyOpen, setBodyOpen] = useState(false);
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await bridge.request('shop.catalog', {});
      setCatalog(next);
      setLoadError('');
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : '商店没有打开。');
    }
  }, [bridge]);

  useEffect(() => {
    void load();
  }, [load]);

  // 宿主里买了/送了/同步了（别的窗、AI 工具）：清单跟着重读。
  // 宿主里买了/送了/同步了（别的窗、AI 工具）：清单跟着重读，钱包与库存不会停在旧数。
  useEffect(() => bridge.onEvent('data.changed', () => void load()), [bridge, load]);

  const items = catalog?.items ?? [];
  const categories = useMemo(
    () => ['全部', ...Array.from(new Set(items.map((item) => item.category))).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))],
    [items],
  );

  const visible = items
    .filter((item) => category === '全部' || item.category === category)
    .filter((item) =>
      query.trim().length === 0 ? true : item.name.includes(query.trim()) || item.desc.includes(query.trim()),
    );

  /** 三个动作共用一条总线：先挂「正在……」，宿主回来的原话原样上屏。 */
  const run = async (id: string, method: 'shop.buy' | 'shop.gift' | 'shop.use', fallback: string) => {
    if (pending) return;
    setPending(id + method);
    setNotice(null);
    try {
      const result = await bridge.request(method, { id });
      setNotice({ tone: result.ok ? 'ok' : 'warn', text: result.message || fallback });
      await load();
    } catch (cause) {
      setNotice({ tone: 'warn', text: cause instanceof Error ? cause.message : '这一次没有成。' });
    } finally {
      setPending('');
    }
  };

  const generate = async () => {
    if (pending || aiPrompt.trim().length === 0) return;
    setPending('generate');
    setNotice(null);
    try {
      const result = await bridge.request('shop.generate', { prompt: aiPrompt.trim() });
      setNotice({ tone: result.ok ? 'ok' : 'warn', text: result.message });
      if (result.ok) setAiPrompt('');
      await load();
    } catch (cause) {
      setNotice({ tone: 'warn', text: cause instanceof Error ? cause.message : '这一次没有上新。' });
    } finally {
      setPending('');
    }
  };

  const sync = async () => {
    if (pending) return;
    setPending('sync');
    setNotice(null);
    try {
      const result = await bridge.request('shop.sync', { repo: repo.trim() || undefined });
      setNotice({ tone: result.ok ? 'ok' : 'warn', text: result.message });
      if (result.ok && !repo.trim()) setRepo(result.repo);
      await load();
    } catch (cause) {
      setNotice({ tone: 'warn', text: cause instanceof Error ? cause.message : '这一次没有同步。' });
    } finally {
      setPending('');
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="美了么"
        onBack={back}
        // 动作簇里只放能点的：余额是读数，挪到下面那条战绩带里。
        right={
          <GlassButton size="sm" onClick={() => setBodyOpen(true)}>
            身体状态
          </GlassButton>
        }
      />

      {/* 战绩条 + buff 标记条 */}
      <div style={{ background: 'var(--w-tint-bar)' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--w-space-3)',
            padding: 'var(--w-space-2) var(--w-pad-page)',
          }}
        >
          <Cap tone="body" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {catalog?.record ?? '小游戏战绩：正在读…'}
          </Cap>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-3)' }}>
            <Cap style={{ whiteSpace: 'nowrap' }}>胜局 +30 亲密币 · 败局 +10</Cap>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                height: 24,
                padding: '0 10px',
                borderRadius: 99,
                background: 'var(--w-surface-tint)',
                fontSize: 'var(--w-size-body)',
                color: 'var(--w-ink-body)',
                whiteSpace: 'nowrap',
              }}
            >
              {catalog?.wallet ?? '亲密币 —'}
            </span>
          </div>
        </div>
      </div>

      <div className="screen" style={{ gap: 'var(--w-space-3)' }}>
        {/* AI 选品 */}
        <Glass tone="card" radius={12}>
          <div style={{ display: 'flex', flexDirection: 'column', padding: 'var(--w-space-2)' }}>
            <div style={{ padding: '10px 0', borderBottom: '1px solid var(--w-hairline)' }}>
              <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>
                AI 选品 · 想要啥说啥，实时上新
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-1)', padding: '10px 0' }}>
              <InlineField
                value={aiPrompt}
                onChange={setAiPrompt}
                placeholder="例：TA 喜欢的草莓味饮品、生日蛋糕…"
                fontSize="var(--w-size-caption)"
                style={{ flex: 1 }}
              />
              <GlassButton
                size="sm"
                busy={pending === 'generate'}
                disabled={aiPrompt.trim().length === 0}
                onClick={() => void generate()}
              >
                {pending === 'generate' ? '生成中…' : '生成'}
              </GlassButton>
            </div>
          </div>
        </Glass>

        {/* GitHub 仓库同步 */}
        <Glass tone="card" radius={12}>
          <div style={{ display: 'flex', flexDirection: 'column', padding: 'var(--w-space-2)' }}>
            <div style={{ padding: '10px 0', borderBottom: '1px solid var(--w-hairline)' }}>
              <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>
                GitHub 仓库同步 · 仓库内 shop/catalog.json 会自动上架
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-1)', padding: '10px 0' }}>
              <InlineField
                value={repo}
                onChange={setRepo}
                placeholder={catalog?.syncRepo || 'owner/repo，如 my-username/my-shop'}
                fontSize="var(--w-size-caption)"
                style={{ flex: 1 }}
              />
              <GlassButton size="sm" busy={pending === 'sync'} onClick={() => void sync()}>
                {pending === 'sync' ? '同步中…' : '同步'}
              </GlassButton>
            </div>
          </div>
        </Glass>

        {notice ? (
          <Cap tone={notice.tone === 'ok' ? 'body' : 'signal'} style={{ display: 'block' }}>
            {notice.text}
          </Cap>
        ) : null}

        {loadError ? (
          <Empty
            title="商店没有打开"
            reason={loadError}
            hint="确认后台还在运行，再点一次读取"
          />
        ) : null}

        {/* 搜索 */}
        <Glass tone="card" radius={12}>
          <div style={{ padding: '10px var(--w-space-2)' }}>
            <InlineField value={query} onChange={setQuery} placeholder="搜索商品…" />
          </div>
        </Glass>

        {/* 分类横滑 */}
        <ToolRow>
          {categories.map((name) => (
            <Well
              key={name}
              active={category === name}
              onClick={() => setCategory(name)}
              style={{ padding: '4px 12px', borderRadius: 99, border: '1px solid var(--w-hairline)' }}
            >
              {name}
            </Well>
          ))}
        </ToolRow>

        {/* 商品清单 */}
        <Glass tone="card" radius={12}>
          <div style={{ padding: '0 var(--w-space-2)' }}>
            {catalog === null && !loadError ? (
              <div style={{ padding: 'var(--w-space-3) 0' }}>
                <Cap>正在把货架摆出来…</Cap>
              </div>
            ) : visible.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 'var(--w-space-2)', padding: 'var(--w-space-3) 0' }}>
                <Empty
                  title="货架上是空的"
                  reason="搜索词或分类把商品全过滤掉了，也可能是还没同步过仓库"
                  hint="清空搜索、点「全部」，或者用上面的 AI 选品现生成一件"
                />
                {query.trim() !== '' || category !== '全部' ? (
                  <GlassButton
                    size="sm"
                    onClick={() => {
                      setQuery('');
                      setCategory('全部');
                    }}
                  >
                    清空筛选
                  </GlassButton>
                ) : null}
              </div>
            ) : (
              visible.map((item) => (
                <div key={item.id} style={{ display: 'flex', flexDirection: 'column' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 'var(--w-space-3)',
                      minHeight: 'var(--w-row-h)',
                      padding: '10px 0',
                    }}
                  >
                    <div
                      style={{
                        flex: '0 0 auto',
                        width: 50,
                        height: 50,
                        borderRadius: 'var(--w-radius-well)',
                        background: 'var(--w-surface-tint)',
                        border: '1px solid var(--w-hairline)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 'var(--w-size-title)',
                        color: 'var(--w-ink-muted)',
                      }}
                    >
                      {item.name.slice(0, 1)}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
                      <span
                        style={{
                          fontSize: 'var(--w-size-body)',
                          color: 'var(--w-ink-body)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={item.name}
                      >
                        {item.name}
                      </span>
                      <Cap style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {item.desc}
                      </Cap>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--w-space-1)' }}>
                        <Cap style={{ whiteSpace: 'nowrap' }}>{item.category}</Cap>
                        {item.owned > 0 ? <Cap tone="body" style={{ whiteSpace: 'nowrap' }}>已有 {item.owned} 件</Cap> : null}
                      </div>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-end',
                        gap: 'var(--w-space-1)',
                        flex: '0 0 auto',
                      }}
                    >
                      <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-display)' }}>{priceText(item.price)}</span>
                      <GlassButton
                        size="sm"
                        busy={pending === item.id + 'shop.buy'}
                        onClick={() => void run(item.id, 'shop.buy', '已经买下了。')}
                      >
                        {item.ticket ? '解锁' : '购买'}
                      </GlassButton>
                      <div style={{ display: 'flex', gap: 'var(--w-space-1)' }}>
                        <GlassButton
                          size="sm"
                          disabled={item.owned <= 0}
                          busy={pending === item.id + 'shop.gift'}
                          onClick={() => void run(item.id, 'shop.gift', '已经送出去了。')}
                        >
                          送礼
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          disabled={item.owned <= 0}
                          busy={pending === item.id + 'shop.use'}
                          onClick={() => void run(item.id, 'shop.use', '已经用掉了。')}
                        >
                          使用
                        </GlassButton>
                      </div>
                    </div>
                  </div>
                  <div className="k-sep" role="presentation" />
                </div>
              ))
            )}
          </div>
        </Glass>
      </div>

      {/* 身体状态覆盖层 */}
      {bodyOpen ? (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'color-mix(in oklab, var(--w-ink-display) 42%, transparent)',
            zIndex: 20,
          }}
        >
          <Glass tone="card" radius={12} style={{ width: 320, maxWidth: '92vw' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)', padding: 'var(--w-space-3)' }}>
              <span style={{ fontSize: 'var(--w-size-title)', fontWeight: 600, color: 'var(--w-ink-display)', textAlign: 'center' }}>
                TA 的身体状态
              </span>
              <div
                style={{
                  padding: 'var(--w-space-2)',
                  borderRadius: 'var(--w-radius-well)',
                  background: 'var(--w-surface-tint)',
                }}
              >
                <Section muted>还没有身体状态</Section>
                <Cap style={{ display: 'block', marginTop: 2 }}>
                  这一份由后端的日程与情绪算出来，眼下手边没有数据。等后台挂上来，这里会显示她此刻的身体状态。
                </Cap>
              </div>
              <GlassButton size="md" onClick={() => setBodyOpen(false)}>
                关闭
              </GlassButton>
            </div>
          </Glass>
        </div>
      ) : null}
    </PageShell>
  );
}
