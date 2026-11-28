import { useEffect, useState } from 'react';
import { Card, PageHeader, Row, Sep, TextBtn } from '../../components/kit';
import { PageShell } from '../../components/PageShell';
import { SignalButton } from '../../components/SignalButton';
import type { ScreenProps } from '../types';
import { Actions, Note, Stack } from './parts';

type ModeRow = { id: string; name: string; detail: string };
type LibraryEntry = { id: string; name: string; mapSceneRef: string; mapSceneName: string; aiRules: string; modes: ModeRow[] };

/**
 * 场景工坊：SceneLibraryPage.xaml 的条目列表 + 选中条目操作区 + 底部生效说明。
 *
 * 库读 `scenelib.list`（SceneDirector.Library 那一份）；「引用地图场景」与「变换规则」
 * 分别写回 `scenelib.mapScene` / `scenelib.rules` 并落盘。
 * 新建条目、改名、增删模式、以及「应用」这一版还没接：界面照实说，不假装改到了。
 */
export function Scenelibrary({ bridge, back }: ScreenProps) {
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [scenes, setScenes] = useState<{ id: string; name: string }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedModeId, setSelectedModeId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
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
            modes: row.modes.map((mode) => ({ id: mode.id, name: mode.name, detail: '灯光 normal｜不限时间｜背景沿用条目｜不改音乐' })),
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

  /** 模式那一排钮：没接的点了照实说，别让它看起来可用。 */
  const modeBtn = (label: string) => <TextBtn onClick={() => notWired(label)}>{label}</TextBtn>;

  // 新建 / 改名 / 删条目 / 加模式这些还没有桥方法：点了就照实说，不改本地列表冒充已保存。
  const notWired = (what: string) => {
    setStatus(`${what}还没有桥方法（scenelib.entry / scenelib.mode）：这一版只能在桌面端改。`);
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
        right={<SignalButton onClick={() => notWired('新建条目')}>＋ 新建</SignalButton>}
      />

      <div className="screen">
        {loadError ? <Note warn>{loadError}</Note> : null}
        {status ? <Note>{status}</Note> : null}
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
                <TextBtn onClick={() => notWired('重命名')}>重命名</TextBtn>
                <TextBtn onClick={() => setPicking((value) => !value)} disabled={busy || scenes.length === 0}>
                  {picking ? '收起场景清单' : '引用地图场景'}
                </TextBtn>
                <TextBtn onClick={() => void editRules()} disabled={busy}>
                  变换规则
                </TextBtn>
              </Actions>
              <Actions>
                <TextBtn onClick={() => notWired('新建模式')}>＋ 加模式</TextBtn>
                <TextBtn onClick={() => notWired('删除条目')}>删除条目</TextBtn>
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
                {modeBtn('模式名')}
                {modeBtn('背景')}
                {modeBtn('BGM')}
              </Actions>
              <Actions>
                {modeBtn('灯光')}
                {modeBtn('时间区间')}
                {modeBtn('删除模式')}
              </Actions>
            </Card>
          ) : null}
        </Stack>

        <Stack gap={1} style={{ marginTop: 'var(--w-space-4)' }}>
          <span style={{ fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>{stateText}</span>
          <Note>
            引用地图场景与变换规则会写回盘上；点条目右侧的「选中」只把这一条挑出来，不会换掉正在演的场景（切换还没桥方法）。
            新建条目、改名、增删模式这一版也还没接，点了会照实说。
          </Note>
        </Stack>
      </div>
    </PageShell>
  );
}
