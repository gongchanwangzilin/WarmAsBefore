import { useCallback, useEffect, useState } from 'react';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { PageHeader, Select } from '../../components/kit';
import type { MapPhotoRow, MapPhotosView } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Cap, Section, Well } from './parts';

/**
 * 取景与导入（Views/Games/MapCapturePage.xaml）：照片进出 · 这一组绑定 · 前几张已绑。
 * 电脑端不能拍照：照片从取景包或选图进来，落成「未绑」，再在下面记上它属于哪条街 / 哪个户型。
 * 绑定走 MapService.RebindPhotoAsync，跨层错绑会被空间校验拦下，原话直接上屏。
 */

export function MapCapture({ bridge, back }: ScreenProps) {
  const [view, setView] = useState<MapPhotosView | null>(null);
  const [selected, setSelected] = useState('');
  const [street, setStreet] = useState(true);
  const [streetPick, setStreetPick] = useState('');
  const [scenePick, setScenePick] = useState('');
  const [streetT, setStreetT] = useState(0.5);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(0);

  useEffect(() => {
    let alive = true;
    void bridge
      .request('map.photos.list', {})
      .then((result) => {
        if (!alive) return;
        setView(result);
        setSelected((now) => now || (result.photos.find((photo) => photo.binding === '')?.id ?? result.photos[0]?.id ?? ''));
        setStreetPick((now) => now || (result.streets[0]?.id ?? ''));
        setScenePick((now) => now || (result.scenes[0]?.id ?? ''));
      })
      .catch((cause: unknown) => {
        if (alive) setStatus(cause instanceof Error ? cause.message : '这张图上的取景照片读不出来。');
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

  const importPhotos = () =>
    void run(async () => {
      const result = await bridge.request('map.photos.import', {});
      return result.message;
    });

  const importBundle = () =>
    void run(async () => {
      const result = await bridge.request('map.captures.import', {});
      return result.message;
    });

  const exportBundle = () =>
    void run(async () => {
      const result = await bridge.request('map.captures.export', {});
      return result.message;
    });

  const bind = () =>
    void run(async () => {
      if (!selected) return '先在下面点一张照片。';
      const result = street
        ? await bridge.request('map.photos.bind', { id: selected, binding: 'street', streetId: streetPick, streetT })
        : await bridge.request('map.photos.bind', { id: selected, binding: 'indoor', targetSceneId: scenePick });
      return result.message;
    });

  const removePhoto = (photo: MapPhotoRow) => {
    if (!window.confirm('删掉这张照片？文件会一起删。')) return;
    void run(async () => {
      await bridge.request('map.photos.remove', { id: photo.id });
      return '删掉了。';
    });
  };

  const photos = view?.photos ?? [];
  const current = photos.find((photo) => photo.id === selected);
  const bound = photos.filter((photo) => photo.binding !== '');

  return (
    <PageShell>
      <PageHeader
        title="取景与导入"
        subtitle={photos.length === 0 ? '还没出发' : `${photos.length} 张照片 · ${bound.length} 张已绑`}
        onBack={back}
      />

      <div className="screen" style={{ maxWidth: 720, gap: 'var(--w-space-3)' }}>
        <Glass tone="card" radius={12}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)', padding: 'var(--w-space-2)' }}>
            <Section>照片进出</Section>
            <Cap>电脑端不能取景：照片传过来在这里导入。图上会先落成「未绑」，选中一张再记绑定。</Cap>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--w-space-2)' }}>
              <GlassButton size="sm" onClick={importPhotos}>
                {busy ? '正在导入…' : '导入照片…'}
              </GlassButton>
              <GlassButton size="sm" onClick={importBundle}>
                打开取景包…
              </GlassButton>
              <GlassButton size="sm" onClick={exportBundle}>
                导出取景包…
              </GlassButton>
            </div>
          </div>
        </Glass>

        <Glass tone="card" radius={12}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)', padding: 'var(--w-space-2)' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--w-space-2)' }}>
              <Section>这一组绑定</Section>
              <Well active={street} onClick={() => setStreet(true)} style={{ padding: '4px 12px', border: '1px solid var(--w-hairline)' }}>
                街道
              </Well>
              <Well active={!street} onClick={() => setStreet(false)} style={{ padding: '4px 12px', border: '1px solid var(--w-hairline)' }}>
                室内
              </Well>
            </div>
            <Cap>{current ? `这组绑定给：${current.bindingText} · 第 ${current.order} 张` : '先在下面点一张照片。'}</Cap>

            {street ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
                <Cap>街道照落在这条街上：选街 → 拉位置。同一街道不同位置可各拍一张。</Cap>
                <Select
                  value={streetPick}
                  label="选一条街"
                  onChange={setStreetPick}
                  options={(view?.streets ?? []).map((row) => ({ value: row.id, label: row.name }))}
                />
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>在这条街上的位置</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={streetT}
                    onChange={(event) => setStreetT(Number(event.target.value))}
                    style={{ width: '100%', accentColor: 'var(--w-signal)' }}
                  />
                </label>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
                <Cap>室内照要落在具体户型上：跨层错绑会被拦下来。</Cap>
                <Select
                  value={scenePick}
                  label="落在哪个户型"
                  onChange={setScenePick}
                  options={(view?.scenes ?? []).map((row) => ({
                    value: row.id,
                    label: `${row.name}${row.floor === null ? '' : ` · ${row.floor} 楼`}${row.unit ? ` · ${row.unit}` : ''}`,
                  }))}
                />
              </div>
            )}
            <div>
              <GlassButton size="md" onClick={bind}>
                {busy ? '正在记…' : '记上这组绑定'}
              </GlassButton>
            </div>
          </div>
        </Glass>

        <Glass tone="card" radius={12}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)', padding: 'var(--w-space-2)' }}>
            <Section>图上的照片</Section>
            {photos.length === 0 ? (
              <Cap>还没有照片：导入一张，或者打开一个取景包。</Cap>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))', gap: 'var(--w-space-2)' }}>
                {photos.map((photo) => {
                  const active = photo.id === selected;
                  return (
                    <div
                      key={photo.id}
                      style={{
                        border: `1px solid ${active ? 'var(--w-signal)' : 'var(--w-hairline)'}`,
                        borderRadius: 'var(--w-radius-card)',
                        overflow: 'hidden',
                        background: 'var(--w-surface-tint)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setSelected(photo.id)}
                        style={{ display: 'block', width: '100%', aspectRatio: '4 / 3', border: 0, padding: 0, background: 'var(--w-bg)', cursor: 'pointer' }}
                      >
                        {photo.url ? (
                          <img src={photo.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : null}
                      </button>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, padding: '6px 8px' }}>
                        <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-label)' }}>{photo.bindingText}</span>
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={() => removePhoto(photo)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') removePhoto(photo);
                          }}
                          style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-signal)', cursor: 'pointer' }}
                        >
                          删掉
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Glass>

        {status ? <Cap style={{ color: 'var(--w-signal)' }}>{status}</Cap> : null}
      </div>
    </PageShell>
  );
}
