import { useCallback, useEffect, useState } from 'react';
import { PageShell } from '../../components/PageShell';
import { PageHeader } from '../../components/kit';
import type { MaterialBackground, MaterialMusic } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Cap, GhostSm, PrimarySm, Well } from './parts';

type LibTab = 'backgrounds' | 'music';

const TAB_BASE = {
  minHeight: 34,
  padding: '10px 6px',
  border: 0,
  borderRadius: 'var(--w-radius-button)',
  font: 'inherit',
  fontSize: 'var(--w-size-small)',
  cursor: 'pointer',
} as const;

/** 时长：`3:02`。 */
function clock(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * 素材库（MaterialsPage.xaml，202 行）：背景库 / 音乐库两页签 + 网格 + 导入。
 * 两张表来自宿主的 MaterialLibrary；导入走系统选文件框，选完立刻进库并上屏。
 */
export function Materials({ bridge, back }: ScreenProps) {
  const [tab, setTab] = useState<LibTab>('backgrounds');
  const [backgrounds, setBackgrounds] = useState<MaterialBackground[]>([]);
  const [music, setMusic] = useState<MaterialMusic[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(0);
  const isMusic = tab === 'music';

  useEffect(() => {
    let alive = true;
    void bridge
      .request('materials.list', {})
      .then((result) => {
        if (!alive) return;
        setBackgrounds(result.backgrounds);
        setMusic(result.music);
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setStatus(cause instanceof Error ? cause.message : '素材库读不出来。');
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge, ticket]);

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

  const importItem = () =>
    void run(async () => {
      const result = isMusic
        ? await bridge.request('materials.importMusic', {})
        : await bridge.request('materials.importBackground', {});
      return result.canceled ? '没有选文件，库里没变。' : result.message;
    });

  const remove = (kind: 'backgrounds' | 'music', id: string, name: string) => {
    if (!window.confirm(`从库里删掉「${name}」？文件会一起删，用到它的地方会退回默认。`)) return;
    void run(async () => {
      await bridge.request('materials.delete', { kind: kind === 'music' ? 'music' : 'background', id });
      return `删掉了「${name}」。`;
    });
  };

  const rename = (kind: 'backgrounds' | 'music', id: string, name: string) => {
    const next = window.prompt('改成什么名字？', name);
    if (next === null || next.trim().length === 0 || next.trim() === name) return;
    void run(async () => {
      await bridge.request('materials.rename', { kind: kind === 'music' ? 'music' : 'background', id, name: next.trim() });
      return `改名了：「${next.trim()}」。`;
    });
  };

  const count = isMusic ? music.length : backgrounds.length;

  return (
    <PageShell>
      <PageHeader
        title="素材库"
        onBack={back}
        right={
          <span
            style={{
              padding: '5px 10px',
              borderRadius: '99px',
              background: 'var(--w-surface-tint)',
              fontSize: 'var(--w-size-small)',
              color: 'var(--w-ink-display)',
            }}
          >
            {`背景 ${backgrounds.length} · 音乐 ${music.length}`}
          </span>
        }
      />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--w-space-2)', padding: '16px var(--w-pad-page) 0' }}>
        <button
          type="button"
          aria-pressed={!isMusic}
          onClick={() => setTab('backgrounds')}
          style={{
            ...TAB_BASE,
            background: isMusic ? 'transparent' : 'var(--w-surface-tint)',
            color: isMusic ? 'var(--w-ink-body)' : 'var(--w-ink-display)',
            fontWeight: isMusic ? 400 : 700,
          }}
        >
          背景库
        </button>
        <button
          type="button"
          aria-pressed={isMusic}
          onClick={() => setTab('music')}
          style={{
            ...TAB_BASE,
            background: isMusic ? 'var(--w-surface-tint)' : 'transparent',
            color: isMusic ? 'var(--w-ink-display)' : 'var(--w-ink-body)',
            fontWeight: isMusic ? 700 : 400,
          }}
        >
          音乐库
        </button>
      </div>

      <div className="screen">
        {count === 0 ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 'var(--w-space-3)',
              padding: 32,
              minHeight: 320,
            }}
          >
            <Well width={96} height={96} radius="99px" />
            <h2 style={{ margin: 0, fontSize: 'var(--w-size-title)', fontWeight: 600, color: 'var(--w-ink-display)' }}>
              {isMusic ? '音乐库还是空的' : '背景库还是空的'}
            </h2>
            <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-faint)' }}>
              {isMusic ? '导入音乐后可设为左键音/右键音/按键音/背景音' : '导入 JPG / PNG / MP4 背景，可在地图里选用'}
            </span>
            {status ? <Cap>{status}</Cap> : null}
          </div>
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
                gap: 'var(--w-space-2)',
              }}
            >
              {isMusic
                ? music.map((item) => (
                    <Card key={item.id}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                        <span
                          style={{
                            fontSize: 'var(--w-size-small)',
                            color: 'var(--w-ink-display)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.name}
                        </span>
                        <Cap>{`${item.format.toUpperCase()} · ${clock(item.durationMs)}`}</Cap>
                        <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                          <GhostSm onClick={() => rename('music', item.id, item.name)}>改名</GhostSm>
                          <GhostSm onClick={() => remove('music', item.id, item.name)} style={{ color: 'var(--w-signal)' }}>
                            删掉
                          </GhostSm>
                        </div>
                      </div>
                    </Card>
                  ))
                : backgrounds.map((item) => (
                    <Card key={item.id}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                        <div
                          style={{
                            aspectRatio: '16 / 10',
                            borderRadius: 'var(--w-radius-well)',
                            overflow: 'hidden',
                            background: 'var(--w-surface-tint)',
                            border: '1px solid var(--w-hairline)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {item.thumbUrl ? (
                            <img src={item.thumbUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <Cap>{item.isVideo ? '视频背景' : '图片背景'}</Cap>
                          )}
                        </div>
                        <span
                          style={{
                            fontSize: 'var(--w-size-small)',
                            color: 'var(--w-ink-display)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.name}
                        </span>
                        <Cap>{item.isVideo ? '视频背景 · MP4' : item.format.toUpperCase()}</Cap>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <GhostSm onClick={() => rename('backgrounds', item.id, item.name)}>改名</GhostSm>
                          <GhostSm onClick={() => remove('backgrounds', item.id, item.name)} style={{ color: 'var(--w-signal)' }}>
                            删掉
                          </GhostSm>
                        </div>
                      </div>
                    </Card>
                  ))}
            </div>
            {status ? <Cap>{status}</Cap> : null}
          </>
        )}

        {!loaded ? <Cap>正在读素材库…</Cap> : null}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--w-space-3)', padding: '0 var(--w-pad-page) var(--w-space-4)' }}>
        {isMusic ? <span /> : <PrimarySm onClick={importItem}>{busy ? '正在导入…' : '导入背景'}</PrimarySm>}
        {isMusic ? <PrimarySm onClick={importItem}>{busy ? '正在导入…' : '导入音乐'}</PrimarySm> : <span />}
      </div>
    </PageShell>
  );
}

/** 一件素材的小卡（和记忆条目、展示案用的是同一层玻璃）。 */
function Card({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        padding: 10,
        borderRadius: 'var(--w-radius-card)',
        border: '1px solid var(--w-hairline)',
        background: 'var(--w-surface-tint)',
      }}
    >
      {children}
    </div>
  );
}
