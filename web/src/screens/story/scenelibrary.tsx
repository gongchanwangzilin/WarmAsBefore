import { useEffect, useState } from 'react';
import { Card, PageHeader, Row, Sep, TextBtn } from '../../components/kit';
import { PageShell } from '../../components/PageShell';
import { SignalButton } from '../../components/SignalButton';
import type { ScreenProps } from '../types';
import { Actions, Note, Stack } from './parts';

type ModeRow = {
  id: string;
  name: string;
  detail: string;
  lighting: string;
  timeRanges: string[];
  backgroundUrl: string;
  bgm: string;
  bgmName: string;
};
type LibraryEntry = { id: string; name: string; mapSceneRef: string; mapSceneName: string; aiRules: string; modes: ModeRow[] };

/**
 * 场景工坊：SceneLibraryPage.xaml 的条目列表 + 选中条目操作区 + 底部生效说明。
 *
 * 库读 `scenelib.list`（SceneDirector.Library 那一份）。增删改名、引用地图场景、变换规则、
 * 模式的灯光与时间区间、以及「应用到画面」分别走 scenelib.entry.* / mode.* / mapScene / rules / apply，
 * 全部 SaveAsync 落盘。背景与 BGM 还要素材库的选择器，这一版没接（按钮照实说）。
 */
export function Scenelibrary({ bridge, back }: ScreenProps) {
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [scenes, setScenes] = useState<{ id: string; name: string }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedModeId, setSelectedModeId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  /** 正在挑素材：background / bgm；null = 没在挑 */
  const [pickingMaterial, setPickingMaterial] = useState<'background' | 'bgm' | null>(null);
  const [materials, setMaterials] = useState<{ id: string; name: string }[]>([]);
  const [status, setStatus] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoadError('');
    return bridge
      .request('scenelib.list', {})
      .then((result) => {
        setEntries(
          result.entries.map((row) => ({
            id: row.id,
            name: row.name,
            mapSceneRef: row.mapSceneRef,
            mapSceneName: row.mapSceneName,
            aiRules: row.aiRules,
            modes: row.modes.map((mode) => ({
              id: mode.id,
              name: mode.name,
              lighting: mode.lighting,
              timeRanges: mode.timeRanges,
              backgroundUrl: mode.backgroundUrl,
              bgm: mode.bgm,
              bgmName: mode.bgmName,
              detail: `灯光 ${mode.lighting}｜${mode.timeRanges.length > 0 ? mode.timeRanges.join('、') : '不限时间'}｜${mode.backgroundUrl ? '有自己的背景' : '背景沿用条目'}｜${mode.bgm ? `BGM ${mode.bgmName || mode.bgm}` : '不改音乐'}`,
            })),
          })),
        );
        setScenes(result.scenes);
        setSelectedId((prev) => (result.entries.some((row) => row.id === prev) ? prev : (result.entries[0]?.id ?? null)));
        setStateText(
          result.activeEntryId
            ? `现在生效：${result.entries.find((row) => row.id === result.activeEntryId)?.name ?? result.activeEntryId}`
            : '当前无生效场景。时间命中或 AI 切换后会显示在这里。',
        );
      })
      .catch((cause: unknown) => {
        setLoadError(`场景库读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const [stateText, setStateText] = useState('当前无生效场景。时间命中或 AI 切换后会显示在这里。');

  const selected = entries.find((e) => e.id === selectedId) ?? null;

  const selectedMode = selected?.modes.find((mode) => mode.id === selectedModeId) ?? null;

  // 一次调用的外壳：忙、失败原话上屏、成功重读。
  const run = async (work: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      setStatus(await work());
      await load();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这一步没做成，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  const addEntry = () => {
    const name = window.prompt('新场景库条目', '未命名场景');
    if (!name || !name.trim()) return;
    void run(async () => {
      const result = await bridge.request('scenelib.entry.add', { name: name.trim() });
      setSelectedId(result.id);
      return result.message;
    });
  };

  const renameEntry = () => {
    if (!selected) return;
    const name = window.prompt('重命名', selected.name);
    if (!name || !name.trim()) return;
    void run(async () => {
      const result = await bridge.request('scenelib.entry.rename', { entryId: selected.id, name: name.trim() });
      return result.message;
    });
  };

  const removeEntry = () => {
    if (!selected) return;
    if (!window.confirm(`确定删除「${selected.name}」及其全部模式吗？`)) return;
    void run(async () => {
      const result = await bridge.request('scenelib.entry.remove', { entryId: selected.id });
      setSelectedId(null);
      setSelectedModeId(null);
      return result.message;
    });
  };

  const addMode = () => {
    if (!selected) return;
    const name = window.prompt('新模式', '夜灯 / 雨天');
    if (!name || !name.trim()) return;
    void run(async () => {
      const result = await bridge.request('scenelib.mode.add', { entryId: selected.id, name: name.trim() });
      setSelectedModeId(result.modeId);
      return result.message;
    });
  };

  const renameMode = () => {
    if (!selected || !selectedMode) return;
    const name = window.prompt('模式命名', selectedMode.name);
    if (!name || !name.trim()) return;
    void run(async () => {
      const result = await bridge.request('scenelib.mode.rename', { entryId: selected.id, modeId: selectedMode.id, name: name.trim() });
      return result.message;
    });
  };

  const removeMode = () => {
    if (!selected || !selectedMode) return;
    if (!window.confirm(`删掉模式「${selectedMode.name}」？`)) return;
    void run(async () => {
      const result = await bridge.request('scenelib.mode.remove', { entryId: selected.id, modeId: selectedMode.id });
      setSelectedModeId(null);
      return result.message;
    });
  };

  /** 灯光：三档循环（dim → normal → bright）。 */
  const cycleLighting = () => {
    if (!selected || !selectedMode) return;
    const next = selectedMode.lighting === 'dim' ? 'normal' : selectedMode.lighting === 'normal' ? 'bright' : 'dim';
    void run(async () => {
      const result = await bridge.request('scenelib.mode.set', { entryId: selected.id, modeId: selectedMode.id, lighting: next });
      return result.message;
    });
  };

  /** 时间区间：一句 HH:mm-HH:mm，多条用逗号分开；留空就不由时间触发。 */
  const editTimeRanges = () => {
    if (!selected || !selectedMode) return;
    const next = window.prompt('时间区间（HH:mm-HH:mm，多条用逗号分开；留空=不限）', selectedMode.timeRanges.join(','));
    if (next === null) return;
    void run(async () => {
      const result = await bridge.request('scenelib.mode.set', { entryId: selected.id, modeId: selectedMode.id, timeRanges: next });
      return result.message;
    });
  };

  /** 挑素材：打开哪一栏就先读一次素材库（读不到就把原因上屏）。 */
  const openMaterials = async (kind: 'background' | 'bgm') => {
    if (!selectedMode) return;
    if (pickingMaterial === kind) {
      setPickingMaterial(null);
      return;
    }
    setPickingMaterial(kind);
    try {
      const list = await bridge.request('materials.list', {});
      setMaterials(
        kind === 'background'
          ? list.backgrounds.map((row) => ({ id: row.id, name: row.name }))
          : list.music.map((row) => ({ id: row.id, name: row.name })),
      );
      if (materials.length === 0) setStatus('');
    } catch (cause) {
      setMaterials([]);
      setStatus(`素材库读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
    }
  };

  /** 选定一张背景或一首曲子；空 id = 清除（沿用条目背景 / 不改音乐）。 */
  const chooseMaterial = (id: string) => {
    if (!selected || !selectedMode || !pickingMaterial) return;
    const kind = pickingMaterial;
    void run(async () => {
      const result = await bridge.request('scenelib.mode.set', {
        entryId: selected.id,
        modeId: selectedMode.id,
        ...(kind === 'background' ? { backgroundId: id } : { bgmId: id }),
      });
      setPickingMaterial(null);
      return result.message;
    });
  };

  /** 应用：真的切换当前场景（画面、灯光、音乐一起走）。 */
  const applyScene = () => {
    if (!selected) return;
    void run(async () => {
      const result = await bridge.request('scenelib.apply', {
        entryId: selected.id,
        ...(selectedMode ? { modeId: selectedMode.id } : {}),
      });
      return result.message;
    });
  };

  /** 引用地图场景：从宿主给的地图场景里挑一个，写回这一条。 */
  const linkScene = async (sceneId: string) => {
    if (!selected || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const result = await bridge.request('scenelib.mapScene', { entryId: selected.id, sceneId });
      setStatus(result.message);
      setPicking(false);
      await load();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这一条没有写进去，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  /** 变换规则：注入 AI 语境的「何时切换」，比如「下雨切到室内；深夜关灯」。 */
  const editRules = async () => {
    if (!selected || busy) return;
    const next = window.prompt('变换规则（例：下雨时切到室内；深夜自动关灯）', selected.aiRules);
    if (next === null) return;
    setBusy(true);
    setStatus('');
    try {
      const result = await bridge.request('scenelib.rules', { entryId: selected.id, rules: next });
      setStatus(result.message);
      await load();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这条规则没有存下，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="场景工坊"
        onBack={back}
        right={
          <SignalButton onClick={() => addEntry()}>＋ 新建</SignalButton>
        }
      />

      <div className="screen">
        {loadError ? <Note warn>{loadError}</Note> : null}
        {status ? <Note>{status}</Note> : null}
        {selected ? (
          <Actions>
            <SignalButton onClick={() => applyScene()}>
              {busy ? '正在切换…' : `应用这一场景${selectedMode ? `（${selectedMode.name}）` : ''}`}
            </SignalButton>
          </Actions>
        ) : null}
        <Stack gap={4}>
          <Card>
            {entries.map((entry) => (
              <div key={entry.id}>
                <Row
                  title={entry.name}
                  desc={`地图引用：${entry.mapSceneRef}`}
                  right={
                    <TextBtn onClick={() => { setSelectedId(entry.id); setSelectedModeId(entry.modes[0]?.id ?? null); }}>
                      选中
                    </TextBtn>
                  }
                />
                <Sep />
              </div>
            ))}
          </Card>

          {selected ? (
            <Card>
              <Actions>
                <TextBtn onClick={() => renameEntry()}>重命名</TextBtn>
                <TextBtn onClick={() => setPicking((value) => !value)} disabled={busy || scenes.length === 0}>
                  {picking ? '收起场景清单' : '引用地图场景'}
                </TextBtn>
                <TextBtn onClick={() => void editRules()} disabled={busy}>
                  变换规则
                </TextBtn>
              </Actions>
              <Actions>
                <TextBtn onClick={() => addMode()}>＋ 加模式</TextBtn>
                <TextBtn onClick={() => removeEntry()}>删除条目</TextBtn>
              </Actions>

              <p style={{ margin: 0, fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)', lineHeight: 1.6 }}>
                {selected.mapSceneRef
                  ? `复用地图场景：${selected.mapSceneName || selected.mapSceneRef}`
                  : '这一条用自己的背景（没有引用地图场景）。'}
                {selected.aiRules ? ` · 变换规则：${selected.aiRules}` : ' · 还没有变换规则'}
              </p>

              {picking ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--w-space-2)' }}>
                  <SignalButton onClick={() => void linkScene('')}>不引用地图</SignalButton>
                  {scenes.map((scene) => (
                    <TextBtn key={scene.id} onClick={() => void linkScene(scene.id)}>
                      {scene.name}
                    </TextBtn>
                  ))}
                </div>
              ) : null}

              <div style={{ maxHeight: 132, overflowY: 'auto' }}>
                {selected.modes.map((mode) => (
                  <div key={mode.id}>
                    <Row
                      title={mode.name}
                      desc={mode.detail}
                      right={
                        <TextBtn onClick={() => setSelectedModeId(mode.id)}>
                          {selectedModeId === mode.id ? '已选中' : '选中'}
                        </TextBtn>
                      }
                    />
                    <Sep />
                  </div>
                ))}
              </div>

              <Actions>
                <TextBtn onClick={() => renameMode()} disabled={!selectedMode}>
                  模式名
                </TextBtn>
                <TextBtn onClick={() => void openMaterials('background')} disabled={!selectedMode}>
                  {pickingMaterial === 'background' ? '收起背景清单' : '背景'}
                </TextBtn>
                <TextBtn onClick={() => void openMaterials('bgm')} disabled={!selectedMode}>
                  {pickingMaterial === 'bgm' ? '收起音乐清单' : 'BGM'}
                </TextBtn>
              </Actions>
              {pickingMaterial ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--w-space-2)' }}>
                  <SignalButton onClick={() => chooseMaterial('')}>
                    {pickingMaterial === 'background' ? '沿用条目背景' : '不改音乐'}
                  </SignalButton>
                  {materials.map((item) => (
                    <TextBtn key={item.id} onClick={() => chooseMaterial(item.id)}>
                      {item.name}
                    </TextBtn>
                  ))}
                  {materials.length === 0 ? (
                    <span style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>
                      {pickingMaterial === 'background' ? '素材库里还没有背景：先去「素材库」导入。' : '素材库里还没有音乐：先去「素材库」导入。'}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <Actions>
                <TextBtn onClick={() => cycleLighting()} disabled={!selectedMode}>
                  {`灯光：${selectedMode?.lighting ?? '—'}`}
                </TextBtn>
                <TextBtn onClick={() => editTimeRanges()} disabled={!selectedMode}>
                  时间区间
                </TextBtn>
                <TextBtn onClick={() => removeMode()} disabled={!selectedMode}>
                  删除模式
                </TextBtn>
              </Actions>
            </Card>
          ) : null}
        </Stack>

        <Stack gap={1} style={{ marginTop: 'var(--w-space-4)' }}>
          <span style={{ fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>{stateText}</span>
          <Note>
            「应用这一场景」会真的切换画面、灯光与音乐；条目与模式的增删改名、地图引用、变换规则都写回盘上。
            模式的背景与 BGM 从素材库里挑，挑完也一并落盘。
          </Note>
        </Stack>
      </div>
    </PageShell>
  );
}
