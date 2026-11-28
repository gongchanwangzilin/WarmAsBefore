import { DEFAULT_APPEARANCE, DEFAULT_SETTINGS } from '../lib/defaults';
import { SOLID_SWATCHES } from '../lib/appearance';
import { MOCK_TOKENS } from './tokens';
import type {
  Appearance,
  ErrorBody,
  Params,
  RequestEnvelope,
  ResponseEnvelope,
  SaveSummary,
  SettingsValues,
} from './protocol';

/**
 * 内存里的假后端。浏览器没有 WebView2 也没有 Android 注入时，
 * client 会回落到这里，于是同一份前端能在 Chrome 里独立跑。
 *
 * 故障开关只影响「页面级」请求（settings.get / appearance.get / *.set），
 * ui.tokens 永远成功 —— 令牌拿不到的话整个页面连颜色都没有，那是启动失败，不是页面状态。
 */

export type MockLatency = 0 | 320 | 1200;
export type MockFailure = 'none' | 'load' | 'write';
export type MockFaults = {
  latency: MockLatency;
  failure: MockFailure;
  /** 让后端「什么都没注册」：values/appearance 返回 null，页面走空状态 */
  empty: boolean;
};

const mockFaults: MockFaults = { latency: 0, failure: 'none', empty: false };

const KNOWN_ROUTES = new Set(['/', '/settings', '/settings/appearance']);

/** 假后端没有存档表：标题页那张「上次的存档」卡只摆时间与时长，角色与场景留空。 */
const SAMPLE_SAVE: SaveSummary = {
  character: '',
  scene: '',
  savedAt: '2026-11-26T22:41:00+08:00',
  minutes: 147,
};

const store: { appearance: Appearance; values: SettingsValues; save: SaveSummary; preset: string } = {
  appearance: structuredClone(DEFAULT_APPEARANCE),
  values: structuredClone(DEFAULT_SETTINGS),
  save: SAMPLE_SAVE,
  preset: 'ochre',
};

/**
 * 五套预设配色（与 C# 的 DesignSystem/Theme/PalettePresets.cs 同一批种子）。
 * 两颗预览色是真机上 palette.swatches 现算出来的值 —— 浏览器这边没有 Lock()，
 * 所以 palette.set 只换选中态，整屏配色仍按 MOCK_TOKENS 那一份：不假装重算了一整套。
 */
const MOCK_PRESETS = [
  { id: 'ochre', name: '赭石', note: '暖赭印在纸白上', accent: '#d48f5e', surface: '#32302c' },
  { id: 'slate', name: '墨青', note: '青灰底压一点砖红', accent: '#72aac0', surface: '#2b2d2f' },
  { id: 'sakura', name: '樱灰', note: '淡樱挨着石墨', accent: '#964a5e', surface: '#fdfdfe' },
  { id: 'moss', name: '苔绿', note: '苔绿长在暖砂上', accent: '#4c793c', surface: '#fdfcf9' },
  { id: 'amber', name: '夜珀', note: '最暗处一点琥珀', accent: '#d4ad5e', surface: '#2c2a29' },
];

const ok = (id: number, result: unknown): ResponseEnvelope =>
  ({ id, ok: true, result }) as ResponseEnvelope;

const fail = (id: number, error: ErrorBody): ResponseEnvelope => ({ id, ok: false, error });

function editSettings(edit: Params<'settings.set'>): void {
  switch (edit.key) {
    case 'text.scale':
      store.values.text = { scale: edit.value };
      break;
    case 'story.autoSave':
      store.values.story = { autoSave: edit.value };
      break;
    case 'language.locale':
      store.values.language = { locale: edit.value };
      break;
  }
}

/** 假商店：几件真实种子商品，货架与账本都是内存里的，页面在浏览器里也有得看。 */
const MOCK_SHOP = {
  coins: 520,
  syncRepo: '',
  items: [
    { id: 'drink-pearl', name: '招牌珍珠奶茶', category: '饮品', desc: '经典黑糖珍珠，暖心暖胃', price: 16, ticket: false, owned: 0, merchant: '茶语茶馆', emoji: '🧋' },
    { id: 'drink-coconut', name: '生椰拿铁', category: '饮品', desc: '椰香浓郁，咖啡醇厚', price: 24, ticket: false, owned: 0, merchant: '茶语茶馆', emoji: '☕' },
    { id: 'sweet-strawberry', name: '草莓蛋糕', category: '甜品', desc: '草莓口味的蛋糕，甜度刚好', price: 28, ticket: false, owned: 0, merchant: '甜屋', emoji: '🍰' },
    { id: 'gift-rose', name: '玫瑰花束', category: '礼品', desc: '11朵红玫瑰，表白必备', price: 99, ticket: false, owned: 0, merchant: '花间集', emoji: '🌹' },
    { id: 'ticket-park', name: '游乐园门票', category: '场景券', desc: '解锁【游乐园】场景，旋转木马、过山车', price: 168, ticket: true, owned: 0, merchant: '美了么', emoji: '🎡' },
  ],
};

/** 假后端没有云存档：列表回一句实情，页面就不会假装「已经同步过」。 */
const MOCK_CLOUD = {
  ok: false,
  message: '浏览器里的假后端没有云存档：云同步只在应用里可用。',
  deviceName: '这台电脑',
  lastSyncUtc: '',
  saves: [] as { key: string }[],
};

const MOCK_RUN = {
  active: false,
  saveId: '',
  character: '',
  worldId: '',
  worldName: '',
  persona: '',
};

/** 假地图：两个地点、四页场景，坐标是画布单位，用来验卡片与连线。 */
const MOCK_MAP = {
  name: '温暖地图',
  currentSceneId: 'sc-study',
  startSceneId: 'sc-study',
  metersPerUnit: 0.5,
  locations: [
    {
      id: 'loc-home',
      name: '家',
      parentId: '',
      note: '你们两个人住的地方',
      x: 0,
      y: 0,
      scenes: [
        { id: 'sc-study', name: '书房', note: '灯下补书', background: '', backgroundColor: '#2C1810', x: 40, y: 40 },
        { id: 'sc-kitchen', name: '厨房', note: '夜里煮面', background: '', backgroundColor: '#241A14', x: 240, y: 40 },
      ],
    },
    {
      id: 'loc-town',
      name: '镇上',
      parentId: '',
      note: '',
      x: 0,
      y: 0,
      scenes: [
        { id: 'sc-river', name: '河边', note: '晚风', background: '', backgroundColor: '#16202A', x: 40, y: 200 },
        { id: 'sc-cafe', name: '咖啡馆', note: '靠窗那张桌', background: '', backgroundColor: '#231E18', x: 240, y: 200 },
      ],
    },
  ],
  edges: [
    { id: 'e1', a: 'sc-study', b: 'sc-kitchen', kind: 'line', note: '' },
    { id: 'e2', a: 'sc-study', b: 'sc-river', kind: 'line', note: '' },
    { id: 'e3', a: 'sc-river', b: 'sc-cafe', kind: 'line', note: '' },
  ],
  transits: [] as { id: string; x: number; y: number }[],
};

const handlers = {
  'ui.tokens': () => ({ tokens: MOCK_TOKENS, theme: 'light' as const }),
  'palette.swatches': () => ({
    presets: MOCK_PRESETS,
    swatches: SOLID_SWATCHES.map((swatch) => ({ hex: swatch.hex, name: swatch.name })),
  }),
  'palette.get': () => ({ preset: store.preset }),
  'palette.set': (params: Params<'palette.set'>) => {
    const preset = MOCK_PRESETS.find((row) => row.id === params.id);
    if (!preset) {
      throw { code: 'E_BAD_PARAMS' as const, message: `没有这套配色：${params.id}。` };
    }
    store.preset = preset.id;
    return { id: preset.id, name: preset.name, note: preset.note, tokens: MOCK_TOKENS };
  },
  'settings.get': () => ({
    values: mockFaults.empty ? null : store.values,
    save: mockFaults.empty ? null : store.save,
  }),
  'settings.set': (params: Params<'settings.set'>) => {
    editSettings(params);
    return { values: store.values };
  },
  'appearance.get': () => ({ appearance: mockFaults.empty ? null : store.appearance }),
  'appearance.set': (params: Params<'appearance.set'>) => {
    if (!Number.isFinite(params.appearance.alpha)) {
      throw { code: 'E_BAD_PARAMS', message: '玻璃透明度不是数字。' } satisfies ErrorBody;
    }
    store.appearance = structuredClone(params.appearance);
    return { appearance: store.appearance };
  },
  'app.quit': () => ({ quitting: false }),
  'pet.sfx': (params: Params<'pet.sfx'>) => ({ played: false, category: params.category }),
  'app.openUrl': () => ({ opened: false }),
  'import.zip': () => ({ ok: false, cancelled: true, kind: '', message: '浏览器里的假后端不能选文件。' }),
  'save.backup': () => ({ ok: false, cancelled: true, count: 0, message: '浏览器里的假后端不能选目录。' }),
  'cloud.sync': () => ({ ok: false, message: '浏览器里的假后端没有云存档。' }),

  'map.state': () => ({
    ...MOCK_MAP,
    locations: MOCK_MAP.locations.map((loc) => ({ ...loc, scenes: loc.scenes.map((sc) => ({ ...sc })) })),
    edges: MOCK_MAP.edges.map((e) => ({ ...e })),
  }),
  'map.travel': (params: Params<'map.travel'>) => {
    const all = MOCK_MAP.locations.flatMap((loc) => loc.scenes);
    const hit = all.find((sc) => sc.id === params.id);
    if (!hit) throw { code: 'E_BAD_PARAMS' as const, message: '地图上没有这一页。' };
    MOCK_MAP.currentSceneId = hit.id;
    return { ok: true, route: [hit.id], seconds: 6 };
  },
  'shop.catalog': () => ({
    coins: MOCK_SHOP.coins,
    wallet: '亲密币 ' + MOCK_SHOP.coins,
    record: '小游戏战绩：0 胜 0 负',
    syncRepo: MOCK_SHOP.syncRepo,
    items: MOCK_SHOP.items,
  }),
  'shop.buy': () => ({ ok: false, message: '浏览器里的假后端只演示，不真的买东西。', coins: MOCK_SHOP.coins, owned: 0 }),
  'shop.gift': () => ({ ok: false, message: '浏览器里的假后端只演示，不真的送礼。', coins: MOCK_SHOP.coins, owned: 0 }),
  'shop.use': () => ({ ok: false, message: '浏览器里的假后端只演示，不真的使用。', coins: MOCK_SHOP.coins, owned: 0 }),
  'shop.generate': () => ({ ok: false, message: '浏览器里的假后端没有 AI 选品。', coins: MOCK_SHOP.coins }),
  'shop.sync': (params: Params<'shop.sync'>) => ({
    ok: false,
    repo: params.repo ?? '',
    message: '浏览器里的假后端没有 GitHub 同步。',
  }),
  'cloud.list': () => ({ ...MOCK_CLOUD }),
  'cloud.pull': () => ({ ok: false, message: '浏览器里的假后端没有云存档。' }),
  'run.settings.get': () => ({ ...MOCK_RUN }),
  'run.settings.update': () => {
    throw { code: 'E_REJECTED' as const, message: '还没有进入任何一局，改不了本局设定。' };
  },
  'nav.open': (params: Params<'nav.open'>) => ({ accepted: KNOWN_ROUTES.has(params.route) }),
  'nav.back': () => ({ accepted: true }),
  // 浏览器里只有一扇窗：手机页的格子本来就只能在页内翻，照实说没有主窗，页脚那句才读得懂。
  'nav.openMain': (params: Params<'nav.openMain'>) => ({ ok: false, route: params.route, reason: '浏览器里的假后端没有主窗口' }),
  // 假后端没有麦克风也没有朗读引擎：照实说不能听，按钮就停在禁用态，而不是假装录了一段。
  'voice.status': () => ({
    sttEnabled: true,
    sttEngine: 'system',
    ttsEnabled: true,
    ttsEngine: 'system',
    canListen: false,
    note: '浏览器里的假后端没有录音通道',
  }),
  'voice.listen': () => {
    throw { code: 'E_UNAVAILABLE', message: '浏览器里的假后端没有录音通道' } satisfies ErrorBody;
  },
  'voice.cancel': () => ({ stopped: true }),
  'voice.speak': () => {
    throw { code: 'E_UNAVAILABLE', message: '浏览器里的假后端没有朗读引擎' } satisfies ErrorBody;
  },
};

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

export async function mockHandle(raw: string): Promise<string> {
  let req: RequestEnvelope;
  try {
    req = JSON.parse(raw) as RequestEnvelope;
  } catch {
    return JSON.stringify(fail(0, { code: 'E_BAD_PARAMS', message: '请求不是合法 JSON。' }));
  }

  await sleep(mockFaults.latency + 140);

  const isLoad = req.method === 'settings.get' || req.method === 'appearance.get';
  const isWrite = req.method === 'settings.set' || req.method === 'appearance.set';

  if (mockFaults.failure === 'load' && isLoad) {
    return JSON.stringify(
      fail(req.id, {
        code: 'E_BACKEND',
        message: '本地服务没有应答。',
        detail: 'mock: failure=load',
      }),
    );
  }
  if (mockFaults.failure === 'write' && isWrite) {
    return JSON.stringify(
      fail(req.id, {
        code: 'E_BACKEND',
        message: '保存没有写进去。',
        detail: 'mock: failure=write',
      }),
    );
  }

  try {
    const handler = handlers[req.method as keyof typeof handlers];
    if (!handler) {
      return JSON.stringify(
        fail(req.id, { code: 'E_UNKNOWN_METHOD', message: `没有这个方法：${req.method}` }),
      );
    }
    const result = (handler as (params: unknown) => unknown)(req.params);
    return JSON.stringify(ok(req.id, result));
  } catch (error) {
    const body =
      typeof error === 'object' && error !== null && 'code' in error
        ? (error as ErrorBody)
        : { code: 'E_BACKEND' as const, message: '假后端自己抛了一手。' };
    return JSON.stringify(fail(req.id, body));
  }
}
