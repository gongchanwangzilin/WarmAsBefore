import { useEffect, useState } from 'react';
import type { SaveRow } from '../../bridge/protocol';
import { Card, PageHeader, Sep, TextBtn } from '../../components/kit';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import { NEED_SAVE, useRun } from '../../lib/run';
import type { ScreenProps } from '../types';
import './savechat.css';

/**
 * 存档管理：Views/Save/SavePage.xaml（333 行）+ SavePage.xaml.cs。
 *
 * 页头（监测 / 分支树）→ 云存档入口行 → 存档列表（一行一档，头像 + 名字 + 角色·场景·时间
 * + 历史注记，右侧「读取」，说明下方一排文字级次要动作）→ 底部新建 / 导入 / 备份。
 * 源码是一列到底、动作压在底部；列表数据来自 SaveManager.List()，读不到时走源码的空态。
 */

/** ISO 时间 → 源码里的「11/26 22:41」。 */
function stamp(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getMonth() + 1}/${at.getDate()} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

type Slot = {
  id: string;
  label: string;
  character: string;
  scene: string;
  savedAt: string;
  historyNote: string;
};

export function Save({ bridge, navigate, back }: ScreenProps) {
  const run = useRun(bridge);
  /** 监测画的是「这一局」的状态：没进存档就灰着，进了再亮。 */
  const outsideSave = run.known && !run.active;
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadError, setLoadError] = useState('');
  const [ticket, setTicket] = useState(0);
  // 读取/改名/删除的实时回话：成功一句、失败一句，都来自宿主，不编。
  const [busyId, setBusyId] = useState('');
  const [note, setNote] = useState('');
  // 存档图标：按角色名对上花名册里的头像；没有头像就退回首字方块。
  /** 角色 id → 头像与真名：存档里存的是 id（State.CharacterId），列表上要写人话。 */
  const [people, setPeople] = useState<Record<string, string>>({});
  const nameOf = (id: string) => people[id] || id;
  const [avatars, setAvatars] = useState<Record<string, string>>({});

  /** 导入一个资料包：宿主弹系统选择框，按内容判断是角色 / 存档 / 插件 / 素材。 */
  const importPack = async () => {
    if (busyId) return;
    setBusyId('import');
    setNote('');
    try {
      const result = await bridge.request('import.zip', {});
      if (result.cancelled) return;
      const head = result.kind ? result.kind + '：' : '';
      setNote(result.ok ? head + (result.message || '已导入') : result.message || '没有导进来。');
      setTicket((n) => n + 1);
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这一次没有导进来。');
    } finally {
      setBusyId('');
    }
  };

  /** 备份全部：宿主弹目录选择框，把存档整份复制过去。 */
  const backupAll = async () => {
    if (busyId) return;
    setBusyId('backup');
    setNote('');
    try {
      const result = await bridge.request('save.backup', {});
      if (result.cancelled) return;
      setNote(result.message || '已备份 ' + result.count + ' 份');
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这一次没有备份成。');
    } finally {
      setBusyId('');
    }
  };

  // 真的存档表：SaveManager.List() 那一份。写盘后宿主推 data.changed，这里跟着重读。
  useEffect(() => {
    let dropped = false;
    const read = async () => {
      try {
        const { slots: rows } = await bridge.request('saves.list', {});
        if (dropped) return;
        setLoadError('');
        setSlots(
          rows.map((row: SaveRow) => ({
            id: row.id,
            label: row.label || '没有名字的一档',
            character: row.character,
            scene: row.scene,
            savedAt: stamp(row.savedAt),
            historyNote: row.historyNote,
          })),
        );
      } catch (cause) {
        // 读失败不等于「没有存档」：分开说，并给一次重试。
        if (dropped) return;
        setLoadError(cause instanceof Error ? cause.message : '存档表没有应答。');
        setSlots([]);
      }
    };
    void read();
    void bridge
      .request('characters.list', {})
      .then(({ characters }) => {
        if (dropped) return;
        setPeople(Object.fromEntries(characters.map((c) => [c.id, c.nickname || c.name])));
        setAvatars(
          Object.fromEntries(
            characters
              .filter((c) => c.avatarUrl)
              .map((c) => [c.id, c.avatarUrl]),
          ),
        );
      })
      .catch((cause: unknown) => {
        // 读不到名册只影响头像与称呼，照实说，不拿 id 当人名糊过去。
        if (!dropped) setLoadError(`角色名册读不出来，下面这一列只有 id：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
    const off = bridge.onEvent('data.changed', () => void read());
    return () => {
      dropped = true;
      off();
    };
  }, [bridge, ticket]);

  /** 读取：真的载入当前局（SaveManager.Load），载进来了才跳主界面。 */
  const load = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    setNote('');
    try {
      const result = await bridge.request('save.load', { id });
      if (result.loaded) {
        navigate('/main');
        return;
      }
      // 能打开但核心状态整段重建过：停在原地把宿主那句话说完，不替用户决定。
      setNote(result.note || '这份存档的核心状态是重建出来的，先没有进入。');
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这份存档没有读出来。');
    } finally {
      setBusyId('');
    }
  };

  const rename = async (slot: Slot) => {
    const label = window.prompt('重命名存档', slot.label);
    if (label === null || !label.trim()) return;
    try {
      await bridge.request('save.rename', { id: slot.id, label: label.trim() });
      setNote(`已改名：${label.trim()}`);
      setTicket((n) => n + 1);
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '改名没有成功。');
    }
  };

  /** 分支：给这一档起个名字，分出去的是同一刻的副本，原档不动。 */
  const branch = async (slot: Slot) => {
    const label = window.prompt(`从「${slot.label}」分出一支，新档叫什么？`, `${slot.label} · 另一条路`);
    if (label === null) return;
    try {
      const result = await bridge.request('save.branch', { id: slot.id, label: label.trim() });
      setNote(result.message || `已分出：${result.label}`);
      setTicket((n) => n + 1);
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这一档没能分出分支。');
    }
  };

  /** 导出：打包成 .wbsave 交给系统保存对话框；用户取消就直说没导出。 */
  const exportSlot = async (slot: Slot) => {
    try {
      const result = await bridge.request('save.export', { id: slot.id });
      setNote(result.message || (result.cancelled ? '没有选保存位置，这一档没导出。' : `已导出 ${result.fileName}`));
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这一档没有导出。');
    }
  };

  const remove = async (slot: Slot) => {
    const loaded = slot.id === run.saveId;
    const warn = loaded
      ? ' 这一档就是你正在跑的那一份：删掉之后主界面会回到没有存档的状态，进度再也回不来。'
      : '';
    if (!window.confirm(`删除「${slot.label}」？删除后不可恢复。${warn}`)) return;
    try {
      await bridge.request('save.delete', { id: slot.id });
      setNote(`已删除：${slot.label}`);
      setTicket((n) => n + 1);
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : '这一档没有删掉。');
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="存档管理"
        onBack={back}
        right={
          <>
            <span title={outsideSave ? NEED_SAVE : undefined}>
              <TextBtn onClick={() => navigate('/superMonitor')} disabled={outsideSave}>
                监测
              </TextBtn>
            </span>
            <TextBtn onClick={() => navigate('/saveTree')}>分支树</TextBtn>
          </>
        }
      />

      <div className="screen">
        <Card tight>
          <button type="button" className="sc-cloud" onClick={() => navigate('/cloudsaves')}>
            <span className="sc-well">云</span>
            <span className="sc-slot__text">
              <span className="sc-slot__title">云存档</span>
              <span className="sc-slot__desc">取回其他设备的存档，或恢复同步覆盖前的历史版本</span>
            </span>
            <span style={{ color: 'var(--w-ink-muted)', fontSize: 'var(--w-size-body)' }}>›</span>
          </button>
        </Card>

        <Card tight>
          {loadError ? (
            <div className="sc-empty">
              <span>存档表读不出来</span>
              <small>{loadError}</small>
              <button type="button" className="k-textbtn" style={{ color: 'var(--w-signal)' }} onClick={() => setTicket((n) => n + 1)}>
                重试
              </button>
            </div>
          ) : slots.length === 0 ? (
            <div className="sc-empty">
              <span>还没有存档</span>
              <small>这台机器上还没有任何一局</small>
              <small style={{ color: 'var(--w-signal)' }}>点下方「新建存档」开始新的一局</small>
            </div>
          ) : (
            slots.map((slot, index) => (
              <div key={slot.id}>
                <div className="sc-slot">
                  <span className="sc-slot__avatar">
                    {avatars[slot.character] ? (
                      <img src={avatars[slot.character]} alt="" />
                    ) : (
                      nameOf(slot.character).slice(0, 1) || '档'
                    )}
                  </span>
                  <div className="sc-slot__text">
                    <span className="sc-slot__title">
                      {slot.label}
                      {slot.id === run.saveId ? (
                        <span className="cap" style={{ marginLeft: 8, color: 'var(--w-signal)' }}>
                          当前这一档
                        </span>
                      ) : null}
                    </span>
                    <span className="sc-slot__desc">
                      <b style={{ fontWeight: 600, color: 'var(--w-ink-body)' }}>{nameOf(slot.character)}</b>
                      {' · '}
                      {slot.scene}
                      {' · '}
                      {slot.savedAt}
                    </span>
                    {slot.historyNote ? <span className="sc-slot__note">{slot.historyNote}</span> : null}
                    <div className="sc-slot__acts">
                      <TextBtn onClick={() => void rename(slot)}>重命名</TextBtn>
                      <TextBtn onClick={() => void branch(slot)}>分支</TextBtn>
                      <TextBtn onClick={() => void exportSlot(slot)}>导出</TextBtn>
                      <TextBtn onClick={() => navigate(`/saveRules?id=${encodeURIComponent(slot.id)}`)}>权限</TextBtn>
                      <TextBtn onClick={() => void remove(slot)}>删除</TextBtn>
                    </div>
                  </div>
                  {/* 读取 = 真的把这一档载进当前局；载进来了才跳主界面。 */}
                  <GlassButton
                    size="sm"
                    className="sc-load"
                    onClick={() => void load(slot.id)}
                  >
                    {busyId === slot.id ? '读取中…' : '读取'}
                  </GlassButton>
                </div>
                {index < slots.length - 1 ? (
                  <div className="sc-slotsep">
                    <Sep />
                  </div>
                ) : null}
              </div>
            ))
          )}
        </Card>

        {note ? (
          <p style={{ margin: 0, fontSize: 'var(--w-size-caption)', color: 'var(--w-signal)', lineHeight: 1.5 }}>{note}</p>
        ) : null}

        <div className="sc-bottom">
          <GlassButton size="lg" className="sc-wide" onClick={() => navigate('/select')}>
            新建存档
          </GlassButton>
          {/* 导入走宿主的资料包导入（按内容判断种类），备份走 SaveManager.Backup；两边都没有就如实说。 */}
          <div className="sc-bottom__pair">
            <GlassButton size="md" busy={busyId === 'import'} onClick={() => void importPack()}>
              导入存档
            </GlassButton>
            <GlassButton size="md" busy={busyId === 'backup'} onClick={() => void backupAll()}>
              备份全部
            </GlassButton>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
