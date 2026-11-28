import { useEffect, useState, type MouseEvent } from 'react';
import type { CharacterRow, ChatRow, SaveRow } from '../../bridge/protocol';
import { openInWindow } from '../../lib/windows';
import { useEscape } from '../../lib/keys';
import { NEED_SAVE, useRun } from '../../lib/run';
import { useUnread } from '../../lib/unread';
import { useVoice } from '../../lib/voice';
import { Glass } from '../../components/Glass';
import { GlassSwitch } from '../../components/GlassSwitch';
import { Segmented } from '../../components/Segmented';
import type { ScreenProps } from '../types';
import './main.css';

/**
 * 主界面：Views/Main/MainGamePage.xaml（877 行）。
 *
 * 默认版式是「小组件模式」（UserSettings.WidgetModeEnabled 出厂为 true）：
 * 顶栏一排小组件 + 右列操作键、左栏一列信息组件、中间舞台（立绘 / 场景 / 上下场景键 /
 * 右上小地图 / 底部 Galgame 面板），切到聊天模式后右栏换成对话与快捷动作。
 * 覆盖层（菜单、组件配置、礼物箱、未标定闸门）按源码结构一并搬进本页。
 *
 * 读数全部来自宿主：存档列表给地点与角色名，角色表给好感 / 信任 / 精力 / 情绪，
 * 商店目录给余额。任何一条读失败都不许拿出厂值顶上去 —— 那一栏显示「—」，
 * 并在舞台下方写明是哪一条读不出来，让人知道现在看到的是缺口而不是真数据。
 */

type Slot = 'top' | 'left';

const MODE_OPTIONS = [
  { value: 'gal', label: 'Galgame' },
  { value: 'chat', label: '聊天' },
] as const;

type WidgetRow = {
  id: string;
  title: string;
  desc: string;
  slot: Slot;
  visible: boolean;
};

/** WidgetRegistry.Widgets：顺序即默认顺序，默认可见性与默认栏位照抄。 */
const WIDGETS: WidgetRow[] = [
  { id: 'date', title: '日期', desc: '今天几号、星期几。', slot: 'top', visible: true },
  { id: 'location', title: '位置', desc: '你和 TA 现在所在的地点。', slot: 'left', visible: true },
  { id: 'affection', title: '好感', desc: '好感度与当前等级。', slot: 'left', visible: true },
  { id: 'trust', title: '信任', desc: '信任度读数。', slot: 'left', visible: true },
  { id: 'energy', title: '精力', desc: 'TA 今天还剩多少力气。', slot: 'left', visible: true },
  { id: 'balance', title: '余额', desc: '钱包里还剩多少。', slot: 'left', visible: true },
  { id: 'brain', title: '心事', desc: '大脑预判读出的一句「TA 现在在想什么」。', slot: 'left', visible: true },
  { id: 'mood', title: '情绪', desc: '此刻表情对应的情绪。', slot: 'left', visible: false },
];

/** WidgetRegistry.TopButtons：顶栏按键，空配置 = 全部。 */
const TOP_BUTTONS: { id: string; label: string }[] = [
  { id: 'save', label: '存档' },
  { id: 'menu', label: '菜单' },
  { id: 'phone', label: '手机' },
  { id: 'map', label: '地图' },
  { id: 'ai', label: 'AI' },
  { id: 'hide', label: '收起' },
];

/**
 * 菜单的入口行（工具入口·条，DESIGN-ENTRY 第二节）：编号就是行序，
 * 禁用的那一项留在原位，不因为点不动就抽掉。
 */
const MENU_ROWS: { id: string; label: string; to?: string; disabled?: boolean; tone?: 'danger' }[] = [
  { id: 'settings', label: '设置', to: '/settings' },
  { id: 'phone', label: '手机' },
  { id: 'session', label: '本局设定', to: '/newrun?edit=1' },
  { id: 'save', label: '存档管理', to: '/save' },
  { id: 'pet', label: '桌宠模式', to: '/pet' },
  { id: 'title', label: '回标题', to: '/', tone: 'danger' },
];

const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

/** 宿主的错原话就在 message 里，别的形状也认。 */
const textOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '宿主没有说明原因';

function dateLabel(now: Date): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 周${WEEK_CN[now.getDay()]}`;
}

function timeLabel(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

type Live = {
  who: string;
  where: string;
  affection: number | null;
  trust: number | null;
  energy: number | null;
  coins: number | null;
  mood: string;
  sprite: string;
  spriteCount: number;
  /** 读失败的那几条的原话；空串表示这次读是全的。 */
  readError: string;
};

const AFFECTION_LEVELS = ['初识', '熟悉', '亲近', '知心', '相守'];
const levelOf = (points: number) => AFFECTION_LEVELS[Math.min(AFFECTION_LEVELS.length - 1, Math.floor(points / 100))];

/**
 * 读真的：存档列表给「在哪儿」，角色表给「谁、好感、信任、精力、情绪」。
 * 数据变了（宿主推 data.changed）就重读 —— 这就是主窗与手机窗之间的联动。
 */
function useLive(bridge: ScreenProps['bridge']): Live {
  const [live, setLive] = useState<Live>({
    who: '',
    where: '',
    affection: null,
    trust: null,
    energy: null,
    coins: null,
    mood: '',
    sprite: '',
    spriteCount: 0,
    readError: '',
  });

  useEffect(() => {
    let dropped = false;
    const read = async () => {
      const [saves, people, catalog] = await Promise.allSettled([
        bridge.request('saves.list', {}),
        bridge.request('characters.list', {}),
        bridge.request('shop.catalog', {}),
      ]);
      if (dropped) return;
      const slot: SaveRow | null = saves.status === 'fulfilled' ? (saves.value.slots[0] ?? null) : null;
      // 存档里存的是角色 id（SaveManager 写 State.CharacterId）；老档可能落的是名字，两种都认。
      const profile: CharacterRow | null =
        people.status === 'fulfilled'
          ? (people.value.characters.find((c) => c.id === slot?.character) ??
            people.value.characters.find((c) => c.name === slot?.character) ??
            (slot ? null : (people.value.characters[0] ?? null)))
          : null;
      setLive({
        who: profile?.name || slot?.character || '',
        where: slot?.scene || '',
        affection: profile?.affection ?? null,
        trust: profile?.trust ?? null,
        energy: profile?.energy ?? null,
        coins: catalog.status === 'fulfilled' ? catalog.value.coins : null,
        mood: profile?.mood || '',
        sprite: profile?.currentSpriteUrl ?? '',
        spriteCount: profile?.spriteCount ?? 0,
        readError: [
          saves.status === 'rejected' ? `存档列表读不出来：${textOf(saves.reason)}` : '',
          people.status === 'rejected' ? `角色表读不出来：${textOf(people.reason)}` : '',
          catalog.status === 'rejected' ? `钱包读不出来：${textOf(catalog.reason)}` : '',
        ]
          .filter(Boolean)
          .join('；'),
      });
    };
    void read();
    const off = bridge.onEvent('data.changed', () => void read());
    return () => {
      dropped = true;
      off();
    };
  }, [bridge]);

  return live;
}

/** 小地图的「附近」与上下地点键：都从 map.state 的连线真读，读不出来就写读不出来。 */
type Nearby = { name: string; current: string; places: { id: string; name: string }[]; error: string };

function useNearby(bridge: ScreenProps['bridge']): Nearby {
  const [near, setNear] = useState<Nearby>({ name: '', current: '', places: [], error: '' });

  useEffect(() => {
    let dropped = false;
    const read = async () => {
      try {
        const state = await bridge.request('map.state', {});
        if (dropped) return;
        const nameOf = (id: string): string => {
          const owner = state.locations.find((l) => l.id === id || l.scenes.some((sc) => sc.id === id));
          return owner ? owner.name : '';
        };
        const places: { id: string; name: string }[] = [];
        for (const edge of state.edges) {
          const other = edge.a === state.currentSceneId ? edge.b : edge.b === state.currentSceneId ? edge.a : '';
          if (!other || other === state.currentSceneId) continue;
          const name = nameOf(other);
          if (!name || places.some((place) => place.name === name)) continue;
          places.push({ id: other, name });
        }
        setNear({ name: state.name, current: state.currentSceneId, places, error: '' });
      } catch (cause: unknown) {
        if (!dropped) setNear({ name: '', current: '', places: [], error: `地图读不出来：${textOf(cause)}` });
      }
    };
    void read();
    const offData = bridge.onEvent('data.changed', () => void read());
    const offMap = bridge.onEvent('map.changed', () => void read());
    return () => {
      dropped = true;
      offData();
      offMap();
    };
  }, [bridge]);

  return near;
}

/** 读数的两层：数值与单位分开排，单位小一号（DESIGN-ENTRY 第四节）。 */
type Readout = { value: string; unit?: string };

/** WidgetItemVm.Value 的取值口径（RefreshWidgetValues）。 */
function widgetValue(id: string, day: string, clock: string, live: Live): Readout {
  switch (id) {
    case 'clock':
      return { value: clock };
    case 'date':
      return { value: day };
    case 'weather':
      // 宿主只有立绘天气特效（appearance.weatherKind），没有真实天气预报，不编。
      return { value: '—' };
    case 'location':
      return { value: live.where || '—' };
    case 'affection':
      return live.affection === null
        ? { value: '—' }
        : { value: `Lv.${Math.min(5, Math.floor(live.affection / 100) + 1)} · ${levelOf(live.affection)}` };
    case 'trust':
      return live.trust === null ? { value: '—' } : { value: `${live.trust}`, unit: '/100' };
    case 'energy':
      return live.energy === null ? { value: '—' } : { value: `${live.energy}`, unit: '%' };
    case 'balance':
      return live.coins === null ? { value: '—' } : { value: `¤ ${live.coins}` };
    case 'mood':
      return { value: live.mood || '—' };
    default:
      return { value: '' };
  }
}

/** 一个读数：标签在上、数值居中、单位小一号；编号由 .mg__w 的计数器给。 */
function ReadoutCell({ id, title, parts }: { id: string; title: string; parts: Readout }) {
  return (
    <div className="mg__w" data-clock={id === 'clock' ? '' : undefined}>
      <span className="mg__w-title">{title}</span>
      <span className="mg__w-value">
        {parts.value}
        {parts.unit ? <small className="mg__w-unit">{parts.unit}</small> : null}
      </span>
    </div>
  );
}

type ChatMsg = { id: string; mine: boolean; text: string };

export function Main({ bridge, navigate }: ScreenProps) {
  const live = useLive(bridge);
  const near = useNearby(bridge);
  const run = useRun(bridge);
  const openPhone = () => void openInWindow(bridge, '/phone', '手机', { width: 420, height: 860 }, () => navigate('/phone'));
  // 走进另一页场景：寻路与实际行走都在宿主，这里只报「走多远」或它拒绝的原话。
  const goPlace = async (place: { id: string; name: string } | undefined) => {
    if (!place) return;
    setWalking(place.id);
    setWalkNote('');
    try {
      const result = await bridge.request('map.travel', { id: place.id });
      setWalkNote(result.message || `正在走过去：${place.name}，约 ${Math.round(result.seconds)} 秒。`);
    } catch (cause: unknown) {
      setWalkNote(`走不过去：${textOf(cause)}`);
    } finally {
      setWalking(null);
    }
  };
  const now = new Date();
  const day = dateLabel(now);
  const clock = timeLabel(now);

  const [touching, setTouching] = useState<'headpat' | 'hug' | 'kiss' | null>(null);
  const [walking, setWalking] = useState<string | null>(null);
  const [walkNote, setWalkNote] = useState('');
  const [widgets, setWidgets] = useState<WidgetRow[]>(WIDGETS);
  const [buttons, setButtons] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(TOP_BUTTONS.map((b) => [b.id, true])),
  );
  const [chatMode, setChatMode] = useState(false);
  const [hiddenPanels, setHiddenPanels] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [widgetPanel, setWidgetPanel] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftMode, setGiftMode] = useState(true);
  const [minimapOpen, setMinimapOpen] = useState(true);
  const [blackout, setBlackout] = useState(false);
  // 未标定闸门与「后端模式」由标定服务 / 存档模式决定；Web 端拿不到这两份状态，
  // 默认都是源码里的默认值（不拦、不盖）。
  const [calibrationBlocked, setCalibrationBlocked] = useState(false);
  const [backendMode] = useState(false);
  /** 没进存档时，系在存档上的按钮灰着，不让点进去看一页空读数。 */
  const outsideSave = run.known && !run.active;
  /** 顶栏「手机」上的小点：她给你发了消息才会有（没存档就不算，一条都不画）。 */
  const unread = useUnread(bridge, !outsideSave);
  const [input, setInput] = useState('');
  // 对话列表 = chat.history 读回来的存档会话记录；送出去的一句由 chat.send 回给这里。
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [sending, setSending] = useState(false);
  const [sendHint, setSendHint] = useState('');
  // 自定义状态条：按场景 / 楼层由流程规则长出来，这一局没有规则时整排不出现。
  const stateButtons: string[] = [];

  const topWidgets = widgets.filter((w) => w.slot === 'top' && w.visible);
  const leftWidgets = widgets.filter((w) => w.slot === 'left' && w.visible && w.id !== 'brain');
  const last = messages.length > 0 ? messages[messages.length - 1] : null;
  /** 「朗读最后一条回复」只念她说的那句；自己刚发的那条不念。 */
  const lastReply = [...messages].reverse().find((message) => !message.mine) ?? null;
  const voice = useVoice(bridge, 'main');

  // 主界面会话：读存档里的会话记录（最近 80 条一次给完，主界面的记录本来就只留这么多）。
  useEffect(() => {
    let dropped = false;
    void bridge
      .request('chat.history', { shell: 'main', limit: 80 })
      .then(({ messages: rows }) => {
        if (dropped) return;
        setMessages(rows.map((row: ChatRow) => ({ id: row.id, mine: row.mine, text: row.text })));
      })
      .catch((cause: unknown) => {
        if (dropped) return;
        setSendHint(cause instanceof Error ? cause.message : '会话记录没有应答。');
      });
    return () => {
      dropped = true;
    };
  }, [bridge]);

  // 送真的：进聊天引擎跑一轮，回复与自己的那句一起落回列表；失败就把原因写在输入条下面，不假装发出去了。
  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    setSendHint('');
    try {
      const { user, reply } = await bridge.request('chat.send', { shell: 'main', text });
      setMessages((prev) => [
        ...prev,
        { id: user.id, mine: true, text: user.text },
        { id: reply.id, mine: false, text: reply.text },
      ]);
      setInput('');
    } catch (cause) {
      setSendHint(cause instanceof Error ? cause.message : '这句话没有送出去。');
    } finally {
      setSending(false);
    }
  };

  // 摸头 / 拥抱 / 亲吻：落的是好感点数与一条「值得记住」，TA 那句话直接接在对话里。
  const touch = async (kind: 'headpat' | 'hug' | 'kiss') => {
    if (touching) return;
    setTouching(kind);
    setSendHint('');
    try {
      const result = await bridge.request('game.touch', { kind });
      setMessages((prev) => [...prev, { id: `touch-${kind}-${prev.length}`, mine: false, text: result.line }]);
      if (result.refused) setSendHint('');
    } catch (cause) {
      setSendHint(cause instanceof Error ? cause.message : '这一下没落下去。');
    } finally {
      setTouching(null);
    }
  };

  // 语音输入：等一句话再填进输入框，不替用户发送；再按一次停掉正在听的那句。
  const toggleMic = async () => {
    if (voice.listening) {
      await voice.stop();
      return;
    }
    const heard = await voice.listen();
    if (!heard) return;
    setInput((prev) => (prev ? `${prev}${heard}` : heard));
  };

  // Esc 关最上面那一层：礼物箱 → 组件 → 菜单，一次只关一层。
  useEscape(menuOpen || widgetPanel || giftOpen, () => {
    if (giftOpen) setGiftOpen(false);
    else if (widgetPanel) setWidgetPanel(false);
    else setMenuOpen(false);
  });

  const toggleButton = (id: string) => setButtons((prev) => ({ ...prev, [id]: !prev[id] }));

  /** 面板里上下移：在同一栏内与相邻一颗交换。 */
  const move = (id: string, dir: -1 | 1) => {
    setWidgets((prev) => {
      const row = prev.find((w) => w.id === id);
      if (!row) return prev;
      const same = prev.filter((w) => w.slot === row.slot);
      const at = same.indexOf(row);
      const target = same[at + dir];
      if (!target) return prev;
      const next = [...prev];
      const from = next.indexOf(row);
      const to = next.indexOf(target);
      next[from] = target;
      next[to] = row;
      return next;
    });
  };

  const flipSlot = (id: string) => {
    setWidgets((prev) =>
      prev.map((w) => (w.id === id ? { ...w, slot: w.slot === 'top' ? 'left' : 'top' } : w)),
    );
  };

  const setVisible = (id: string, on: boolean) => {
    setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, visible: on } : w)));
  };

  return (
    <div className="mg">
      {hiddenPanels ? null : (
        <Glass as="header" tone="bar" radius={0} className="mg__top">
          <div className="mg__top-widgets">
            {topWidgets.map((w) => (
              <ReadoutCell key={w.id} id={w.id} title={w.title} parts={widgetValue(w.id, day, clock, live)} />
            ))}
          </div>
          <div className="mg__top-actions">
            {TOP_BUTTONS.filter((b) => buttons[b.id]).map((b) => {
              // 存档（QuickSave）与 AI（PickAnswerAi）在后端都没有通路：
              // 灰着比「点得动但什么都不发生」诚实。
              const dead = b.id === 'save' || b.id === 'ai';
              return (
                <button
                  type="button"
                  key={b.id}
                  className="m-btn"
                  disabled={dead}
                  onClick={() => {
                    if (b.id === 'menu') setMenuOpen(true);
                    if (b.id === 'phone') openPhone();
                    if (b.id === 'map') navigate('/map');
                    if (b.id === 'hide') setHiddenPanels(true);
                  }}
                  title={b.id === 'hide' ? '隐藏信息栏与顶部（Esc）' : b.label}
                >
                  {b.label}
                  {b.id === 'phone' && unread.total > 0 ? <i className="m-btn__dot" aria-label="有新消息" /> : null}
                </button>
              );
            })}
            <button
              type="button"
              className="m-btn"
              onClick={() => navigate('/superMonitor')}
              disabled={outsideSave}
              title={outsideSave ? NEED_SAVE : '查看当前存档的超级监测'}
            >
              监测
            </button>
            <button type="button" className="m-btn" onClick={() => setWidgetPanel(true)} title="选择顶栏与左栏显示什么">
              组件
            </button>
          </div>
        </Glass>
      )}

      <div className="mg__body" data-chat={chatMode ? '1' : undefined} data-left={hiddenPanels ? '0' : '1'}>
        {hiddenPanels ? null : (
          <Glass as="aside" tone="bar" radius={0} className="mg__left">
            <span className="mg__left-title">信息</span>
            <div className="mg__left-list">
              {leftWidgets.length === 0 ? (
                <p className="mg__left-empty">
                  还没有显示的信息。打开「组件」，把想看的留在这一栏。
                </p>
              ) : (
                leftWidgets.map((w) => (
                  <ReadoutCell key={w.id} id={w.id} title={w.title} parts={widgetValue(w.id, day, clock, live)} />
                ))
              )}
            </div>
            <button type="button" className="mg__footer-btn" onClick={() => setWidgetPanel(true)}>
              组件
            </button>
          </Glass>
        )}

        <section className="mg__stage">
          <span className="mg__stage-dim" aria-hidden="true" />

          <button
            type="button"
            className="mg__nav mg__nav--prev"
            disabled={near.places.length === 0 || walking !== null}
            aria-label="上一个地点"
            title={near.places.length ? `走到 ${near.places[near.places.length - 1].name}` : near.error || '这里没有连出去的地点'}
            onClick={() => void goPlace(near.places[near.places.length - 1])}
          >
            ◀
          </button>
          <button
            type="button"
            className="mg__nav mg__nav--next"
            disabled={near.places.length === 0 || walking !== null}
            aria-label="下一个地点"
            title={near.places.length ? `走到 ${near.places[0].name}` : near.error || '这里没有连出去的地点'}
            onClick={() => void goPlace(near.places[0])}
          >
            ▶
          </button>

          <div className="mg__corner">
            {minimapOpen ? (
              <Glass as="div" tone="card" radius={16} className="mg__minimap">
                <div className="mg__mm-head">
                  <div>
                    <div className="mg__mm-title">{live.where}</div>
                    <div className="mg__mm-sub">附近</div>
                  </div>
                  <button type="button" className="m-btn m-btn--sm m-btn--ghost" onClick={() => setMinimapOpen(false)}>
                    收起
                  </button>
                </div>
                <div className="mg__mm-canvas" aria-hidden="true" />
                <div className="mg__mm-list">
                  {near.error ? (
                    <span className="mg__mm-empty">{near.error}</span>
                  ) : near.places.length === 0 ? (
                    <span className="mg__mm-empty">这张地图上，这里还没有连出去的地点。</span>
                  ) : (
                    near.places.map((place) => (
                      <button
                        key={place.id}
                        type="button"
                        className="m-btn m-btn--sm"
                        disabled={walking !== null}
                        onClick={() => void goPlace(place)}
                      >
                        {walking === place.id ? `走过去… ${place.name}` : place.name}
                      </button>
                    ))
                  )}
                </div>
                <button type="button" className="m-btn m-btn--sm m-btn--block" onClick={() => navigate('/map')}>
                  打开大地图
                </button>
              </Glass>
            ) : (
              <Glass
                as="button"
                type="button"
                tone="card"
                radius={14}
                className="mg__minimap mg__mm-chip"
                style={{ width: 60, height: 60 }}
                onClick={() => setMinimapOpen(true)}
                aria-label="展开小地图"
              >
                <span className="mg__mm-dot" aria-hidden="true" />
              </Glass>
            )}
          </div>

          {live.sprite ? (
            <img className="mg__sprite" src={live.sprite} alt={live.who} draggable={false} />
          ) : (
            <div className="mg__nosprite">
              <span className="mg__nosprite-mark">{live.who.slice(0, 1) || '·'}</span>
              <span className="mg__nosprite-name">{live.who || '还没有进入存档'}</span>
              <span className="mg__nosprite-note">
                {live.who ? `这个角色还没有立绘（共 ${live.spriteCount} 张）` : '从标题页读一份存档，这里就是你们的那一幕'}
              </span>
              {outsideSave ? (
                <button type="button" className="m-btn m-btn--accent" onClick={() => navigate('/save')}>
                  去读一份存档
                </button>
              ) : null}
            </div>
          )}

          {live.readError ? <p className="mg__send-hint">{live.readError}</p> : null}
          {walkNote ? <p className="mg__send-hint">{walkNote}</p> : null}

          {chatMode ? null : (
            <Glass as="section" tone="bar" radius={20} className="mg__gal">
              <div className="mg__gal-title">
                <span className="mg__gal-chip">{live.who}</span>
                <Segmented
                  label="界面模式"
                  value={chatMode ? 'chat' : 'gal'}
                  options={MODE_OPTIONS}
                  onChange={(next) => setChatMode(next === 'chat')}
                />
                {lastReply ? (
                  <button
                    type="button"
                    className="m-btn m-btn--sm"
                    onClick={() => void voice.speak(lastReply.text)}
                    title="朗读最后一条回复"
                  >
                    朗读
                  </button>
                ) : null}
                <span className="mg__gal-speaker">{last ? (last.mine ? '你' : live.who) : ''}</span>
              </div>
              <div className={`mg__gal-history${last ? '' : ' mg__gal-history--empty'}`}>
                {last ? last.text : '这一局还没有说过话。'}
              </div>
              {sendHint ? <p className="mg__send-hint">{sendHint}</p> : null}
              {voice.canListen || !voice.statusReason ? null : <p className="mg__send-hint">{voice.statusReason}</p>}
              {voice.note ? <p className="mg__send-hint">{voice.note}</p> : null}
              <div className="mg__input">
                <input
                  value={input}
                  placeholder="输入你想说的话..."
                  aria-label="输入你想说的话"
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void send();
                  }}
                />
                <button type="button" className="m-ibtn" onClick={() => setGiftOpen(true)}>
                  礼物
                </button>
                <button
                  type="button"
                  className="m-ibtn"
                  onClick={() => void toggleMic()}
                  disabled={!voice.canListen}
                  aria-pressed={voice.listening}
                  title={voice.canListen ? (voice.listening ? '停止听' : '语音输入') : voice.statusReason}
                >
                  {voice.listening ? '停止' : '语音'}
                </button>
                <button
                  type="button"
                  className="mg__send"
                  onClick={() => void send()}
                  disabled={sending}
                  aria-busy={sending || undefined}
                >
                  {sending ? '发送中…' : '发送'}
                </button>
              </div>
            </Glass>
          )}

          {blackout ? (
            <div className="mg__blackout">
              <div className="mg__blackout-inner">
                <p>（黑屏）</p>
                <button type="button" className="m-btn" onClick={() => setBlackout(false)}>
                  退出黑屏
                </button>
              </div>
            </div>
          ) : null}

          {hiddenPanels ? (
            <button type="button" className="m-btn m-btn--sm mg__unhide" onClick={() => setHiddenPanels(false)} title="恢复信息栏与顶部（Esc）">
              展开界面
            </button>
          ) : null}
        </section>

        {chatMode ? (
          <Glass as="aside" tone="card" radius={0} className="mg__chat">
            <div className="mg__chat-head">
              {stateButtons.length > 0 ? (
                <div className="mg__state-row">
                  {stateButtons.map((label) => (
                    <button type="button" className="m-btn m-btn--sm" key={label}>
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mg__quick">
                <button type="button" className="m-btn" onClick={() => void touch('headpat')} disabled={touching !== null}>
                  {touching === 'headpat' ? '摸摸头…' : '摸摸头'}
                </button>
                <button type="button" className="m-btn" onClick={() => void touch('hug')} disabled={touching !== null}>
                  {touching === 'hug' ? '抱抱…' : '抱抱'}
                </button>
                <button
                  type="button"
                  className="m-btn"
                  onClick={() => void touch('kiss')}
                  disabled={touching !== null}
                  title={live.affection !== null && live.affection < 400 ? '好感 40% 以上才会接住这一个' : undefined}
                >
                  {touching === 'kiss' ? '亲吻…' : '亲吻'}
                </button>
                {lastReply ? (
                  <button
                    type="button"
                    className="m-btn"
                    onClick={() => void voice.speak(lastReply.text)}
                    title="朗读最后一条回复"
                  >
                    朗读
                  </button>
                ) : null}
                <Segmented
                  label="界面模式"
                  value={chatMode ? 'chat' : 'gal'}
                  options={MODE_OPTIONS}
                  onChange={(next) => setChatMode(next === 'chat')}
                />
              </div>
            </div>
            <div className="mg__chat-list">
              {messages.length === 0 ? (
                <p className="mg__chat-empty">还没有对话。</p>
              ) : (
                messages.map((m) => (
                  <div className={`mg__bubble mg__bubble--${m.mine ? 'mine' : 'theirs'}`} key={m.id}>
                    {m.text}
                  </div>
                ))
              )}
            </div>
            <div className="mg__input">
              <input
                value={input}
                placeholder="输入..."
                aria-label="输入消息"
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void send();
                }}
              />
              <button type="button" className="m-ibtn" onClick={() => setGiftOpen(true)}>
                礼物
              </button>
              <button
                type="button"
                className="m-ibtn"
                onClick={() => void toggleMic()}
                disabled={!voice.canListen}
                aria-pressed={voice.listening}
                title={voice.canListen ? (voice.listening ? '停止听' : '语音输入') : voice.statusReason}
              >
                {voice.listening ? '停止' : '语音'}
              </button>
              <button
                type="button"
                className="mg__send"
                onClick={() => void send()}
                disabled={sending}
                aria-busy={sending || undefined}
              >
                {sending ? '发送中…' : '发送'}
              </button>
            </div>
            {sendHint ? <p className="mg__send-hint">{sendHint}</p> : null}
            {voice.canListen || !voice.statusReason ? null : <p className="mg__send-hint">{voice.statusReason}</p>}
            {voice.note ? <p className="mg__send-hint">{voice.note}</p> : null}
          </Glass>
        ) : null}
      </div>

      {menuOpen ? (
        <div className="mg__overlay" onClick={() => setMenuOpen(false)}>
          <Glass as="div" tone="card" radius={16} className="mg__dialog mg__dialog--menu" onClick={(event: MouseEvent) => event.stopPropagation()}>
            <h2 className="mg__menu-title">菜单</h2>
            <nav className="mg__menu">
              {MENU_ROWS.map((row, index) => (
                <button
                  key={row.label}
                  type="button"
                  className="mg__mrow"
                  data-tone={row.tone}
                  disabled={row.disabled}
                  onClick={() => {
                    setMenuOpen(false);
                    if (row.to) navigate(row.to);
                    if (row.id === 'phone') openPhone();
                  }}
                >
                  <span className="mg__mrow-num">{String(index + 1).padStart(2, '0')}</span>
                  <span className="mg__mrow-label">{row.label}</span>
                  <span className="mg__mrow-chev" aria-hidden="true">
                    ›
                  </span>
                </button>
              ))}
            </nav>
            <button type="button" className="mg__mclose" onClick={() => setMenuOpen(false)}>
              关闭
            </button>
          </Glass>
        </div>
      ) : null}

      {widgetPanel ? (
        <div className="mg__overlay" onClick={() => setWidgetPanel(false)}>
          <Glass
            as="div"
            tone="card"
            radius={18}
            className="mg__dialog"
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <div className="mg__dlg-head">
              <div>
                <h2 className="mg__dlg-title">组件</h2>
                <p className="mg__dlg-note">想看的留在栏上，暂时不看的收起来；改动只留在这个页面，关掉窗口就回到默认。</p>
              </div>
              <button type="button" className="m-btn m-btn--sm" onClick={() => setWidgetPanel(false)}>
                关闭
              </button>
            </div>

            <span className="mg__hint">顶栏按钮</span>
            <div className="mg__chips">
              {TOP_BUTTONS.map((b) => (
                <button
                  type="button"
                  key={b.id}
                  className="m-btn m-btn--sm"
                  aria-pressed={buttons[b.id]}
                  onClick={() => toggleButton(b.id)}
                >
                  {b.label}
                </button>
              ))}
            </div>

            <div className="mg__wcols">
              {(['top', 'left'] as Slot[]).map((slot) => (
                <div className="mg__wcol" key={slot}>
                  <span className="mg__wcol-title">{slot === 'top' ? '顶栏' : '左栏'}</span>
                  <div className="mg__wscroll">
                    {widgets
                      .filter((w) => w.slot === slot)
                      .map((w) => (
                        <div className="mg__wrow" key={w.id}>
                          <label>
                            <span className="mg__wrow-title">{w.title}</span>
                            <GlassSwitch
                              label={w.title}
                              checked={w.visible}
                              onChange={(on) => setVisible(w.id, on)}
                            />
                          </label>
                          <span className="mg__wrow-desc">{w.desc}</span>
                          <div className="mg__wrow-acts">
                            <button type="button" className="m-btn m-btn--square" onClick={() => move(w.id, -1)} title="上移">
                              ↑
                            </button>
                            <button type="button" className="m-btn m-btn--square" onClick={() => move(w.id, 1)} title="下移">
                              ↓
                            </button>
                            <button type="button" className="m-btn m-btn--xs" onClick={() => flipSlot(w.id)}>
                              {w.slot === 'top' ? '移到左栏' : '移到顶栏'}
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              ))}
            </div>
            <span className="mg__hint">窄屏顶栏只排前三个顶栏组件，其余仍在面板里随时调。</span>
          </Glass>
        </div>
      ) : null}

      {giftOpen ? (
        <div className="mg__overlay" onClick={() => setGiftOpen(false)}>
          <Glass
            as="div"
            tone="card"
            radius={18}
            className="mg__dialog mg__dialog--gift"
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <h2 className="mg__dlg-title" style={{ textAlign: 'center' }}>
              礼物箱{' '}
            </h2>
            <p className="mg__dlg-note" style={{ textAlign: 'center' }}>
              点一下送出心意，TA 会收下并回应
            </p>
            <div className="mg__gift-tabs">
              <button
                type="button"
                className={`m-btn${giftMode ? ' m-btn--accent' : ''}`}
                onClick={() => setGiftMode(true)}
              >
                {' '}
                送礼
              </button>
              <button
                type="button"
                className={`m-btn${giftMode ? '' : ' m-btn--accent'}`}
                onClick={() => setGiftMode(false)}
              >
                使用
              </button>
            </div>
            <div className="mg__gift-body">
              <span>还没有已购商品，先去商店逛逛吧～</span>
            </div>
            <button
              type="button"
              className="m-btn m-btn--block m-btn--accent"
              onClick={() => {
                setGiftOpen(false);
                navigate('/shop');
              }}
            >
              去商店
            </button>
            <button type="button" className="m-btn m-btn--block m-btn--ghost" onClick={() => setGiftOpen(false)}>
              关闭
            </button>
          </Glass>
        </div>
      ) : null}

      {calibrationBlocked ? (
        <div className="mg__overlay">
          <Glass as="div" tone="card" radius={18} className="mg__dialog mg__dialog--menu" style={{ width: 'min(520px, 100%)' }}>
            <h2 className="mg__calib-title">这张背景还没有标定</h2>
            <p className="mg__calib-body">
              标定确定两件事：角色能站在哪里（落脚点），以及近处远处该怎么缩放（缩放标定）。
            </p>
            <button
              type="button"
              className="m-btn m-btn--block m-btn--accent"
              onClick={() => {
                setCalibrationBlocked(false);
                navigate('/SceneCalibrationPage');
              }}
            >
              现在去标定
            </button>
            <button
              type="button"
              className="m-btn m-btn--block"
              disabled
              title="还没有「把这张背景换成纯色」的写法：这条要等后端给方法"
            >
              移除这张背景（改用纯色）
            </button>
            <button
              type="button"
              className="m-btn m-btn--block m-btn--ghost"
              onClick={() => setCalibrationBlocked(false)}
            >
              暂时用居中显示继续
            </button>
          </Glass>
        </div>
      ) : null}

      {backendMode ? (
        <div className="mg__backend">
          <div className="mg__backend-inner">
            <h2>我的世界主战场</h2>
            <p>
              Galgame 界面已关闭。WAB 现在只作为我的世界的 AI 与通讯后端运行；你在 WAB 或假微信里说的话、下的命令，游戏里的女仆依然会响应。
            </p>
            <button type="button" className="m-btn" onClick={openPhone}>
              打开手机
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

