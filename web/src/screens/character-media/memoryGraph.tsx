import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { PageShell } from '../../components/PageShell';
import { PageHeader } from '../../components/kit';
import type { GraphEdgeRow, GraphNodeRow, GraphParams, QuantMatchRow } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Cap, GhostSm, PrimarySm, TextSm } from './parts';

type Kind = 'person' | 'memory' | 'tag' | 'place' | 'thing' | 'emotion' | 'word' | 'text' | 'image';

type DrawNode = GraphNodeRow & { kind: Kind };

type DrawEdge = GraphEdgeRow & { kind: string };

/** 后端给的是枚举名（Person / Memory / …），画面按小写分色。 */
function toKind(raw: string): Kind {
  switch (raw.toLowerCase()) {
    case 'person':
      return 'person';
    case 'memory':
      return 'memory';
    case 'tag':
      return 'tag';
    case 'place':
      return 'place';
    case 'thing':
      return 'thing';
    case 'emotion':
      return 'emotion';
    case 'text':
      return 'text';
    case 'image':
      return 'image';
    default:
      return 'word';
  }
}

const KIND_TEXT: Record<Kind, string> = {
  person: '人',
  memory: '记得的事',
  tag: '标签',
  place: '地点',
  thing: '东西',
  emotion: '情绪',
  word: '词',
  text: '一句话',
  image: '照片',
};

const DETAIL_TEXT: Record<Kind, string> = {
  person: 'TA 记得的一个人。',
  memory: '',
  tag: '一个标签：句子上的 # 号落到网里就是一个点。',
  place: 'TA 记得的一个地点。',
  thing: 'TA 记得的一个东西。',
  emotion: '一种情绪：连着它的那枝是感受，不是事实。',
  word: '一个词：聊天里反复出现的说法，自己长成的点。',
  text: '一句原文。',
  image: '一张照片：照片式记忆只留一张。',
};

const CANVAS_W = 900;
const CANVAS_H = 600;
const DEFAULT_PARAMS: GraphParams = { k: 8, fan: 1, hop: 0.55, halfLife: 60, permanent: 0.3, floor: 0.02 };

const truncate = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}…`);

/**
 * 关系网（MemoryGraphPage.xaml，412 行）：顶栏动作 · 分片过滤 · 画布 · 选中/参数/量化/思考/JSON · 图例。
 * 网来自宿主的 RelationNetworkService（节点、边、分片与坐标都由它摊好），画布是手画的 SVG：
 * 拖动挪画面、滚轮缩放、点节点选中、点枝选中一条联系 —— 选中之后才谈得上调弱、断开、忘掉。
 */
export function MemoryGraph({ bridge, navigate, back }: ScreenProps) {
  const [charId, setCharId] = useState('');
  const [nodes, setNodes] = useState<DrawNode[]>([]);
  const [edges, setEdges] = useState<DrawEdge[]>([]);
  const [nets, setNets] = useState<{ name: string; count: number }[]>([]);
  const [stats, setStats] = useState({ turns: 0, terms: 0, pairs: 0, backend: '', links: 0 });
  const [params, setParams] = useState<GraphParams>(DEFAULT_PARAMS);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(0);

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<{ from: string; to: string } | null>(null);
  const [net, setNet] = useState<string | null>(null);
  const [panel, setPanel] = useState<'params' | 'quant' | 'json' | null>(null);
  const [json, setJson] = useState('');
  const [quant, setQuant] = useState<QuantMatchRow[]>([]);
  const [quantNote, setQuantNote] = useState('');
  const drag = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    setStatus('');
    void bridge
      .request('characters.list', {})
      .then(async (roster) => {
        const first = roster.characters[0];
        if (!first) throw new Error('角色库里还没有人：先在名册里建一个角色。');
        const graph = await bridge.request('memory.graph', { charId: first.id });
        if (!alive) return;
        setCharId(first.id);
        setNodes(graph.nodes.map((row) => ({ ...row, kind: toKind(row.kind) })));
        setEdges(graph.edges);
        setNets(graph.nets.map((row) => ({ name: row.name, count: row.count })));
        setStats(graph.stats);
        setParams(graph.params);
        setJson('');
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setStatus(cause instanceof Error ? cause.message : '关系网读不出来。');
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge, ticket]);

  const reload = useCallback(() => setTicket((n) => n + 1), []);

  const byId = useMemo(() => {
    const map = new Map<string, DrawNode>();
    for (const node of nodes) map.set(node.id, node);
    return map;
  }, [nodes]);

  const degree = useCallback(
    (id: string) => edges.filter((edge) => edge.from === id || edge.to === id).length,
    [edges],
  );
  const labelOf = (id: string) => byId.get(id)?.label ?? '';

  const selectedNode = selected ? byId.get(selected) : undefined;

  const neighbors = useMemo(() => {
    if (!selected) return [];
    return edges
      .filter((edge) => edge.from === selected || edge.to === selected)
      .sort((left, right) => right.weight - left.weight)
      .slice(0, 14)
      .map((edge) => {
        const other = edge.from === selected ? edge.to : edge.from;
        return { id: other, label: labelOf(other), meta: `${edge.kindText} · ${edge.weight.toFixed(1)}` };
      });
  }, [edges, selected, byId]);

  const recall = useMemo(() => {
    if (!selected) return '';
    const fan = Math.pow(Math.max(1, degree(selected)), params.fan);
    const forward = (from: string, hops: number): [string, number][] =>
      edges
        .filter((edge) => (hops === 1 ? edge.from === from : edge.to === from))
        .map((edge) => [hops === 1 ? edge.to : edge.from, edge.weight] as [string, number]);
    const seen = new Map<string, number>();
    const add = (id: string, score: number) => {
      if (id === selected) return;
      seen.set(id, Math.max(seen.get(id) ?? 0, score));
    };
    for (const [id, weight] of forward(selected, 1)) add(id, weight / (weight + params.k) / fan);
    for (const [id, weight] of forward(selected, 1)) {
      const hopFan = Math.pow(Math.max(1, degree(id)), params.fan);
      const base = weight / (weight + params.k) / hopFan;
      for (const [next, nextWeight] of forward(id, 1)) {
        add(next, (base * (nextWeight / (nextWeight + params.k))) / hopFan * params.hop);
      }
    }
    const hits = [...seen.entries()]
      .filter(([, score]) => score >= params.floor)
      .sort((left, right) => right[1] - left[1])
      .slice(0, 10);
    return hits.length === 0
      ? '这样调，什么都想不起来了（阈值太高或联系都断了）。'
      : hits.map(([id, score]) => `${labelOf(id)} ${score.toFixed(2)}`).join('　');
  }, [selected, params, edges, byId]);

  const summary = useMemo(() => {
    const halfLife = params.halfLife <= 0 ? '不遗忘' : `${params.halfLife.toFixed(1)} 天`;
    return `饱和 K=${params.k.toFixed(1)}｜扇形^${params.fan.toFixed(2)}｜二跳×${params.hop.toFixed(
      2,
    )}｜半衰期 ${halfLife}｜永久 ${Math.round(params.permanent * 100)}%｜阈值 ${params.floor.toFixed(3)}`;
  }, [params]);

  // JSON 面板要的是磁盘上那一份：打开面板时问宿主取全文。
  useEffect(() => {
    if (panel !== 'json' || !charId || json) return;
    let alive = true;
    void bridge
      .request('memory.graph.json', { charId })
      .then((result) => {
        if (alive) setJson(result.json);
      })
      .catch((cause: unknown) => {
        if (alive) setJson(cause instanceof Error ? cause.message : '这张网的 JSON 读不出来。');
      });
    return () => {
      alive = false;
    };
  }, [panel, charId, json, bridge]);

  // 量化面板问的是「选中的这个说法，数值上谁挨得近」。
  useEffect(() => {
    if (panel !== 'quant' || !charId || !selectedNode) return;
    let alive = true;
    setQuantNote('');
    void bridge
      .request('memory.graph.quant', { charId, text: selectedNode.label })
      .then((result) => {
        if (!alive) return;
        setQuant(result.matches);
        if (result.matches.length === 0) setQuantNote('数值上没找到像的：这个说法还没攒够语境。多聊几轮再来看。');
      })
      .catch((cause: unknown) => {
        if (alive) setQuantNote(cause instanceof Error ? cause.message : '量化模型没有应答。');
      });
    return () => {
      alive = false;
    };
  }, [panel, charId, selectedNode, bridge]);

  const run = async (work: () => Promise<string>) => {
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
  };

  /** 钉住它：画面挪到它，并只看它那一片。 */
  const pin = (node: DrawNode) => {
    setSelected(node.id);
    setSelectedEdge(null);
    if (node.net) setNet(node.net);
    setPan({ x: 0, y: 0 });
    setZoom(1);
  };

  /** 跳到说法：按名字找点，找不到就如实说网里还没有。 */
  const jump = () => {
    const name = window.prompt('跳到哪个说法？（写网里的一个词、人、地点或标签）', '');
    if (name === null || name.trim().length === 0) return;
    const wanted = name.trim();
    const hit = nodes.find((node) => node.label === wanted) ?? nodes.find((node) => node.label.includes(wanted));
    if (!hit) {
      setStatus(`网里还没有「${wanted}」这个说法。`);
      return;
    }
    pin(hit);
    setStatus(`钉住了「${hit.label}」，只看「${hit.net || '整张'}」这一片。`);
  };

  /** 和它连：先挑一个名字，再按联系类型连上（人工定的边，统计不再覆盖）。 */
  const connectFrom = (node: DrawNode) => {
    const name = window.prompt(`「${node.label}」和谁连着？写一个网里的说法`, '');
    if (name === null || name.trim().length === 0) return;
    const target =
      nodes.find((row) => row.label === name.trim()) ?? nodes.find((row) => row.label.includes(name.trim()));
    if (!target) {
      setStatus(`网里还没有「${name.trim()}」这个说法。`);
      return;
    }
    void run(async () => {
      const result = await bridge.request('memory.graph.link', { charId, fromId: node.id, toId: target.id });
      reload();
      return `记下了：${node.label} ${result.kindText} ${target.label}`;
    });
  };

  const forgetNode = (node: DrawNode) => {
    if (!window.confirm(`忘掉「${node.label}」？它会连着身上的联系一起从网里收回去。`)) return;
    void run(async () => {
      await bridge.request('memory.graph.forget', { charId, nodeId: node.id });
      setSelected(null);
      reload();
      return `忘掉了「${node.label}」。`;
    });
  };

  const weakenEdge = (edge: { from: string; to: string }) => {
    const current = edges.find(
      (row) => (row.from === edge.from && row.to === edge.to) || (row.from === edge.to && row.to === edge.from),
    );
    if (!current) return;
    const next = Math.max(0.1, Math.round(current.weight * 0.5 * 10) / 10);
    void run(async () => {
      await bridge.request('memory.graph.weight', { charId, fromId: edge.from, toId: edge.to, weight: next });
      reload();
      return `这条联系调弱了：${current.weight.toFixed(1)} → ${next.toFixed(1)}`;
    });
  };

  const breakEdge = (edge: { from: string; to: string }) => {
    const from = labelOf(edge.from);
    const to = labelOf(edge.to);
    if (!window.confirm(`断开「${from} — ${to}」？断开之后这条枝就从网里收回去了，统计也不会自己长回来。`)) return;
    void run(async () => {
      const result = await bridge.request('memory.graph.unlink', { charId, fromId: edge.from, toId: edge.to });
      setSelectedEdge(null);
      reload();
      return result.ok ? `断开了：${from} — ${to}` : '这条已经不在了。';
    });
  };

  const saveParams = () => {
    void run(async () => {
      const result = await bridge.request('memory.graph.params', { charId, ...params });
      setParams(result.params);
      return '参数存好了：以后 TA 联想、检索记忆都按这套来。';
    });
  };

  const weaveNumbers = () => {
    void run(async () => {
      const result = await bridge.request('memory.graph.weave', { charId });
      reload();
      return result.written > 0 ? `按底账补了 ${result.written} 条线。` : '没有需要补的线：该连的都连着。';
    });
  };

  const quantLink = (match: QuantMatchRow) => {
    if (!selectedNode) return;
    const target = nodes.find((node) => node.label === match.term);
    if (!target) {
      setQuantNote(`「${match.term}」还没在网里长成点，先和 TA 聊到它。`);
      return;
    }
    void run(async () => {
      await bridge.request('memory.graph.link', { charId, fromId: selectedNode.id, toId: target.id });
      reload();
      return `按数值牵上了：${selectedNode.label} — ${target.label}（像 ${Math.round(match.cosine * 100)}%）`;
    });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    drag.current = { x: event.clientX, y: event.clientY };
    moved.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    const rect = hostRef.current?.getBoundingClientRect();
    const factor = rect && rect.width > 0 ? CANVAS_W / rect.width / zoom : 1;
    const dx = (event.clientX - drag.current.x) * factor;
    const dy = (event.clientY - drag.current.y) * (rect && rect.height > 0 ? CANVAS_H / rect.height / zoom : factor);
    if (Math.abs(dx) + Math.abs(dy) > 1) moved.current = true;
    drag.current = { x: event.clientX, y: event.clientY };
    setPan((now) => ({ x: now.x + dx, y: now.y + dy }));
  };

  const onPointerUp = () => {
    drag.current = null;
  };

  const togglePanel = (which: 'params' | 'quant' | 'json') =>
    setPanel((now) => (now === which ? null : which));

  const selectedMeta = selectedNode
    ? `${degree(selectedNode.id)} 条联系 · ${selectedNode.source === 'human' ? '人工改过' : '自动积累'} · 「${
        selectedNode.net || '未分片'
      }」这一片` + (selectedNode.depth > 0 ? ` · 离片心 ${selectedNode.depth} 跳` : ' · 这片的地标')
    : '';

  return (
    <PageShell>
      <PageHeader
        eyebrow="// NETWORK"
        title="关系网"
        subtitle="只在这份存档里"
        backText="←"
        onBack={back}
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6, maxWidth: 520 }}>
            <GhostSm onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); }}>重播生长</GhostSm>
            <GhostSm onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); }}>铺满屏幕</GhostSm>
            <GhostSm onClick={jump}>跳到一个说法</GhostSm>
            <GhostSm onClick={() => navigate('/memorySearch')}>搜事件</GhostSm>
            <GhostSm onClick={() => togglePanel('params')}>参数模型</GhostSm>
            <GhostSm onClick={() => togglePanel('quant')}>量化模型</GhostSm>
            <GhostSm onClick={() => togglePanel('json')}>JSON</GhostSm>
            <TextSm onClick={reload}>重新摊网</TextSm>
          </div>
        }
      />

      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--w-space-2)',
            padding: 'var(--w-space-2) var(--w-pad-card)',
            background: 'var(--w-surface-tint)',
            overflow: 'hidden',
          }}
        >
          <div style={{ display: 'flex', gap: 'var(--w-space-1)', overflowX: 'auto', flex: 1, paddingBottom: 2 }}>
            <GhostSm
              onClick={() => setNet(null)}
              style={{ background: net === null ? 'var(--w-surface-tint)' : undefined, fontWeight: net === null ? 700 : 400 }}
            >
              整张都看
            </GhostSm>
            {nets.map((item) => {
              const active = net === item.name;
              return (
                <GhostSm
                  key={item.name}
                  onClick={() => setNet(active ? null : item.name)}
                  style={{
                    background: active ? 'var(--w-signal)' : undefined,
                    color: active ? 'var(--w-ink-on-signal)' : undefined,
                    fontWeight: active ? 700 : undefined,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {truncate(item.name, 10)} {item.count}
                </GhostSm>
              );
            })}
          </div>
          <Cap style={{ whiteSpace: 'nowrap' }}>
            {nodes.length} 个概念 · {edges.length} 条联系 · {nets.length} 片
          </Cap>
        </div>
        <div style={{ height: 1, background: 'var(--w-hairline)' }} />
      </div>

      <div
        ref={hostRef}
        style={{ position: 'relative', flex: 1, minHeight: 560, overflow: 'hidden', background: 'var(--w-bg)' }}
      >
        <svg
          viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
          preserveAspectRatio="xMidYMid meet"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'grab', touchAction: 'none' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(event) => setZoom((value) => Math.min(2.5, Math.max(0.4, value - event.deltaY * 0.001)))}
          role="img"
          aria-label="关系网"
        >
          <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
            {edges.map((edge) => {
              const from = byId.get(edge.from);
              const to = byId.get(edge.to);
              if (!from || !to) return null;
              const dim = net !== null && from.net !== net && to.net !== net;
              const active =
                selectedEdge !== null &&
                ((selectedEdge.from === edge.from && selectedEdge.to === edge.to) ||
                  (selectedEdge.from === edge.to && selectedEdge.to === edge.from));
              return (
                <g key={`${edge.from}-${edge.to}-${edge.kind}`}>
                  <line
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    style={{
                      stroke: active ? 'var(--w-signal)' : 'var(--w-ink-body)',
                      strokeWidth: 1 + Math.min(3, edge.weight * 0.5),
                      strokeOpacity: dim ? 0.06 : 0.18 + Math.min(0.5, edge.weight * 0.12),
                    }}
                  />
                  {/* 家里那一根太细了不好点：铺一条透明的宽热点接点击。 */}
                  <line
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    style={{ stroke: 'transparent', strokeWidth: 12, cursor: 'pointer' }}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (moved.current) return;
                      setSelectedEdge({ from: edge.from, to: edge.to });
                      setSelected(null);
                    }}
                  />
                </g>
              );
            })}
            {nodes.map((node) => {
              const dim = net !== null && node.net !== net;
              const active = selected === node.id;
              const radius = node.kind === 'person' ? 13 : node.kind === 'memory' ? 9 : 7;
              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x} ${node.y})`}
                  opacity={dim ? 0.28 : 1}
                  style={{ cursor: 'pointer' }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!moved.current) {
                      setSelected(node.id);
                      setSelectedEdge(null);
                    }
                  }}
                >
                  <title>{node.label}</title>
                  {active ? (
                    <circle r={radius + 5} style={{ fill: 'none', stroke: 'var(--w-signal)', strokeWidth: 2 }} />
                  ) : null}
                  <circle
                    r={radius}
                    style={{
                      fill: node.kind === 'person' ? 'var(--w-signal)' : 'var(--w-surface-tint)',
                      stroke: node.kind === 'person' ? 'var(--w-signal)' : 'var(--w-ink-muted)',
                      strokeWidth: 1.2,
                    }}
                  />
                  {node.source === 'auto' ? (
                    <circle cx={radius - 1} cy={-radius + 1} r={2.5} style={{ fill: 'var(--w-ink-muted)' }} />
                  ) : null}
                  <text
                    y={radius + 13}
                    textAnchor="middle"
                    style={{ fontSize: 'var(--w-size-caption)', fill: 'var(--w-ramp-2)', fontFamily: 'var(--w-font-ui)' }}
                  >
                    {truncate(node.label, 12)}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {loaded && nodes.length === 0 ? (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <Cap>这张网还是空的：先和 TA 聊几句，枝会自己长出来。</Cap>
          </div>
        ) : null}

        <div
          style={{
            position: 'absolute',
            left: 10,
            bottom: 10,
            width: 246,
            padding: '10px 12px',
            borderRadius: 'var(--w-radius-card)',
            border: '1px solid var(--w-hairline)',
            background: 'var(--w-surface-tint)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--w-space-1)',
          }}
        >
          {net ? <Cap>只看这一片：{net}</Cap> : null}
          <div style={{ display: 'flex', gap: 'var(--w-space-1)', margin: '2px 0' }}>
            <GhostSm width={34} style={{ padding: 0 }} onClick={() => setZoom((v) => Math.max(0.4, v - 0.15))}>
              －
            </GhostSm>
            <GhostSm width={34} style={{ padding: 0 }} onClick={() => setZoom((v) => Math.min(2.5, v + 0.15))}>
              ＋
            </GhostSm>
            <GhostSm onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); }}>铺满</GhostSm>
          </div>
          <Cap>拖动=挪画面 · 滚轮=缩放 · 点一下=选中点 · 点枝=选联系</Cap>
          {stats.turns > 0 ? <Cap>{`底账：${stats.turns} 轮 · ${stats.terms} 个说法 · ${stats.pairs} 对同框`}</Cap> : null}
          {status ? <Cap style={{ color: 'var(--w-signal)' }}>{status}</Cap> : null}
        </div>

        <div
          style={{
            position: 'absolute',
            right: 12,
            top: 10,
            bottom: 10,
            width: 352,
            maxWidth: 'calc(100% - 24px)',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--w-space-2)',
          }}
        >
          {selectedEdge ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--w-radius-card)',
                border: '1px solid var(--w-hairline)',
                background: 'var(--w-surface-tint)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--w-space-1)',
              }}
            >
              <span style={{ fontSize: 'var(--w-size-small)', fontWeight: 700, color: 'var(--w-ink-display)' }}>
                {`${labelOf(selectedEdge.from)} — ${labelOf(selectedEdge.to)}`}
              </span>
              <Cap>这是一条联系本身。可以调弱它、也可以直接断开 —— 断开之后这条枝就从网里收回去了。</Cap>
              <div style={{ display: 'flex', gap: 'var(--w-space-1)', marginTop: 2 }}>
                <GhostSm onClick={() => weakenEdge(selectedEdge)}>调弱这条</GhostSm>
                <GhostSm onClick={() => breakEdge(selectedEdge)} style={{ color: 'var(--w-signal)' }}>
                  断开这条
                </GhostSm>
              </div>
            </div>
          ) : null}

          {selectedNode ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--w-radius-card)',
                border: '1px solid var(--w-hairline)',
                background: 'var(--w-surface-tint)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--w-space-1)',
              }}
            >
              <span style={{ fontSize: 'var(--w-size-small)', fontWeight: 700, color: 'var(--w-ink-display)' }}>
                {selectedNode.label}
              </span>
              <Cap>{KIND_TEXT[selectedNode.kind]}</Cap>
              <Cap>{selectedMeta}</Cap>
              <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)', lineHeight: 1.6 }}>
                {selectedNode.kind === 'memory' ? selectedNode.label : DETAIL_TEXT[selectedNode.kind]}
              </span>
              <div style={{ display: 'flex', gap: 'var(--w-space-1)', marginTop: 2, flexWrap: 'wrap' }}>
                <GhostSm onClick={() => pin(selectedNode)}>钉住它</GhostSm>
                <GhostSm onClick={() => connectFrom(selectedNode)}>和它连…</GhostSm>
                <GhostSm onClick={() => forgetNode(selectedNode)} style={{ color: 'var(--w-signal)' }}>
                  忘掉
                </GhostSm>
              </div>
              <div style={{ height: 1, background: 'var(--w-hairline)', margin: '4px 0' }} />
              <Cap>身上的联系（点一条过去看）</Cap>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {neighbors.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setSelected(row.id)}
                    style={{
                      display: 'flex',
                      gap: 'var(--w-space-1)',
                      padding: '5px 6px',
                      border: 0,
                      borderRadius: 'var(--w-radius-well)',
                      background: 'transparent',
                      font: 'inherit',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      style={{
                        fontSize: 'var(--w-size-small)',
                        lineHeight: 'var(--w-lh-small)',
                        color: 'var(--w-ramp-1)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {truncate(row.label, 16)}
                    </span>
                    <span
                      style={{
                        fontSize: 'var(--w-size-caption)',
                        lineHeight: 'var(--w-lh-caption)',
                        color: 'var(--w-ramp-4)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {row.meta}
                    </span>
                  </button>
                ))}
              </div>
              <Cap>点枝（不是点疙瘩）能选中一条联系，然后调弱或断开。</Cap>
            </div>
          ) : null}

          {panel === 'params' ? (
            <Panel title="参数模型：这张网怎么算">
              <Cap>同样的网，参数不同就是不同的脑子。改一个数字，下面立刻按新参数重算「现在能想起什么」。</Cap>
              <ParamSlider label="联想饱和 K：要多强的联系才算数" min={0.5} max={40} step={0.5} value={params.k} onChange={(k) => setParams((now) => ({ ...now, k }))} />
              <ParamSlider label="扇形抑制：连得越杂，单条越容易被挤掉（0=不抑制）" min={0} max={2} step={0.05} value={params.fan} onChange={(fan) => setParams((now) => ({ ...now, fan }))} />
              <ParamSlider label="二跳衰减：想到第二步时还剩多少" min={0.05} max={1} step={0.05} value={params.hop} onChange={(hop) => setParams((now) => ({ ...now, hop }))} />
              <ParamSlider label="联系半衰期（天，0=不忘）" min={0} max={365} step={1} value={params.halfLife} onChange={(halfLife) => setParams((now) => ({ ...now, halfLife }))} />
              <ParamSlider label="永久成分：久到极限还剩几分" min={0} max={0.9} step={0.05} value={params.permanent} onChange={(permanent) => setParams((now) => ({ ...now, permanent }))} />
              <ParamSlider label="想不起来的线（低于它就当没想到）" min={0.005} max={0.2} step={0.005} value={params.floor} onChange={(floor) => setParams((now) => ({ ...now, floor }))} />
              <Cap>{summary}</Cap>
              <div style={{ height: 1, background: 'var(--w-hairline)' }} />
              <Cap>现在顺着钉住的那个说法能想起：</Cap>
              <span style={{ fontSize: 'var(--w-size-body)', color: 'var(--w-ink-body)', lineHeight: 1.6 }}>
                {recall || '先在网里点一个点，这里就按当前参数算给它看。'}
              </span>
              <div style={{ display: 'flex', gap: 'var(--w-space-1)' }}>
                <PrimarySm onClick={saveParams}>{busy ? '正在存…' : '存成 TA 的联想方式'}</PrimarySm>
                <GhostSm onClick={() => setParams(DEFAULT_PARAMS)}>回到默认</GhostSm>
              </div>
              <Cap>存了之后，聊天时检索记忆也按这套参数走 —— 不只是画面变了。</Cap>
            </Panel>
          ) : null}

          {panel === 'quant' ? (
            <Panel title="量化模型：把说法换算成数值">
              <Cap>
                知识库管理员干的是这件事：词进去、一组数值出来，活得像同一类东西的说法数值就挨得近。它看得见从没同框出现过的近义 —— 共现统计和全文检索都到不了这一层。
              </Cap>
              {selectedNode ? <Cap>正在问：「{truncate(selectedNode.label, 20)}」</Cap> : null}
              <Cap>{`后端：${stats.backend || '本地统计'}`}</Cap>
              {quant.length === 0 ? (
                <Cap>
                  {quantNote ||
                    (selectedNode
                      ? '数值上没找到像的：这个说法还没攒够语境。多聊几轮再来看。'
                      : '先在网里点一个点（或一段记得的事），这里就列出数值上最接近它的一批说法。')}
                </Cap>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {quant.map((match) => (
                    <div key={match.term} style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
                      <span
                        style={{
                          flex: 1,
                          fontSize: 'var(--w-size-small)',
                          color: 'var(--w-ramp-1)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {match.term}
                      </span>
                      <Cap>{`像 ${Math.round(match.cosine * 100)}% · ${match.turns} 轮`}</Cap>
                      <GhostSm onClick={() => quantLink(match)}>牵上</GhostSm>
                    </div>
                  ))}
                </div>
              )}
              <PrimarySm onClick={weaveNumbers}>{busy ? '正在补线…' : '整张网按数值再织一遍'}</PrimarySm>
              <Cap>「牵上」= 把这一对落一条线；「再织一遍」= 把该有又没连上的对子按底账补一遍。</Cap>
            </Panel>
          ) : null}

          {panel === 'json' ? (
            <Panel title="这张网的 JSON（和磁盘上的文件同一份）">
              <Cap>节点、边、权重、来历都在里面，改它等于改 TA 的脑子。</Cap>
              <pre
                style={{
                  margin: 0,
                  padding: '8px 10px',
                  borderRadius: 'var(--w-radius-well)',
                  border: '1px solid var(--w-hairline)',
                  background: 'var(--w-bg)',
                  color: 'var(--w-ink-body)',
                  fontSize: 'var(--w-size-caption)',
                  lineHeight: 'var(--w-lh-caption)',
                  maxHeight: 360,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {json || '正在读…'}
              </pre>
            </Panel>
          ) : null}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--w-space-3)',
          padding: '7px 12px',
          overflowX: 'auto',
          borderTop: '1px solid var(--w-hairline)',
          background: 'var(--w-surface-tint)',
        }}
      >
        <Legend kind="person" label="人" />
        <Legend kind="memory" label="记得的事" />
        <Legend kind="tag" label="标签" />
        <Legend kind="place" label="地点" />
        <Legend kind="thing" label="东西" />
        <Legend kind="emotion" label="情绪" />
        <Legend kind="word" label="词" />
        <span style={{ width: 1, height: 16, background: 'var(--w-hairline)' }} />
        <Cap>等价（就是它）</Cap>
        <span style={{ height: 4, width: 24, background: 'var(--w-ink-display)', opacity: 0.55, borderRadius: 2 }} />
        <Cap>粗=联系强</Cap>
        <span style={{ height: 3, width: 24, background: 'var(--w-ink-display)', opacity: 0.16, borderRadius: 2 }} />
        <Cap>淡=快要想不起来了</Cap>
        <span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--w-ink-muted)' }} />
        <Cap>这个点是 AI 整理出来的</Cap>
      </div>
    </PageShell>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div
      style={{
        padding: '10px 12px',
        borderRadius: 'var(--w-radius-card)',
        border: '1px solid var(--w-hairline)',
        background: 'var(--w-surface-tint)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--w-space-2)',
      }}
    >
      <span style={{ fontSize: 'var(--w-size-small)', fontWeight: 700, color: 'var(--w-ink-display)' }}>{title}</span>
      {children}
    </div>
  );
}

function ParamSlider({
  label,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ width: '100%', accentColor: 'var(--w-signal)' }}
      />
    </label>
  );
}

function Legend({ kind, label }: { kind: Kind; label: string }) {
  const square = kind === 'memory';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--w-space-1)', whiteSpace: 'nowrap' }}>
      <span
        style={{
          display: 'block',
          width: square ? 13 : 11,
          height: square ? 9 : 11,
          borderRadius: square ? 2 : 6,
          background: kind === 'person' ? 'var(--w-signal)' : 'var(--w-surface-tint)',
          border: square || kind !== 'person' ? '1px solid var(--w-hairline)' : 0,
        }}
      />
      <Cap>{label}</Cap>
    </span>
  );
}
