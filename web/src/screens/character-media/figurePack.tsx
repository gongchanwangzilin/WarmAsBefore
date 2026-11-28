import { useCallback, useEffect, useState } from 'react';
import { PageShell } from '../../components/PageShell';
import { PageHeader, Card, Sep, Select } from '../../components/kit';
import type { FigurePackRow } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Cap, GhostSm, NoteRow, PrimarySm, Sub, Well } from './parts';

const FIELD_LABEL = {
  margin: '0 0 4px 2px',
  fontSize: 'var(--w-size-caption)',
  color: 'var(--w-ink-muted)',
} as const;

const FIELD = { fontSize: 'var(--w-size-small)' } as const;

/** 形象包里槽位与 figure.json 同一套名字。 */
const SLOTS = ['base', 'hair', 'top', 'bottom', 'shoes', 'accessory'];

/** 动作预览的播放步长（毫秒）：8 帧/秒左右，够看出走路的样子。 */
const PLAY_MS = 125;

/**
 * 形象包（FigurePackPage.xaml，277 行）：绑给谁 · 预览与动作 · AI 着装素材 · 导入 · 已安装。
 * 包列表、合成图、绑定都走宿主的 FigurePackService；AI 出图与动作导入走 OutfitAssetPipeline。
 */
export function FigurePack({ bridge, back }: ScreenProps) {
  const [packs, setPacks] = useState<FigurePackRow[]>([]);
  const [characters, setCharacters] = useState<{ id: string; name: string; figurePackId: string }[]>([]);
  const [hasVideoFrames, setHasVideoFrames] = useState(false);
  const [charId, setCharId] = useState('');
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState('');
  const [playing, setPlaying] = useState(false);
  const [frame, setFrame] = useState(0);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(0);

  const [packId, setPackId] = useState('');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [rows, setRows] = useState('1');
  const [columns, setColumns] = useState('4');
  const [slot, setSlot] = useState('top');
  const [motionId, setMotionId] = useState('walk');
  const [motionFps, setMotionFps] = useState('8');

  useEffect(() => {
    let alive = true;
    void bridge
      .request('figures.list', {})
      .then((result) => {
        if (!alive) return;
        setPacks(result.packs);
        setCharacters(result.characters);
        setHasVideoFrames(result.hasVideoFrames);
        setCharId((now) => now || (result.characters[1]?.id ?? result.characters[0]?.id ?? ''));
        setSelected((now) => now || (result.packs[0]?.id ?? ''));
      })
      .catch((cause: unknown) => {
        if (alive) setStatus(cause instanceof Error ? cause.message : '形象包列表读不出来。');
      });
    return () => {
      alive = false;
    };
  }, [bridge, ticket]);

  const current = packs.find((pack) => pack.id === selected);
  const holder = characters.find((row) => row.id === charId);
  const motionCount = current?.motions ?? 0;

  // 预览：选中包或换帧时问宿主渲染一张（缓存命中很快）。
  useEffect(() => {
    if (!selected) {
      setPreview('');
      return;
    }
    let alive = true;
    void bridge
      .request('figures.preview', current && current.motions > 0 ? { packId: selected, motionId: 'walk', frame } : { packId: selected })
      .then((result) => {
        if (alive) setPreview(result.url);
      })
      .catch((cause: unknown) => {
        if (alive) {
          setPreview('');
          setStatus(cause instanceof Error ? cause.message : '这张合成图渲染不出来。');
        }
      });
    return () => {
      alive = false;
    };
  }, [bridge, selected, frame, current?.motions]);

  // 播放：只在页面上转帧，离开就停。
  useEffect(() => {
    if (!playing || !selected || motionCount === 0) return;
    const timer = window.setInterval(() => setFrame((n) => n + 1), PLAY_MS);
    return () => window.clearInterval(timer);
  }, [playing, selected, motionCount]);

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

  const bind = () =>
    void run(async () => {
      if (!charId || !selected) return '先选一个角色和一个包。';
      await bridge.request('figures.bind', { charId, packId: selected });
      return `已把「${current?.name ?? selected}」绑给 ${holder?.name ?? '这个角色'}。`;
    });

  const unbind = () =>
    void run(async () => {
      if (!charId) return '先选一个角色。';
      await bridge.request('figures.unbind', { charId });
      return '已解绑，回到旧版立绘素材。';
    });

  const importZip = () =>
    void run(async () => {
      const first = await bridge.request('figures.import', {});
      if (first.canceled) return '没有选文件，什么也没导入。';
      if (first.needsOverwrite) {
        if (!window.confirm(`已经有「${first.id}」这个包了。用它覆盖吗？覆盖后旧包的贴图会被替换。`)) return '已取消导入。';
        const second = await bridge.request('figures.import', { overwrite: true });
        return second.message || '导入完成。';
      }
      return first.message;
    });

  const removePack = () => {
    if (!selected) return;
    if (!window.confirm(`删掉形象包「${current?.name ?? selected}」？绑着它的角色会回到旧版立绘。`)) return;
    void run(async () => {
      await bridge.request('figures.delete', { packId: selected });
      setSelected('');
      return '包删掉了。';
    });
  };

  const importFrames = () =>
    void run(async () => {
      if (!selected) return '先在「已安装」里点一个包，动作会导入到那个包。';
      const fps = Number(motionFps);
      if (!Number.isFinite(fps) || fps < 1 || fps > 30) return '帧率要在 1–30 之间。';
      const result = await bridge.request('figures.motion.importFrames', { packId: selected, motionId, fps });
      return result.canceled ? '没有选帧，动作没变。' : result.message;
    });

  const importVideo = () =>
    void run(async () => {
      if (!selected) return '先在「已安装」里点一个包，动作会导入到那个包。';
      if (!hasVideoFrames) return '本机没找到 ffmpeg，视频抽帧不可用；把视频拆成 PNG 帧再导入即可。';
      const fps = Number(motionFps);
      if (!Number.isFinite(fps) || fps < 1 || fps > 30) return '帧率要在 1–30 之间。';
      const result = await bridge.request('figures.motion.importVideo', { packId: selected, motionId, fps });
      return result.canceled ? '没有选视频，动作没变。' : result.message;
    });

  const generate = () =>
    void run(async () => {
      if (packId.trim().length === 0) return '先填一个包 id（例如 figure_maid）。';
      if (prompt.trim().length === 0) return '先写一句素材描述，例如：同一位少女的头发、上衣、裙子、鞋子分件。';
      const result = await bridge.request('figures.generate', {
        packId: packId.trim(),
        prompt: prompt.trim(),
        name: name.trim(),
        rows: Number(rows),
        columns: Number(columns),
        slot,
      });
      return result.message;
    });

  return (
    <PageShell>
      <PageHeader title="形象包" subtitle="新版着装 · 绑定后主界面与工作室一起换" onBack={back} />

      <div className="screen" style={{ maxWidth: 880, gap: 'var(--w-space-3)' }}>
        <Card>
          <Sub>绑给谁</Sub>
          <Select
            label="选择角色"
            value={charId}
            options={characters.map((row) => ({ value: row.id, label: row.name }))}
            onChange={setCharId}
          />
          <Cap>
            {holder && holder.figurePackId
              ? `${holder.name} 现在绑着「${holder.figurePackId}」。`
              : '这个角色没有绑定形象包，正在使用旧版立绘素材。'}
          </Cap>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <PrimarySm onClick={bind}>{busy ? '正在绑定…' : '绑这个包'}</PrimarySm>
            <GhostSm onClick={unbind}>解绑</GhostSm>
          </div>
          <Cap>绑定只改这个角色的形象来源；旧版 SpriteMap 立绘不会被删，随时能解绑回去。</Cap>
        </Card>

        <Card>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
            <Sub>预览与动作</Sub>
            <Cap>{current ? `${current.name} · ${current.parts} 部件 · ${current.outfits} 套 · ${current.motions} 个动作` : '还没有包'}</Cap>
          </div>

          <div style={{ display: 'flex', gap: 'var(--w-space-3)', alignItems: 'flex-start' }}>
            <Well width={128} height={218} caption={preview ? '' : '点一个包开始预览'} radius="12px" style={{ flexShrink: 0 }}>
              {preview ? <img src={preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : null}
            </Well>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--w-space-3)' }}>
              <Cap>
                {current
                  ? `这一包有 ${current.outfits} 套服装、${current.schemes} 组配色、${current.motions} 个动作。`
                  : '先在下面「已安装」里点一个包。'}
              </Cap>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)' }}>
                <PrimarySm onClick={() => setPlaying((now) => !now)}>
                  {playing ? '停下' : motionCount > 0 ? `播放（第 ${frame + 1} 帧）` : '播放'}
                </PrimarySm>
                <GhostSm onClick={() => setFrame((n) => n + 1)}>下一帧</GhostSm>
              </div>
              <Cap>动作预览只读当前包：弹帧时按整包的走路动作取帧，没有动作就退回静态合成图。</Cap>
            </div>
          </div>
        </Card>

        <Card>
          <Sub>AI 着装素材</Sub>
          <Cap>
            生图模型画一张部件素材表 → 这里按网格切开并写入包 → 动画由外部按帧渲染或录成透明视频 → 回到这里导入动作。没有开启画面生成时不会假装成功。
          </Cap>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--w-space-2)' }}>
            <div>
              <div style={FIELD_LABEL}>包 id</div>
              <input
                className="k-field"
                style={FIELD}
                value={packId}
                placeholder="figure_maid"
                aria-label="包 id"
                onChange={(event) => setPackId(event.target.value)}
              />
            </div>
            <div>
              <div style={FIELD_LABEL}>显示名（可空）</div>
              <input
                className="k-field"
                style={FIELD}
                value={name}
                placeholder="新形象"
                aria-label="显示名（可空）"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </div>

          <textarea
            className="k-field k-field--area"
            style={{ ...FIELD, minHeight: 64, height: 64 }}
            value={prompt}
            placeholder="例：同一位少女的头发、上衣、裙子、鞋子分件，透明背景"
            aria-label="生成提示词"
            onChange={(event) => setPrompt(event.target.value)}
          />

          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 'var(--w-space-2)', flexWrap: 'wrap' }}>
            <div>
              <div style={FIELD_LABEL}>行</div>
              <input
                className="k-field"
                style={{ ...FIELD, width: 58 }}
                value={rows}
                inputMode="numeric"
                aria-label="行"
                onChange={(event) => setRows(event.target.value)}
              />
            </div>
            <div>
              <div style={FIELD_LABEL}>列</div>
              <input
                className="k-field"
                style={{ ...FIELD, width: 58 }}
                value={columns}
                inputMode="numeric"
                aria-label="列"
                onChange={(event) => setColumns(event.target.value)}
              />
            </div>
            <div>
              <div style={FIELD_LABEL}>槽位</div>
              <Select label="槽位" value={slot} options={SLOTS.map((item) => ({ value: item, label: item }))} onChange={setSlot} />
            </div>
            <div style={{ marginLeft: 'auto' }}>
              <PrimarySm onClick={generate}>{busy ? '正在生成…' : '生成并切图'}</PrimarySm>
            </div>
          </div>

          <Sep />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 'var(--w-space-2)' }}>
            <div>
              <div style={FIELD_LABEL}>动作 id</div>
              <input
                className="k-field"
                style={FIELD}
                value={motionId}
                placeholder="walk"
                aria-label="动作 id"
                onChange={(event) => setMotionId(event.target.value)}
              />
            </div>
            <div>
              <div style={FIELD_LABEL}>取样帧率</div>
              <input
                className="k-field"
                style={{ ...FIELD, width: 72 }}
                value={motionFps}
                inputMode="numeric"
                aria-label="取样帧率"
                onChange={(event) => setMotionFps(event.target.value)}
              />
            </div>
          </div>
          <Cap>
            把透明背景视频或按顺序排好的 PNG 帧录成动作。{hasVideoFrames ? '这台机器有 ffmpeg，视频可以直接抽帧。' : '这台机器没找到 ffmpeg，只能导帧序列。'}
          </Cap>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <GhostSm onClick={importFrames}>导入帧序列…</GhostSm>
            <GhostSm onClick={importVideo} disabled={!hasVideoFrames}>
              导入透明视频…
            </GhostSm>
          </div>
        </Card>

        <Card>
          <Sub>导入形象包</Sub>
          <Cap>选一个 zip。压缩包根目录（或唯一的一层文件夹）里要有 figure.json，贴图路径按包内相对路径解析。</Cap>
          <div>
            <PrimarySm onClick={importZip}>{busy ? '正在导入…' : '选择 zip 导入'}</PrimarySm>
          </div>
        </Card>

        {status ? <Cap style={{ color: 'var(--w-signal)' }}>{status}</Cap> : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
            <Sub>已安装</Sub>
            <Cap>{`共 ${packs.length} 个`}</Cap>
          </div>

          <Card tight>
            {packs.length === 0 ? (
              <NoteRow>还没有形象包。导入一个 zip 就能开始用新版着装。</NoteRow>
            ) : (
              packs.map((pack, index) => {
                const bound = holder?.figurePackId === pack.id;
                return (
                  <div key={pack.id}>
                    {index > 0 ? <Sep /> : null}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--w-space-2)', padding: '10px 0' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(pack.id);
                          setFrame(0);
                          setPlaying(false);
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: 'left',
                          border: 0,
                          background: 'transparent',
                          font: 'inherit',
                          cursor: 'pointer',
                          color: selected === pack.id ? 'var(--w-ink-display)' : 'var(--w-ink-body)',
                        }}
                      >
                        <span style={{ display: 'block', fontWeight: selected === pack.id ? 700 : 400 }}>{pack.name || pack.id}</span>
                        <span className="cap">{`${pack.parts} 部件 · ${pack.outfits} 套服装 · ${pack.motions} 个动作`}</span>
                      </button>
                      {bound ? <Cap style={{ color: 'var(--w-signal)' }}>绑着</Cap> : null}
                      <GhostSm onClick={() => { setSelected(pack.id); removePack(); }} style={{ color: 'var(--w-signal)' }}>
                        删掉
                      </GhostSm>
                    </div>
                  </div>
                );
              })
            )}
          </Card>
        </div>

        <Cap>点任意一行选中它：上面会显示这一包的部件、服装与动作，绑定/解绑仍只作用于「绑给谁」里选中的角色。</Cap>
        <Cap>形象包由部件、服装、配色与动作组成；缺图或包损坏时会自动回退到旧版立绘，不会把角色变空白。</Cap>
      </div>
    </PageShell>
  );
}
