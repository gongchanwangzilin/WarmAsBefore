import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MapEdgeRow, MapLocationRow, MapSceneRow } from '../../bridge/protocol';
import { useEscape } from '../../lib/keys';
import type { ScreenProps } from '../types';
import { Cap, Fab, Section, ToolRow, Well } from './parts';

/**
 * 地图：Views/Games/MapPage.xaml（439 行）+ 同名 code-behind。
 * 高德式全屏地图：画布铺满整页，控件浮在图上，没有顶栏。
 * 左上搜索胶囊与状态条、右上图层钮、右侧缩放 / 定位 / 指南针、左下比例尺、
 * 底部抽屉；图层面板从右侧滑出（336 宽）。
 * 画布本身由 MapCanvasDrawable 现画（纸面网格 + 卡片 + 连线），这里画的是同一张「纸面」。
 */

const CHIP = { margin: '0 8px 8px 0' } as const;

const TILE_SOURCES = ['手工绘制', '高德路网', '高德卫星', 'OSM', '本地缓存', '离线包'];

const TILE_NOTES: Record<string, string> = {
  手工绘制: '只画你自己的地点与路网，不联网。',
  高德路网: '高德瓦片（GCJ-02，落图时按 WGS-84 偏回来），中文路名。',
  高德卫星: '高德卫星影像（GCJ-02），没有路名，适合看地块与屋顶。',
  OSM: '开放街道图（WGS-84）。志愿者服务器，并发压到 2，别当自家图床用。',
  本地缓存: '只用本地缓存里的瓦片，不发任何请求。切到这个来源前先联网逛一遍要用的区域。',
  离线包: '读取你选的 .mbtiles 文件：整个地区都在本地，没网也能看。',
};

type Mode = 'view' | 'edit' | 'link' | 'doodle';

const MODE_LABEL: Record<Mode, string> = {
  view: '浏览',
  edit: '编辑',
  link: '连线',
  doodle: '涂鸦',
};

export function Map({ bridge, navigate, back }: ScreenProps) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  // Esc 收面板：先收图层面板，再收搜索胶囊 —— 一次退一层。
  useEscape(panelOpen || searchOpen, () => {
    if (panelOpen) setPanelOpen(false);
    else setSearchOpen(false);
  });
  const [mode, setMode] = useState<Mode>('view');
  const [map, setMap] = useState<MapState | null>(null);
  const [mapError, setMapError] = useState('');
  const [currentScene, setCurrentScene] = useState('');
  const [travelling, setTravelling] = useState('');
  const [travelNote, setTravelNote] = useState('');
  const [zoom, setZoom] = useState(1);
  const [focusScene, setFocusScene] = useState('');

  const loadMap = useCallback(async () => {
    try {
      const next = await bridge.request('map.state', {});
      setMap(next);
      setCurrentScene(next.currentSceneId);
      setMapError('');
      setFocusScene(next.currentSceneId);
    } catch (cause) {
      setMapError(cause instanceof Error ? cause.message : '地图没有读出来。');
    }
  }, [bridge]);

  useEffect(() => {
    void loadMap();
  }, [loadMap]);

  useEffect(
    () =>
      bridge.onEvent('map.changed', ({ currentSceneId }) => {
        if (currentSceneId) {
          setCurrentScene(currentSceneId);
          setFocusScene(currentSceneId);
        }
        void loadMap();
      }),
    [bridge, loadMap],
  );

  /** 去某一页场景：找路与走路都在宿主里，这里只负责「正在走」的反馈。 */
  const travel = async (scene: MapSceneRow) => {
    if (travelling) return;
    if (scene.id === currentScene) {
      setTravelNote('已经在这里了。');
      return;
    }
    setTravelling(scene.id);
    setTravelNote('');
    try {
      const result = await bridge.request('map.travel', { id: scene.id });
      setTravelNote(result.message || `走过去大约 ${Math.max(1, Math.round(result.seconds))} 秒。`);
    } catch (cause) {
      setTravelNote(cause instanceof Error ? cause.message : '这一趟没有走成。');
    } finally {
      setTravelling('');
    }
  };

  const [regionEdit, setRegionEdit] = useState(false);
  const [weather, setWeather] = useState('跟随用户天气');
  const [tileSource, setTileSource] = useState('手工绘制');
  const [onlineTiles, setOnlineTiles] = useState(true);
  const [curve, setCurve] = useState(false);

  const scenes = useMemo(() => (map ? map.locations.flatMap((loc) => loc.scenes) : []), [map]);
  const current = scenes.find((scene) => scene.id === currentScene) ?? null;
  const hits = useMemo(() => {
    const q = searchText.trim();
    if (!q) return [] as MapSceneRow[];
    return scenes.filter((scene) => scene.name.includes(q) || scene.note.includes(q));
  }, [scenes, searchText]);

  const modeChip = (value: Mode) => (
    <Well key={value} active={mode === value} onClick={() => setMode(value)} style={CHIP}>
      {mode === value ? `● ${MODE_LABEL[value]}` : MODE_LABEL[value]}
    </Well>
  );

  return (
    <div style={{ position: 'relative', height: '100%', minHeight: '100%', overflow: 'hidden' }}>
      {/* 画布：底子还是那张纸面网格，上面按宿主给的真实坐标铺场景与连线。 */}
      <div
        aria-label="地图画布"
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage:
            'linear-gradient(var(--w-hairline) 1px, transparent 1px), linear-gradient(90deg, var(--w-hairline) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      <MapField
        map={map}
        error={mapError}
        currentScene={currentScene}
        travelling={travelling}
        zoom={zoom}
        focusScene={focusScene}
        onTravel={(scene) => void travel(scene)}
        onCreate={() => navigate('/mapcreate')}
      />

      {/* 左上：搜索 + 状态条 */}
      <div
        style={{
          position: 'absolute',
          left: 16,
          top: 14,
          width: 'min(360px, calc(100vw - 32px))',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--w-space-2)',
          zIndex: 4,
        }}
      >
        <div
          onClick={() => setSearchOpen(true)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            height: 44,
            cursor: 'text',
            padding: '0 12px',
            borderRadius: 99,
            border: '1px solid var(--w-edge)',
            background: 'var(--w-surface-tint)',
          }}
        >
          <span aria-hidden="true" style={{ fontSize: 'var(--w-size-small)' }}>
            🔍
          </span>
          <input
            type="text"
            value={searchText}
            placeholder="搜索地点、区域…"
            aria-label="搜索地点、区域…"
            onFocus={() => setSearchOpen(true)}
            onChange={(event) => setSearchText(event.target.value)}
            style={{
              flex: 1,
              minWidth: 0,
              border: 0,
              outline: 'none',
              background: 'transparent',
              color: 'var(--w-ink-body)',
              font: 'inherit',
              fontSize: 'var(--w-size-body)',
            }}
          />
          <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 12px',
            borderRadius: 99,
            border: '1px solid var(--w-edge)',
            background: 'var(--w-surface-tint)',
            width: 'fit-content',
          }}
        >
          <Cap>
            {travelling
              ? '正在走过去…'
              : current
                ? `此刻在：${current.name}${current.note ? ' · ' + current.note : ''}`
                : mapError || '还没有地图'}
          </Cap>
        </div>
        {travelNote ? <Cap style={{ marginLeft: 4 }}>{travelNote}</Cap> : null}

        {searchOpen ? (
            <button
              type="button"
              aria-label="收起搜索"
              onClick={() => setSearchOpen(false)}
              style={{
                border: 0,
                background: 'none',
                cursor: 'pointer',
                font: 'inherit',
                fontSize: 'var(--w-size-small)',
                color: 'var(--w-ink-muted)',
              }}
            >
              ✕
            </button>
          ) : null}
        </div>

        {searchOpen ? (
          <div
            style={{
              padding: 6,
              borderRadius: 'var(--w-radius-button)',
              border: '1px solid var(--w-edge)',
              background: 'var(--w-surface-tint)',
            }}
          >
            {searchText.trim().length === 0 ? (
              <Cap style={{ padding: '6px 8px' }}>搜索地点、区域，或说句话让她带你去</Cap>
            ) : hits.length === 0 ? (
              <Cap style={{ padding: '6px 8px' }}>没有这一页。换个词，或者先在地图上添一页。</Cap>
            ) : (
              hits.map((scene) => (
                <button
                  key={scene.id}
                  type="button"
                  className="k-textbtn"
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '7px 8px' }}
                  onClick={() => {
                    setSearchOpen(false);
                    void travel(scene);
                  }}
                >
                  {scene.name}
                  {scene.note ? <span style={{ color: 'var(--w-ink-muted)' }}> · {scene.note}</span> : null}
                </button>
              ))
            )}
          </div>
        ) : null}
      </div>

      {/* 右上：图层按钮 */}
      <div style={{ position: 'absolute', right: 16, top: 14, zIndex: 7 }}>
        <Fab label="☰" size={46} fontSize="var(--w-size-subhead)" title="图层" onClick={() => setPanelOpen(!panelOpen)} />
      </div>

      {/* 图层面板 + 遮罩 */}
      {panelOpen ? (
        <button
          type="button"
          aria-label="关闭图层面板"
          onClick={() => setPanelOpen(false)}
          style={{
            position: 'absolute',
            inset: 0,
            border: 0,
            padding: 0,
            background: 'var(--w-ink-display)',
            opacity: 0.35,
            cursor: 'pointer',
            zIndex: 5,
          }}
        />
      ) : null}

      {panelOpen ? (
        <div
          style={{
            position: 'absolute',
            right: 10,
            top: 10,
            bottom: 10,
            width: 'min(336px, calc(100vw - 20px))',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '14px 16px 16px',
            borderRadius: 'var(--w-radius-button)',
            border: '1px solid var(--w-edge)',
            background: 'var(--w-surface-tint)',
            overflowY: 'auto',
            zIndex: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Section>图层</Section>
            <button
              type="button"
              aria-label="关闭"
              onClick={() => setPanelOpen(false)}
              className="k-textbtn"
              style={{ fontSize: 'var(--w-size-body)' }}
            >
              ✕
            </button>
          </div>

          <Section muted>图层</Section>
          <ToolRow>
            <Well
              active={regionEdit}
              onClick={() => setRegionEdit(!regionEdit)}
              style={CHIP}
            >
              {regionEdit ? '● 区域划分' : '区域划分'}
            </Well>
            <button
              type="button"
              className="k-textbtn"
              style={{
                margin: '0 8px 8px 0',
                padding: '7px 10px',
                borderRadius: 'var(--w-radius-well)',
                background: 'var(--w-surface-tint)',
                color: 'var(--w-ink-body)',
                fontSize: 'var(--w-size-small)',
              }}
              onClick={() =>
                setWeather((current) =>
                  current === '跟随用户天气'
                    ? '地图当地天气'
                    : current === '地图当地天气'
                      ? '自定义地点天气'
                      : '跟随用户天气',
                )
              }
            >
              {weather}
            </button>
            <button
              type="button"
              className="k-textbtn"
              style={{
                margin: '0 8px 8px 0',
                padding: '7px 10px',
                borderRadius: 'var(--w-radius-well)',
                background: 'var(--w-surface-tint)',
                color: 'var(--w-ink-body)',
                fontSize: 'var(--w-size-small)',
              }}
              onClick={() => navigate('/minimal3d')}
            >
              3D 灰度
            </button>
          </ToolRow>

          <Section muted>地图来源</Section>
          <div style={{ display: 'flex', flexWrap: 'wrap' }}>
            {TILE_SOURCES.map((name) => (
              <Well
                key={name}
                active={tileSource === name}
                onClick={() => setTileSource(name)}
                style={{ margin: '0 8px 8px 0' }}
              >
                {name}
              </Well>
            ))}
          </div>
          <Cap>{TILE_NOTES[tileSource]}</Cap>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '2px 0',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
              <span style={{ fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>允许联网取瓦片</span>
              <Cap>锚点：上海（默认落点） —— 这张图没有经纬度，底图只当背景铺，不对应真实位置。</Cap>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={onlineTiles}
              aria-label="允许联网取瓦片"
              onClick={() => setOnlineTiles(!onlineTiles)}
              style={{
                flex: '0 0 auto',
                width: 46,
                height: 27,
                borderRadius: 99,
                border: '1px solid var(--w-signal-edge)',
                background: onlineTiles ? 'var(--w-signal)' : 'var(--w-surface-tint)',
                cursor: 'pointer',
                position: 'relative',
                padding: 0,
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  top: 3,
                  left: onlineTiles ? 22 : 3,
                  width: 19,
                  height: 19,
                  borderRadius: 99,
                  background: 'var(--w-bg)',
                }}
              />
            </button>
          </div>
          <Cap>{tileSource === '手工绘制' ? '底图关着：编辑器的纸面画布。' : `${tileSource} · 联网${onlineTiles ? '已开' : '已关'}`}</Cap>

          <Section muted>编辑</Section>
          <div style={{ display: 'flex', flexWrap: 'wrap' }}>
            {modeChip('view')}
            {modeChip('edit')}
            {modeChip('link')}
            {modeChip('doodle')}
            {mode === 'link' ? (
              <Well onClick={() => setCurve(!curve)} style={CHIP}>
                {curve ? '曲线' : '直线'}
              </Well>
            ) : null}
            {[
              '↻ 重置布局',
              '＋ 新地点',
              '＋ 新场景',
              '背景（素材库）',
              'AI 画背景',
            ].map((label) => (
              <Well key={label} style={{ margin: '0 8px 8px 0' }}>
                {label}
              </Well>
            ))}
          </div>
          <Cap>编辑：拖卡片=移动 · 空白拖动=平移 · 按住空白 0.6 秒再拖=框选 · 右键=菜单</Cap>

          <Section muted>导入导出</Section>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span
              style={{
                fontSize: 'var(--w-size-caption)',
                color: 'var(--w-ink-body)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              这张图来自：手工绘制
            </span>
            <button
              type="button"
              className="k-textbtn"
              style={{
                flex: '0 0 auto',
                height: 30,
                padding: '0 10px',
                borderRadius: 'var(--w-radius-button)',
                border: '1px solid var(--w-hairline)',
                fontSize: 'var(--w-size-caption)',
                color: 'var(--w-ink-body)',
              }}
              onClick={() => navigate('/mapcreate')}
            >
              换来源…
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap' }}>
            <Well style={CHIP}>导入地图</Well>
            <Well onClick={() => navigate('/mapcapture')} style={CHIP}>
              取景（拍照钉在地图上）
            </Well>
            <Well onClick={() => navigate('/mapcreate')} style={CHIP}>
              创建地图…（高德 / 开放街道图）
            </Well>
            <Well style={CHIP}>导出</Well>
            <Well onClick={() => navigate('/flows')} style={CHIP}>
              流程图
            </Well>
          </div>

          <Section muted>其他</Section>
          <ToolRow>
            <Well data-back="1"
        onClick={back} style={CHIP}>
              返回
            </Well>
            <Well style={CHIP}>ℹ 帮助</Well>
          </ToolRow>
        </div>
      ) : null}

      {/* 右下：缩放 / 定位 / 指南针 */}
      <div
        style={{
          position: 'absolute',
          right: 16,
          bottom: 118,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          zIndex: 4,
        }}
      >
        <Fab label="＋" fontSize="var(--w-size-title)" title="放大" onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))} />
        <Fab label="－" fontSize="var(--w-size-title)" title="缩小" onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))))} />
        <Fab label="⌖" title="回到她此刻所在的位置" onClick={() => setFocusScene(currentScene)} />
        <Fab label="N" fontSize="var(--w-size-small)" title="回正：全图取景" onClick={() => { setZoom(1); setFocusScene(''); }} />
      </div>

      {/* 左下：比例尺 */}
      <div
        style={{
          position: 'absolute',
          left: 18,
          bottom: 26,
          display: 'flex',
          alignItems: 'flex-end',
          gap: 6,
          zIndex: 4,
        }}
      >
        <span style={{ width: 60, height: 3, borderRadius: 1, background: 'var(--w-ink-body)' }} />
        <Cap>100 米</Cap>
      </div>
    </div>
  );
}

/* ── 真实地图：按宿主给的坐标铺场景与连线 ─────────────────────
   画布单位不是像素：先把所有场景的包围盒量出来，再等比缩进一屏（留 48 的边）。
   缩放与「回到她此刻所在的位置」只动这一层的 transform，不动外层布局。 */

type MapState = {
  name: string;
  currentSceneId: string;
  startSceneId: string;
  metersPerUnit: number;
  locations: MapLocationRow[];
  edges: MapEdgeRow[];
  transits: { id: string; x: number; y: number }[];
};

const CARD = { w: 168, h: 82 };
const PAD = 48;

function MapField({
  map,
  error,
  currentScene,
  travelling,
  zoom,
  focusScene,
  onTravel,
  onCreate,
}: {
  map: MapState | null;
  error: string;
  currentScene: string;
  travelling: string;
  zoom: number;
  focusScene: string;
  onTravel: (scene: MapSceneRow) => void;
  onCreate: () => void;
}) {
  const scenes = map ? map.locations.flatMap((loc) => loc.scenes) : [];
  const points = [
    ...scenes.map((scene) => ({ id: scene.id, x: scene.x, y: scene.y })),
    ...(map?.transits ?? []).map((t) => ({ id: t.id, x: t.x, y: t.y })),
  ].filter((p) => p.x >= 0 && p.y >= 0);

  if (!map || points.length === 0) {
    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 'var(--w-space-2)',
          zIndex: 3,
          pointerEvents: 'none',
        }}
      >
        <span style={{ fontSize: 'var(--w-size-subhead)', color: 'var(--w-ink-body)' }}>
          {error || '还没有地图'}
        </span>
        <span className="cap" style={{ maxWidth: 420, textAlign: 'center' }}>
          {error
            ? '确认后台还在运行，回到这一页会再读一次。'
            : '这一局还没有画过地图：先创建一张，或者在世界书里绑定一个带地图的世界。'}
        </span>
        <span style={{ pointerEvents: 'auto' }}>
          <button type="button" className="k-textbtn" onClick={onCreate} style={{ padding: '8px 12px' }}>
            创建地图…
          </button>
        </span>
      </div>
    );
  }

  const minX = Math.min(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const maxX = Math.max(...points.map((p) => p.x));
  const maxY = Math.max(...points.map((p) => p.y));
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);

  // 一屏能装下：按窗口宽度估一个可用区域，再等比缩。
  const view = typeof window === 'undefined' ? { w: 900, h: 600 } : { w: window.innerWidth, h: window.innerHeight };
  const field = { w: Math.max(320, view.w - PAD * 2), h: Math.max(240, view.h - 200) };
  const scale = Math.min(field.w / spanX, field.h / spanY, 2.2);

  const at = (id: string) => {
    const p = points.find((row) => row.id === id);
    if (!p) return null;
    return {
      x: (p.x - minX) * scale + PAD,
      y: (p.y - minY) * scale + PAD,
    };
  };

  const focusPoint = focusScene ? at(focusScene) : null;

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', zIndex: 3 }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          transformOrigin: 'center center',
          transform: focusPoint
            ? `translate(${view.w / 2 - focusPoint.x}px, ${view.h / 2 - focusPoint.y}px) scale(${zoom})`
            : `scale(${zoom})`,
          transition: 'transform 220ms var(--w-ease-out)',
        }}
      >
        <svg
          width="4000"
          height="4000"
          style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}
          aria-hidden="true"
        >
          {map.edges.map((edge) => {
            const a = at(edge.a);
            const b = at(edge.b);
            if (!a || !b) return null;
            return (
              <line
                key={edge.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="var(--w-hairline)"
                strokeWidth={1.5}
                strokeDasharray={edge.kind === 'curve' ? '6 5' : undefined}
              />
            );
          })}
        </svg>

        {scenes.map((scene) => {
          const pos = at(scene.id);
          if (!pos) return null;
          const isHere = scene.id === currentScene;
          const isGoing = scene.id === travelling;
          return (
            <button
              key={scene.id}
              type="button"
              onClick={() => onTravel(scene)}
              title={scene.note ? `${scene.name} · ${scene.note}` : scene.name}
              style={{
                position: 'absolute',
                left: pos.x - CARD.w / 2,
                top: pos.y - CARD.h / 2,
                width: CARD.w,
                minHeight: CARD.h,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                justifyContent: 'center',
                gap: 4,
                padding: '10px 12px',
                textAlign: 'left',
                border: `1px solid ${isHere ? 'var(--w-signal)' : 'var(--w-hairline)'}`,
                background: 'var(--w-surface-tint)',
                color: 'var(--w-ink-body)',
                font: 'inherit',
                cursor: isGoing ? 'progress' : 'pointer',
                opacity: travelling && !isGoing ? 0.6 : 1,
                transition: 'opacity 120ms var(--w-ease-out)',
              }}
            >
              <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-display)' }}>{scene.name}</span>
              <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>
                {isHere ? '你在这里' : isGoing ? '正在走过去…' : scene.note || '去看看'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
