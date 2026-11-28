import { useEffect, useState } from 'react';
import type { MemoryEntryRow, MemorySearchHit } from '../../bridge/protocol';
import { PageShell } from '../../components/PageShell';
import { PageHeader, Card } from '../../components/kit';
import type { ScreenProps } from '../types';
import { Cap, GhostSm, TextSm } from './parts';

/** 类型页签：全部 + 人类记忆层的四种（BuildKindChips 的原顺序）。 */
const KINDS = ['全部', '事件', '重要时刻', '印象', '照片'];

/** 一行结果：搜索给的是「凭什么命中」，列表给的是原文，两条路都收成这个形状。 */
type Hit = { id: string; text: string; kind: string; core: boolean; tags: string[]; why: string };

const fromEntry = (entry: MemoryEntryRow): Hit => ({
  id: entry.id,
  text: entry.text,
  kind: entry.kind,
  core: entry.core,
  tags: entry.tags,
  why: '',
});

const fromSearch = (hit: MemorySearchHit): Hit => ({
  id: hit.id,
  text: hit.text,
  kind: hit.kind,
  core: hit.core,
  tags: hit.tags,
  why: hit.why,
});

/**
 * 搜事件（MemorySearchPage.xaml，168 行）：搜索条 + 类型页签 + 结果。
 * 搜索结果来自宿主的检索（话里 / 标签 / 联想词 / 情绪 / 日期），每条带命中理由；
 * 没有输入时列出最新记得的那些，类型页签在本地按 Kind 过滤。
 */
export function MemorySearch({ bridge, navigate, back }: ScreenProps) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('全部');
  const [chain, setChain] = useState(false);
  const [entries, setEntries] = useState<MemoryEntryRow[]>([]);
  const [found, setFound] = useState<MemorySearchHit[]>([]);
  const [chainHits, setChainHits] = useState<{ id: string; text: string; why: string }[]>([]);
  const [charId, setCharId] = useState('');
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    let alive = true;
    void bridge
      .request('characters.list', {})
      .then(async (roster) => {
        const first = roster.characters[0];
        if (!first || !alive) return;
        setCharId(first.id);
        try {
          const result = await bridge.request('memory.list', { charId: first.id });
          if (alive) setEntries(result.entries);
        } catch (cause: unknown) {
          if (alive) setNote(`记忆条目读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
        }
      })
      .catch((cause: unknown) => {
        if (alive) setNote(`角色表读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  // 输入停下来再问宿主，敲每一个字都发一次没有意义。
  useEffect(() => {
    const text = query.trim();
    if (!charId || text.length === 0) {
      setFound([]);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      bridge
        .request('memory.search', { charId, query: text })
        .then((result) => {
          if (alive) setFound(result.hits);
        })
        .catch((cause: unknown) => {
          if (alive) setNote(cause instanceof Error ? cause.message : '这一次没有搜成。');
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 220);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [bridge, charId, query]);

  /** 链式：顺着一条线索在关联里走，命中理由也一起带回来。 */
  const runChain = async () => {
    const clue = query.trim();
    if (!charId || clue.length === 0) return;
    setNote('');
    try {
      const result = await bridge.request('memory.chain', { charId, clue });
      setChainHits(result.hits);
      if (result.hits.length === 0) setNote(result.summary || '没有连上任何一条。');
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这一次没有搜成。');
    }
  };

  const keepKind = (kindName: string, core: boolean): boolean => {
    if (kind === '全部') return true;
    if (kind === '事件') return kindName === 'Event';
    if (kind === '重要时刻') return core || kindName === 'Important';
    if (kind === '印象') return kindName === 'Abstraction';
    return kindName === 'Image';
  };

  const hits: Hit[] = (() => {
    if (query.trim().length === 0) return entries.filter((entry) => keepKind(entry.kind, entry.core)).map(fromEntry);
    if (chain && chainHits.length > 0) {
      return chainHits
        .map((hit) => {
          const full = entries.find((entry) => entry.id === hit.id);
          return { ...(full ? fromEntry(full) : { id: hit.id, text: hit.text, kind: '', core: false, tags: [], why: '' }), why: hit.why };
        })
        .filter((hit) => keepKind(hit.kind, hit.core));
    }
    return found.map(fromSearch).filter((hit) => keepKind(hit.kind, hit.core));
  })();

  return (
    <PageShell>
      <PageHeader title="搜事件" onBack={back} />

      <div className="screen">
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)', flexWrap: 'wrap' }}>
            <input
              className="k-field"
              style={{ flex: 1, minWidth: 180, fontSize: 'var(--w-size-body)' }}
              value={query}
              placeholder="一句话、#标签、一种感觉、或者 8月24号…"
              aria-label="搜事件"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && chain) void runChain();
              }}
            />
            <TextSm onClick={() => setQuery('')}>清空</TextSm>
            <GhostSm
              onClick={() => {
                const next = !chain;
                setChain(next);
                if (next) void runChain();
              }}
              style={{
                background: chain ? 'var(--w-surface-tint)' : undefined,
                fontWeight: chain ? 700 : 400,
                color: chain ? 'var(--w-ink-display)' : undefined,
              }}
            >
              {chain ? '链式 · 开' : '链式'}
            </GhostSm>
            <GhostSm onClick={() => navigate('/memoryGraph')}>关系网</GhostSm>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--w-space-1)' }}>
            {KINDS.map((item) => {
              const active = item === kind;
              return (
                <GhostSm
                  key={item}
                  onClick={() => setKind(item)}
                  style={{
                    background: active ? 'var(--w-surface-tint)' : undefined,
                    fontWeight: active ? 700 : 400,
                    color: active ? 'var(--w-ink-display)' : undefined,
                  }}
                >
                  {item}
                </GhostSm>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
            <Cap>
              {query.trim()
                ? `${searching ? '正在找…' : `「${query.trim()}」命中 ${hits.length} 件`}${kind === '全部' ? '' : ` · 只看${kind}`}`
                : `TA 记得 ${entries.length} 件（最新在这些）`}
            </Cap>
            <Cap>只在这份存档里</Cap>
          </div>
        </Card>

        {hits.length > 0 ? (
          <Card>
            {hits.map((entry, index) => (
              <div key={entry.id}>
                {index > 0 ? <div className="k-sep" role="presentation" /> : null}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 0' }}>
                  <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-display)' }}>{entry.text}</span>
                  <Cap>
                    {entry.core ? '核心记忆 · ' : ''}
                    {entry.tags.length > 0 ? entry.tags.map((tag) => `#${tag}`).join(' ') : '没有标签'}
                    {entry.why ? ` · ${entry.why}` : ''}
                  </Cap>
                </div>
              </div>
            ))}
          </Card>
        ) : (
          <div
            style={{
              padding: 'var(--w-space-3)',
              borderRadius: 'var(--w-radius-card)',
              border: '1px solid var(--w-hairline)',
              background: 'var(--w-surface-tint)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--w-space-1)',
            }}
          >
            <span style={{ fontSize: 'var(--w-size-body)', fontWeight: 700, color: 'var(--w-ink-body)' }}>
              {searching ? '正在找…' : '没找着。'}
            </span>
            <Cap>
              {note
                ? note
                : query.trim()
                  ? chain
                    ? `顺着「${query.trim()}」一条也没连上。换个线索：那个人名、那天的天气、当时说过的半句话。`
                    : `没有哪件事对上「${query.trim()}」。换条路试试：贴过的标签名、那种感觉的名字、或者那天的日子（8月24号）。`
                  : '还没记下什么事。多聊几句，重要的那些会被 TA 自己记住。'}
            </Cap>
          </div>
        )}
      </div>
    </PageShell>
  );
}
