import { useEffect, useState } from 'react';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { PageHeader } from '../../components/kit';
import type { GameBoardView } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { InlineField } from './parts';

/**
 * 小游戏：Views/Games/GamePage.xaml（191 行）+ 同名 code-behind。
 *
 * 棋盘不再是本地画的一盘假棋：点格子走 `game.move`，开局走 `game.start`，
 * 棋盘、落子、AI 应手、胜负都在宿主 MiniGameEngine 里算（与原生那一页同一个引擎）。
 * 「嘲讽 / 投降 / 聊天」分别走 game.taunt / concede / chat。朗读与语音这一版没接。
 */

const SIZE = 15;
const CELL = 30;
const PAD = 16;
const SPAN = (SIZE - 1) * CELL;
const BOARD = SPAN + PAD * 2;
const STARS: [number, number][] = [
  [3, 3],
  [3, 11],
  [11, 3],
  [11, 11],
  [7, 7],
];

type Stone = { r: number; c: number; black: boolean };

/** 棋盘坐标换成百分比，缩放到任何宽度都落在交点上。 */
const pct = (value: number) => `${(value / BOARD) * 100}%`;

export function Game({ bridge, back }: ScreenProps) {
  const [board, setBoard] = useState<GameBoardView | null>(null);
  const [display, setDisplay] = useState('正在开局…');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const push = (who: '你' | 'TA', text: string) => {
    if (!text) return;
    setMessages((list) => [...list, `${who}: ${text}`]);
  };

  useEffect(() => {
    let alive = true;
    void bridge
      .request('game.start', { kind: 'Gobang' })
      .then((result) => {
        if (!alive) return;
        setBoard(result.board);
        setDisplay(result.board.over ? result.board.winner : '轮到你走');
        push('TA', result.message);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setError(`这一局开不起来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
    // 引擎的问候是异步回来的（AI 那句），只听一次就够
    const off = bridge.onEvent('data.changed', () => undefined);
    return () => {
      alive = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const place = async (r: number, c: number) => {
    if (busy || !board || board.over) return;
    if (board.cells[r]?.[c]) return;
    setBusy(true);
    setError('');
    try {
      const result = await bridge.request('game.move', { r, c });
      setBoard(result.board);
      if (!result.ok) {
        setError(result.message || '这一步没走成。');
      } else if (result.board.over) {
        setDisplay(result.board.winner || '这一局结束了');
        push('TA', result.message);
      } else {
        setDisplay('轮到你走');
        if (result.message) push('TA', result.message);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '这一步没走成，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  const taunt = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await bridge.request('game.taunt', {});
      push('TA', result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '没撩成，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  const concede = async () => {
    if (busy) return;
    if (!window.confirm('这一局投了？棋盘会停在这里。')) return;
    setBusy(true);
    try {
      const result = await bridge.request('game.concede', {});
      setBoard(result.board);
      setDisplay(result.board.winner || '你投了');
      push('TA', result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '没有投成，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    push('你', text);
    setInput('');
    setBusy(true);
    try {
      const result = await bridge.request('game.chat', { text });
      push('TA', result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '这句话没有回音，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  const size = board?.cells.length ?? SIZE;
  const stones: Stone[] = [];
  board?.cells.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (cell === '●') stones.push({ r, c, black: true });
      if (cell === '○') stones.push({ r, c, black: false });
    }),
  );

  return (
    <PageShell>
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%' }}>
        <PageHeader
          title="五子棋"
          onBack={back}
          right={<span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>TA</span>}
        />

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'stretch',
            gap: 'var(--w-space-3)',
            padding: 'var(--w-space-3) var(--w-pad-page)',
            flex: '1 1 auto',
            minHeight: 0,
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
              flex: '0 0 auto',
              width: `min(${BOARD}px, 100%)`,
              minWidth: 0,
            }}
          >
            <span
              style={{
                fontSize: 'var(--w-size-caption)',
                color: 'var(--w-ink-muted)',
                maxWidth: '100%',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {error || display}
            </span>
            <div
              style={{
                position: 'relative',
                width: '100%',
                aspectRatio: '1 / 1',
                borderRadius: 10,
                border: '1px solid var(--w-edge)',
                background: 'var(--w-surface-tint)',
              }}
            >
              <svg
                viewBox={`0 0 ${BOARD} ${BOARD}`}
                width="100%"
                height="100%"
                aria-hidden="true"
                style={{ position: 'absolute', inset: 0, display: 'block' }}
              >
                {Array.from({ length: size }, (_, i) => (
                  <line key={`h${i}`} x1={PAD} y1={PAD + i * CELL} x2={PAD + SPAN} y2={PAD + i * CELL} stroke="var(--w-edge)" strokeWidth={1} />
                ))}
                {Array.from({ length: size }, (_, i) => (
                  <line key={`v${i}`} x1={PAD + i * CELL} y1={PAD} x2={PAD + i * CELL} y2={PAD + SPAN} stroke="var(--w-edge)" strokeWidth={1} />
                ))}
                {size === 15
                  ? STARS.map(([r, c]) => (
                      <circle key={`s${r}-${c}`} cx={PAD + c * CELL} cy={PAD + r * CELL} r={3} fill="var(--w-ink-muted)" />
                    ))
                  : null}
                {stones.map((stone) => (
                  <circle
                    key={`o${stone.r}-${stone.c}`}
                    cx={PAD + stone.c * CELL}
                    cy={PAD + stone.r * CELL}
                    r={CELL * 0.41}
                    fill={stone.black ? 'var(--w-ink-display)' : 'var(--w-bg)'}
                    stroke={stone.black ? 'none' : 'var(--w-edge)'}
                    strokeWidth={stone.black ? 0 : 1}
                  />
                ))}
              </svg>

              {Array.from({ length: size }, (_, r) =>
                Array.from({ length: size }, (_, c) => {
                  const taken = Boolean(board?.cells[r]?.[c]);
                  return (
                    <button
                      key={`p${r}-${c}`}
                      type="button"
                      aria-label={`第 ${r + 1} 行第 ${c + 1} 列`}
                      disabled={busy || !board || board.over || taken}
                      onClick={() => void place(r, c)}
                      style={{
                        position: 'absolute',
                        left: pct(PAD + c * CELL - 13),
                        top: pct(PAD + r * CELL - 13),
                        width: pct(26),
                        height: pct(26),
                        padding: 0,
                        border: 0,
                        background: 'none',
                        cursor: taken || busy ? 'default' : 'pointer',
                      }}
                    />
                  );
                }),
              )}
            </div>
          </div>

          <Glass tone="card" radius={12} style={{ flex: '1 1 320px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)', padding: 8, minHeight: 0 }}>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--w-space-2)',
                  flex: 1,
                  minHeight: 140,
                  maxHeight: 'clamp(180px, 46vh, 460px)',
                  overflowY: 'auto',
                }}
              >
                {messages.length === 0 ? (
                  <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>开局那句还没回来…</span>
                ) : null}
                {messages.map((text, index) => {
                  const mine = text.startsWith('你: ');
                  return (
                    <div key={index} style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start' }}>
                      <div
                        style={{
                          maxWidth: 'min(260px, 86%)',
                          padding: '8px 10px',
                          borderRadius: 'var(--w-radius-well)',
                          background: mine ? 'var(--w-signal)' : 'var(--w-surface-tint)',
                          color: mine ? 'var(--w-ink-on-signal)' : 'var(--w-ink-body)',
                          border: mine ? '0' : '1px solid var(--w-hairline)',
                          fontSize: 'var(--w-size-small)',
                          lineHeight: 1.55,
                          wordBreak: 'break-word',
                        }}
                      >
                        {text}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
                <InlineField value={input} onChange={setInput} placeholder="和 TA 说点什么…" onEnter={() => void send()} style={{ flex: 1, minWidth: 0 }} />
                <GlassButton size="sm" onClick={() => void send()}>
                  发送
                </GlassButton>
              </div>
            </div>
          </Glass>
        </div>

        <div
          style={{
            position: 'sticky',
            bottom: 0,
            padding: '6px 8px 10px',
            background: 'var(--w-tint-bar)',
            borderTop: '1px solid var(--w-hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--w-space-2)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 'var(--w-space-3)' }}>
            <GlassButton size="sm" onClick={() => void taunt()}>
              嘲讽
            </GlassButton>
            <button
              type="button"
              className="k-textbtn"
              style={{ color: 'var(--w-signal)', height: 34, padding: '0 14px' }}
              onClick={() => void concede()}
            >
              投降
            </button>
            <GlassButton size="sm" disabled>
              朗读
            </GlassButton>
            <button
              type="button"
              className="k-textbtn"
              style={{
                height: 34,
                width: 44,
                padding: 0,
                background: 'var(--w-surface-tint)',
                borderRadius: 'var(--w-radius-button)',
                color: 'var(--w-ink-body)',
              }}
              disabled
              title="语音输入还没有接上（要宿主开麦克风）"
            >
              语音
            </button>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
