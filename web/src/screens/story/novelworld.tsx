import { useCallback, useEffect, useState } from 'react';
import { Card, Empty, Field, PageHeader, Sep } from '../../components/kit';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { SignalButton } from '../../components/SignalButton';
import type { ScreenProps } from '../types';

type PlayNode = {
  index: number;
  total: number;
  narration: string;
  options: string[];
  ended: boolean;
  anchor: string;
};

type LogLine = { mine: boolean; text: string; cap?: string };

type CharacterCard = {
  name: string;
  fromSource: boolean;
  sourceMissing: boolean;
  sourceLength: number;
  mentions: number;
  quotes: string[];
  relations: { name: string; count: number }[];
  events: string[];
  branches: string[];
};

/**
 * 平行宇宙：NovelWorldPage.xaml 的 Web 版，但这里不是聊天页 ——
 * 导入时模型把小说拆成了「叙述 + 选项」，这一页把那几节当剧本演，全程不问模型。
 *
 * 回答有两条路：点选项，或者自己打字。打字走宿主 NovelPlaybook 的本地二元组匹配，
 * 匹配不上就如实说「这一节没有这条路」并列出可走的几条 —— 页面不补一句剧情糊过去。
 */
export function Novelworld({ bridge, query, back, navigate }: ScreenProps) {
  const id = query.get('id') ?? '';
  const [title, setTitle] = useState('');
  const [characters, setCharacters] = useState<string[]>([]);
  const [node, setNode] = useState<PlayNode | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [input, setInput] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<CharacterCard | null>(null);
  const [cardError, setCardError] = useState('');
  const [cardBusy, setCardBusy] = useState('');
  const [typedName, setTypedName] = useState('');

  useEffect(() => {
    let alive = true;
    if (!id) {
      setError('没有指定哪一份平行宇宙。');
      return;
    }
    bridge
      .request('novels.play', { id })
      .then((view) => {
        if (!alive) return;
        setTitle(view.title);
        setCharacters(view.titleCharacters);
        setNode({
          index: view.index,
          total: view.total,
          narration: view.narration,
          options: view.options,
          ended: view.ended,
          anchor: view.anchor,
        });
        setLog([{ mine: false, text: view.narration, cap: view.anchor || undefined }]);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setError(`这一份读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
    return () => {
      alive = false;
    };
  }, [bridge, id]);

  const answer = useCallback(
    async (payload: { option?: number; text?: string }) => {
      if (!node || busy) return;
      setBusy(true);
      setNote('');
      try {
        const result = await bridge.request('novels.answer', {
          id,
          node: node.index,
          ...payload,
        });
        if (!result.matched) {
          setNote(result.note);
          if (payload.text) setLog((lines) => [...lines, { mine: true, text: payload.text! }]);
          return;
        }
        const picked = typeof payload.option === 'number' ? node.options[payload.option] : (payload.text ?? '').trim();
        setLog((lines) => [
          ...lines,
          { mine: true, text: payload.text?.trim() || picked },
          { mine: false, text: result.reply, cap: result.next.anchor || undefined },
        ]);
        setInput('');
        setNode({
          index: result.next.index,
          total: result.next.total,
          narration: result.next.narration,
          options: result.next.options,
          ended: result.next.ended,
          anchor: result.next.anchor,
        });
        setNote(result.note);
      } catch (cause) {
        setNote(`这一步没有走成：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      } finally {
        setBusy(false);
      }
    },
    [bridge, busy, id, node],
  );

  const extract = useCallback(
    async (name: string) => {
      setCardBusy(name);
      setCardError('');
      try {
        const result = await bridge.request('novels.character', { id, name });
        setCard({
          name: result.name,
          fromSource: result.fromSource,
          sourceMissing: result.sourceMissing,
          sourceLength: result.sourceLength,
          mentions: result.mentions,
          quotes: result.quotes,
          relations: result.relations,
          events: result.events,
          branches: result.branches,
        });
      } catch (cause) {
        setCard(null);
        setCardError(`这份设定抽不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      } finally {
        setCardBusy('');
      }
    },
    [bridge, id],
  );

  return (
    <PageShell>
      <PageHeader
        title={title || '平行宇宙'}
        subtitle={characters.length > 0 ? `世界角色：${characters.join('、')}` : undefined}
        onBack={back}
      />

      <div className="screen" style={{ maxWidth: 960 }}>
        {error ? (
          <p className="cap cap--warn">
            {error}{' '}
            <button type="button" className="m-btn m-btn--sm" onClick={() => navigate('/novelselect')}>
              去平行宇宙列表
            </button>
          </p>
        ) : null}

        {!error && !node ? (
          <div style={{ display: 'flex', justifyContent: 'center', minHeight: 'clamp(160px, 32vh, 300px)', alignItems: 'center' }}>
            <Empty title="正在翻开这本书" reason="读剧本只用盘上的数据，不问模型。" />
          </div>
        ) : null}

        {node ? (
          <>
            <Glass as="div" tone="card" radius={12} style={{ padding: 'var(--w-space-4)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-3)' }}>
                <span className="cap">{`第 ${node.index + 1}/${node.total} 节`}</span>
                <span className="cap">{node.ended ? '已是最后一节' : '本地剧本 · 不走模型'}</span>
              </div>
              <p
                style={{
                  margin: 'var(--w-space-2) 0 0',
                  fontSize: 'var(--w-size-body)',
                  lineHeight: 1.8,
                  whiteSpace: 'pre-wrap',
                  color: 'var(--w-ink-body)',
                }}
              >
                {node.narration}
              </p>
              {node.anchor ? <span className="cap">{`锚点：${node.anchor}`}</span> : null}
            </Glass>

            {log.length > 1 ? (
              <Card title="走过的话" note="点选项和自己打的字都记在这里；宿主没接上的那句不会被编出来。">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-1)' }}>
                  {log.slice(0, -1).map((line, index) => (
                    <div key={index} style={{ display: 'flex', justifyContent: line.mine ? 'flex-end' : 'flex-start' }}>
                      <div
                        style={{
                          maxWidth: 'min(520px, 88%)',
                          padding: 'var(--w-space-2) var(--w-space-3)',
                          borderRadius: 'var(--w-radius-well)',
                          background: line.mine ? 'var(--w-tint-button)' : 'var(--w-tint-card)',
                          color: 'var(--w-ink-body)',
                          fontSize: 'var(--w-size-small)',
                          lineHeight: 1.7,
                          whiteSpace: 'pre-wrap',
                        }}
                      >
                        {line.text}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            ) : null}

            <Card title="这一节怎么走" note="点一条路，或者自己打一句话 —— 打字由本地比对决定走不走得通。">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
                {node.options.length === 0 ? (
                  <span className="cap">这一节没有分支选项：话能说，剧情不再拐弯。</span>
                ) : (
                  node.options.map((option, index) => (
                    <div key={option} style={{ display: 'flex' }}>
                      <GlassButton size="sm" onClick={() => void answer({ option: index })}>
                        {option}
                      </GlassButton>
                    </div>
                  ))
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
                  <div
                    style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      padding: '0 10px',
                      borderRadius: 'var(--w-radius-well)',
                      background: 'var(--w-surface-tint)',
                    }}
                  >
                    <Field
                      label="或者自己回答这一节"
                      value={input}
                      onChange={setInput}
                      placeholder="或者自己回答这一节…"
                    />
                  </div>
                  <SignalButton
                    onClick={() => {
                      if (!input.trim()) return;
                      void answer({ text: input });
                    }}
                  >
                    回答
                  </SignalButton>
                </div>
                {busy ? <span className="cap">正在本地比对…</span> : null}
                {note ? <span className="cap">{note}</span> : null}
              </div>
            </Card>

            <Card
              title="从这本书里抽一个人的设定"
              note="本地扫原文：出场句子、和谁一起出现、牵到哪些事件与分支。旧导入没有存原文时只给索引里那几句。"
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--w-space-2)' }}>
                {characters.length === 0 ? (
                  <span className="cap">导入时没有摘出角色名，原文里出现过的名字也可以直接查。</span>
                ) : (
                  characters.map((name) => (
                    <GlassButton key={name} size="sm" onClick={() => void extract(name)}>
                      {cardBusy === name ? `${name}·抽取中…` : name}
                    </GlassButton>
                  ))
                )}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '0 10px',
                    borderRadius: 'var(--w-radius-well)',
                    background: 'var(--w-surface-tint)',
                    minWidth: 200,
                  }}
                >
                  <Field
                    label="按名字查（原文里出现即可）"
                    value={typedName}
                    onChange={setTypedName}
                    placeholder="不在上面就自己输名字…"
                  />
                </div>
                <GlassButton
                  size="sm"
                  onClick={() => {
                    const name = typedName.trim();
                    if (name) void extract(name);
                  }}
                >
                  {typedName.trim() && cardBusy === typedName.trim() ? '抽取中…' : '抽这个人的设定'}
                </GlassButton>
              </div>
              {cardError ? <span className="cap cap--warn">{cardError}</span> : null}
              {card ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)', marginTop: 'var(--w-space-3)' }}>
                  <Sep />
                  <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>
                    {card.name}·出场 {card.mentions} 句
                    {card.sourceMissing
                      ? '（这本书没有存原文：只给了索引里的条目）'
                      : card.fromSource
                        ? `（原文 ${card.sourceLength} 字里摘的）`
                        : '（原文里没有出现这个名字）'}
                  </span>
                  {card.quotes.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {card.quotes.map((quote, index) => (
                        <span key={index} className="cap">{`· ${quote}`}</span>
                      ))}
                    </div>
                  ) : null}
                  {card.relations.length > 0 ? (
                    <span className="cap">
                      {`同场出现：${card.relations.map((r) => `${r.name}(${r.count})`).join('、')}`}
                    </span>
                  ) : null}
                  {card.events.map((event, index) => (
                    <span key={`e${index}`} className="cap">{`事件 · ${event}`}</span>
                  ))}
                  {card.branches.map((branch, index) => (
                    <span key={`b${index}`} className="cap">{`分支 · ${branch}`}</span>
                  ))}
                </div>
              ) : null}
            </Card>
          </>
        ) : null}
      </div>
    </PageShell>
  );
}
