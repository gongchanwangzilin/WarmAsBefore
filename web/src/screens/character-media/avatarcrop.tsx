import { useEffect, useState } from 'react';
import { PageShell } from '../../components/PageShell';
import { PageHeader } from '../../components/kit';
import type { ScreenProps } from '../types';
import { Cap, GhostSm, PrimarySm, TextSm } from './parts';

const RULE = { position: 'absolute', background: 'var(--w-hairline)' } as const;

/**
 * 头像裁剪（AvatarCropPage.xaml，119 行）：取景框 + 网格 + 底部取消/确认。
 * 这一版没有宿主侧的取图与缩放通路，所以「确认」走的是真实的
 * `characters.importAvatar`：宿主弹图片选择器，选完直接写进这个角色的头像；
 * 框里的图取自角色库的 avatarUrl —— 换完之后当场就能看见。
 */
export function Avatarcrop({ bridge, query, back }: ScreenProps) {
  const [showGrid, setShowGrid] = useState(true);
  const [charId, setCharId] = useState('');
  const [name, setName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const wanted = query.get('id')?.trim() ?? '';

  useEffect(() => {
    let alive = true;
    void bridge
      .request('characters.list', {})
      .then((roster) => {
        const target = roster.characters.find((row) => row.id === wanted) ?? roster.characters[0];
        if (!target || !alive) return;
        setCharId(target.id);
        setName(target.name);
        setAvatarUrl(target.avatarUrl ?? '');
      })
      .catch((cause: unknown) => {
        if (alive) setNote(cause instanceof Error ? cause.message : '角色读不出来。');
      });
    return () => {
      alive = false;
    };
  }, [bridge, wanted]);

  /** 确认：宿主弹图片选择器，选完这张就是这个角色的头像。 */
  const pick = async () => {
    if (!charId || busy) return;
    setBusy(true);
    setNote('');
    try {
      const result = await bridge.request('characters.importAvatar', { id: charId });
      if (result.canceled) {
        setNote('没有选图，头像没有换。');
      } else {
        setAvatarUrl(result.avatarUrl);
        setNote('换好了。');
      }
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这张图没有写进头像。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageShell>
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <PageHeader
          title={name ? `头像 · ${name}` : '头像'}
          onBack={back}
          right={<GhostSm onClick={() => setShowGrid(true)}>↺ 重置</GhostSm>}
        />

        <div style={{ position: 'relative', flex: 1, minHeight: 420, background: 'var(--w-bg)', overflow: 'hidden' }}>
          <div style={{ position: 'absolute', inset: 0, background: 'var(--w-surface-tint)', opacity: 0.4 }} />

          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -50%)',
              width: 'min(300px, calc(100% - 32px))',
              aspectRatio: '1',
              overflow: 'hidden',
              background: 'var(--w-bg)',
              border: '1px solid var(--w-hairline)',
              borderRadius: 2,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>还没有头像</span>
            )}

            {showGrid ? (
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden="true">
                <i style={{ ...RULE, left: '33.33%', top: 0, bottom: 0, width: 1 }} />
                <i style={{ ...RULE, left: '66.66%', top: 0, bottom: 0, width: 1 }} />
                <i style={{ ...RULE, top: '33.33%', left: 0, right: 0, height: 1 }} />
                <i style={{ ...RULE, top: '66.66%', left: 0, right: 0, height: 1 }} />
              </div>
            ) : null}
          </div>
        </div>

        <div style={{ padding: '10px 20px 4px', display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
          <GhostSm onClick={() => setShowGrid((value) => !value)} style={{ height: 32 }}>
            {showGrid ? '隐藏网格' : '显示网格'}
          </GhostSm>
          <span style={{ flex: 1, textAlign: 'center', fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>
            选图之后就按这张显示：网格只是帮你看构图
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'auto 1fr auto',
            alignItems: 'center',
            gap: 'var(--w-space-3)',
            padding: '10px 16px 14px',
            background: 'var(--w-surface-tint)',
          }}
        >
          <TextSm onClick={back}>取消</TextSm>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span
              style={{
                textAlign: 'center',
                fontSize: 'var(--w-size-caption)',
                color: 'var(--w-ink-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {name || 'TA'}
            </span>
            {note ? <Cap>{note}</Cap> : null}
          </span>
          <PrimarySm onClick={() => void pick()}>{busy ? '正在选图…' : '选一张图当头像'}</PrimarySm>
        </div>
      </div>
    </PageShell>
  );
}
