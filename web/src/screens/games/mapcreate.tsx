import { useCallback, useEffect, useState } from 'react';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import { GlassSlider } from '../../components/GlassSlider';
import { PageShell } from '../../components/PageShell';
import { PageHeader } from '../../components/kit';
import type { MapBuildView, MapHitRow } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Cap, InlineField, Section, ToolRow, Well } from './parts';

/**
 * 创建地图：Views/Games/MapCreatePage.xaml（343 行）+ 同名 code-behind。
 * 找地方 → 取多大一片 → 数一下这一片有什么 → 导入到游戏 → 补背景 → 自己的 JSON。
 * 检索与取片走 MapImportService（高德 / 开放街道图），落地走 MapService.AdoptAsync，
 * 背景走 MapBackgroundService（要开画面生成，没开就照原话回）。
 */

const PRESETS: { label: string; radius: number }[] = [
  { label: '街区', radius: 200 },
  { label: '一公里', radius: 500 },
  { label: '五公里', radius: 2500 },
];

const BATCHES = [
  { value: '3 张', label: '3 张' },
  { value: '6 张', label: '6 张' },
  { value: '12 张', label: '12 张' },
];

const batchCount = (label: string) => Number(label.replace(/[^0-9]/g, '')) || 3;

function radiusLabel(radius: number) {
  const span = radius * 2;
  const text =
    span >= 1000
      ? `${(span / 1000).toFixed(2).replace(/\.?0+$/, '')} 公里宽的一整片`
      : `${Math.round(radius)} 米为半径的一小片`;
  return `取中心点周围 ${text}`;
}

export function MapCreate({ bridge, back }: ScreenProps) {
  const [query, setQuery] = useState('');
  const [radius, setRadius] = useState(500);
  const [batch, setBatch] = useState('3 张');
  const [hits, setHits] = useState<MapHitRow[]>([]);
  const [chosen, setChosen] = useState<MapHitRow | null>(null);
  const [built, setBuilt] = useState<MapBuildView | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [amapKey, setAmapKey] = useState('');
  // 建之前先看清「现在这张图是谁、人站在哪」——这两个读不出来也要说，不能装作没有地图。
  const [here, setHere] = useState<{ map: string; scene: string } | null>(null);
  const [mapError, setMapError] = useState('');

  useEffect(() => {
    let alive = true;
    void bridge
      .request('map.state', {})
      .then((state) => {
        if (!alive) return;
        const scene = state.locations
          .flatMap((place) => place.scenes)
          .find((row) => row.id === state.currentSceneId);
        setHere({ map: state.name, scene: scene?.name ?? '' });
      })
      .catch((cause: unknown) => {
        if (alive) setMapError(`当前地图读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  const run = useCallback(
    async (work: () => Promise<string>) => {
      if (busy) return;
      setBusy(true);
      setStatus('');
      try {
        setStatus(await work());
      } catch (cause) {
        setStatus(cause instanceof Error ? cause.message : '宿主没有应答，这一步没做完。');
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  const search = () =>
    void run(async () => {
      const text = query.trim();
      if (text.length === 0) return '先输入点什么：城市、区县、街道，或者「120.15,30.27」这样的经纬度。';
      const result = await bridge.request('map.search', { query: text });
      setHits(result.hits);
      setChosen(result.hits[0] ?? null);
      setBuilt(null);
      return result.note ? `${result.message} ${result.note}` : result.message;
    });

  const build = () =>
    void run(async () => {
      if (!chosen) return '先在结果里点一处。';
      const result = await bridge.request('map.build', { ...chosen, radius, useBox: chosen.hasBox });
      setBuilt(result);
      return result.warning ? `${result.message}\n${result.warning}` : '预览好了：确认数量与范围再导入，导入这一步不会再联网。';
    });

  const adopt = () =>
    void run(async () => {
      if (!chosen) return '先在结果里点一处。';
      const result = await bridge.request('map.adopt', { ...chosen, radius, useBox: chosen.hasBox });
      setBuilt(null);
      return result.message;
    });

  const fillBackground = () =>
    void run(async () => {
      const result = await bridge.request('map.background.fill', { limit: batchCount(batch) });
      return result.message;
    });

  const importJson = () =>
    void run(async () => {
      const result = await bridge.request('map.importJson', {});
      return result.message;
    });

  const exportJson = () =>
    void run(async () => {
      const result = await bridge.request('map.exportJson', {});
      return result.message;
    });

  return (
    <PageShell>
      <PageHeader title="创建地图" subtitle="输入城市、区县、街道，或者直接填经纬度（例：120.15,30.27）。" onBack={back} />

      <div className="screen" style={{ maxWidth: 920, gap: 'var(--w-space-4)' }}>
        {mapError ? (
          <p style={{ margin: 0, fontSize: 'var(--w-size-caption)', color: 'var(--w-signal)', lineHeight: 1.6 }}>{mapError}</p>
        ) : here ? (
          <p style={{ margin: 0, fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)', lineHeight: 1.6 }}>
            {`现在这张图：${here.map || '没有名字'}${here.scene ? ` · 人站在 ${here.scene}` : ' · 还没有定下站在哪'}`}
          </p>
        ) : null}
        <Section>① 找地方</Section>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
          <div style={{ display: 'flex', gap: 'var(--w-space-2)', alignItems: 'center' }}>
            <InlineField
              value={query}
              onChange={setQuery}
              placeholder="城市 / 区县 / 街道，或直接写经纬度：120.15,30.27"
              fontSize="var(--w-size-small)"
              style={{ flex: 1 }}
            />
            <GlassButton size="md" onClick={search}>
              {busy ? '正在找…' : '检索'}
            </GlassButton>
          </div>
          {hits.length > 0 ? (
            <Glass as="section" tone="card" radius={12} style={{ padding: 0 }}>
              {hits.map((hit, index) => {
                const active = chosen?.placeId === hit.placeId && chosen?.name === hit.name;
                return (
                  <button
                    key={`${hit.source}-${hit.placeId}-${index}`}
                    type="button"
                    onClick={() => {
                      setChosen(hit);
                      setBuilt(null);
                    }}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      border: 0,
                      background: active ? 'var(--w-surface-tint)' : 'transparent',
                      padding: '10px 14px',
                      font: 'inherit',
                      cursor: 'pointer',
                      borderBottom: index === hits.length - 1 ? 0 : '1px solid var(--w-hairline)',
                    }}
                  >
                    <span style={{ display: 'block', fontSize: 'var(--w-size-body)', color: 'var(--w-ink-display)' }}>
                      {hit.title}
                    </span>
                    <Cap>{`${hit.subtitle || hit.adminPath} · ${hit.sourceLabel}`}</Cap>
                  </button>
                );
              })}
            </Glass>
          ) : null}
          <Cap>没填高德 Key 时检索退回开放街道图 —— 国内的中文店名与小路会少一些。填上 Key 自动改用高德。</Cap>
          <div style={{ display: 'flex', gap: 'var(--w-space-2)', alignItems: 'center' }}>
            <InlineField
              value={amapKey}
              onChange={setAmapKey}
              placeholder="高德 Key（可留空）"
              fontSize="var(--w-size-small)"
              style={{ flex: 1 }}
            />
            <GlassButton
              size="sm"
              onClick={() =>
                void run(async () => {
                  const result = await bridge.request('map.amapKey.set', { key: amapKey.trim() });
                  return result.message;
                })
              }
            >
              存 Key
            </GlassButton>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
          <Section>② 取多大一片</Section>
          <ToolRow>
            {PRESETS.map((preset) => (
              <Well
                key={preset.label}
                active={radius === preset.radius}
                onClick={() => setRadius(preset.radius)}
                style={{ padding: '6px 12px', borderRadius: 99 }}
              >
                {preset.label}
              </Well>
            ))}
          </ToolRow>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
            <Cap>半径</Cap>
            <div style={{ flex: 1 }}>
              <GlassSlider
                label="半径"
                width={220}
                value={radius / 2500}
                onChange={(next) => setRadius(Math.max(50, Math.round((next * 2500) / 50) * 50))}
                format={() => ''}
              />
            </div>
            <Cap>{`${radius} 米`}</Cap>
          </div>
          <Cap>{radiusLabel(radius)}</Cap>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
          <Section>③ 预览与导入</Section>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <GlassButton size="md" onClick={build}>
              {busy ? '正在数…' : '数一下这一片'}
            </GlassButton>
            <GlassButton size="md" onClick={adopt}>
              导入到游戏
            </GlassButton>
          </div>
          {built ? (
            <Glass as="section" tone="card" radius={12} style={{ padding: '10px 14px' }}>
              <span style={{ display: 'block', fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)' }}>{built.message}</span>
              <Cap>{`${built.scaleText} · 覆盖 ${built.extent} · ${built.sceneCount} 个场景`}</Cap>
              {built.warning ? <Cap style={{ color: 'var(--w-signal)' }}>{built.warning}</Cap> : null}
            </Glass>
          ) : null}
          <Cap>导入之后走路、天气、距离都按这张新图算；原地图会被覆盖。</Cap>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
          <Section>④ 背景</Section>
          <Cap>导入的地图只有形状与路名，画面得靠取景或 AI 补。这里按批给还缺背景的场景出图。</Cap>
          <ToolRow>
            {BATCHES.map((item) => (
              <Well
                key={item.value}
                active={batch === item.value}
                onClick={() => setBatch(item.value)}
                style={{ padding: '6px 12px', borderRadius: 99 }}
              >
                {item.label}
              </Well>
            ))}
          </ToolRow>
          <div>
            <GlassButton size="md" onClick={fillBackground}>
              {busy ? '正在出图…' : '补一批背景'}
            </GlassButton>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
          <Section>⑤ 自己的文件</Section>
          <Cap>导入一份地图 JSON（只有形状与路名），或者把现在这张导出去留着。</Cap>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <GlassButton size="md" onClick={importJson}>
              导入地图 JSON
            </GlassButton>
            <GlassButton size="md" onClick={exportJson}>
              导出当前地图
            </GlassButton>
          </div>
        </div>

        {status ? <Cap style={{ color: 'var(--w-signal)', whiteSpace: 'pre-wrap' }}>{status}</Cap> : null}
      </div>
    </PageShell>
  );
}
