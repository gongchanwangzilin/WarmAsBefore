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

/** 假展示案：一条示例，编辑页在浏览器里也能保存到内存。 */
const MOCK_SHOWCASE = {
  id: 'sh-demo',
  name: '雨夜的第一次谈心',
  description: '',
  characterId: '',
  characterName: '沈砚',
  backgroundPath: '',
  updatedAt: new Date('2026-11-26T21:00:00Z').toISOString(),
  steps: [
    { type: 'dialogue', speaker: 'character', text: '你回来啦。伞放门口，别把水带进来。', cgPath: '' },
    { type: 'dialogue', speaker: 'user', text: '嗯。今天有点冷。', cgPath: '' },
  ],
};

/** 假记忆库：三条真实感的条目，让记忆页在浏览器里也有东西可看、可钉核心。 */
const MOCK_MEMORY = [
  { id: 'm1', text: '那天下雨，你把伞往我这边偏了一路。', kind: 'Event', core: true, trauma: false, importance: 0.86, recallCount: 3, tags: ['雨天', '我们'], createdAt: '2026-11-20T10:00:00Z' },
  { id: 'm2', text: '你说过喜欢桂花味的东西。', kind: 'Event', core: false, trauma: false, importance: 0.55, recallCount: 1, tags: ['喜好'], createdAt: '2026-11-22T09:00:00Z' },
  { id: 'm3', text: '第一次一起煮面，盐放多了。', kind: 'Event', core: false, trauma: false, importance: 0.62, recallCount: 2, tags: ['厨房'], createdAt: '2026-11-24T21:00:00Z' },
];

/** 假关系网：两片（「雨天」与「厨房」），坐标已经摊在 900×600 的画布上。 */
const MOCK_GRAPH = {
  nodes: [
    { id: 'w:雨天', label: '雨天', kind: 'Word', kindText: '词', net: '雨天', x: 250, y: 200, depth: 0, salience: 0.62, source: 'auto' },
    { id: 'p:你', label: '你', kind: 'Person', kindText: '人', net: '雨天', x: 400, y: 150, depth: 1, salience: 0.9, source: 'auto' },
    { id: 'm1', label: '那天下雨，你把伞往我这边偏了一路。', kind: 'Memory', kindText: '记得的事', net: '雨天', x: 360, y: 320, depth: 1, salience: 0.7, source: 'auto' },
    { id: 't:伞', label: '伞', kind: 'Thing', kindText: '东西', net: '雨天', x: 180, y: 330, depth: 2, salience: 0.4, source: 'auto' },
    { id: 'w:厨房', label: '厨房', kind: 'Place', kindText: '地点', net: '厨房', x: 680, y: 300, depth: 0, salience: 0.5, source: 'auto' },
    { id: 'm3', label: '第一次一起煮面，盐放多了。', kind: 'Memory', kindText: '记得的事', net: '厨房', x: 760, y: 420, depth: 1, salience: 0.55, source: 'auto' },
    { id: 'e:抱歉', label: '抱歉', kind: 'Emotion', kindText: '情绪', net: '厨房', x: 640, y: 460, depth: 2, salience: 0.35, source: 'human' },
  ],
  edges: [
    { from: 'w:雨天', to: 'p:你', kind: 'Associated', kindText: '联系', weight: 8.4, source: 'auto' },
    { from: 'w:雨天', to: 'm1', kind: 'Associated', kindText: '联系', weight: 6.1, source: 'auto' },
    { from: 'w:雨天', to: 't:伞', kind: 'Spatial', kindText: '在一处', weight: 4.2, source: 'auto' },
    { from: 'w:厨房', to: 'm3', kind: 'Associated', kindText: '联系', weight: 5.3, source: 'auto' },
    { from: 'm3', to: 'e:抱歉', kind: 'Emotional', kindText: '连着情绪', weight: 3.1, source: 'human' },
    { from: 'm1', to: 'w:厨房', kind: 'Temporal', kindText: '先后', weight: 0.9, source: 'auto' },
  ],
  nets: [
    { id: 'n1', name: '雨天', x: 300, y: 260, radius: 170, count: 4, dominant: '词', isLoose: false },
    { id: 'n2', name: '厨房', x: 700, y: 380, radius: 140, count: 3, dominant: '地点', isLoose: false },
  ],
};

/** 假角色库：一个人，够让记忆 / 关系网 / 名册这些「以角色为主语」的页有主语。 */
const MOCK_CHARACTERS = [
  {
    id: 'demo',
    name: '沈砚',
    nickname: '小砚',
    gender: '女',
    age: 24,
    catchphrase: '你回来啦。',
    avatar: '',
    avatarUrl: '',
    spriteCount: 0,
    outfits: [] as string[],
    currentSpriteUrl: '',
    affection: 620,
    trust: 540,
    energy: 78,
    security: 640,
    mood: '平静',
  },
];

/** 假后端的厂商表：内存里的，接一家 / 停一家 / 删一家都能在浏览器里走完整条路。 */
type MockProvider = {
  id: string;
  name: string;
  endpoint: string;
  enabled: boolean;
  keyCount: number;
  models: { model: string; label: string; enabled: boolean; contextWindow: number; tools: boolean; json: boolean; vision: boolean }[];
};

const MOCK_PROVIDERS: MockProvider[] = [];

/** 假后端里只有一部演示用的小说，用来验平行宇宙那一页的版式。 */
const MOCK_NOVELS = [
  {
    id: 'novel-demo',
    title: '桂花巷的第六年',
    summary: '一九九八年的秋天，你们在巷口那棵桂花树下第一次说话。',
    characters: ['沈砚', '你'],
    branches: 1,
    importedAt: '2026-11-20T09:00:00.000Z',
  },
];

/** 预览用的剧本：一份小说被拆成两节，各有选项。真宿主里这些来自 PlotBranch。 */
const MOCK_NOVEL_SCRIPT: Record<string, { narration: string; options: string[] }[]> = {
  'novel-demo': [
    {
      narration: '桂花巷的第六年，秋天。她站在巷口那棵树下，手里提着两袋刚买的橘子。',
      options: ['上前帮她提一袋', '站在原地看着她'],
    },
    {
      narration: '她笑了一下，把其中一袋塞进你怀里：「正好，帮我提回去。」',
      options: ['问她这六年过得怎么样'],
    },
  ],
};

/** 与宿主 NovelPlaybook.Similarity 同一套规则：去标点后按二元组重合算，比例到 0.34 才算命中。 */
function mockSimilarity(a: string, b: string): number {
  const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const grams = (text: string) => {
    const out: string[] = [];
    if (text.length === 1) return [text];
    for (let i = 0; i + 1 < text.length; i++) out.push(text.slice(i, i + 2));
    return out;
  };
  const left = grams(norm(a));
  const right = grams(norm(b));
  if (left.length === 0 || right.length === 0) return 0;
  const pool = new Map<string, number>();
  for (const g of right) pool.set(g, (pool.get(g) ?? 0) + 1);
  let shared = 0;
  for (const g of left) {
    const n = pool.get(g) ?? 0;
    if (n > 0) {
      shared += 1;
      pool.set(g, n - 1);
    }
  }
  return shared / Math.max(left.length, right.length);
}

function mockNode(id: string, index: number) {
  const script = MOCK_NOVEL_SCRIPT[id] ?? MOCK_NOVEL_SCRIPT['novel-demo'];
  const at = Math.min(Math.max(index, 0), script.length - 1);
  return {
    index: at,
    total: script.length,
    narration: script[at].narration,
    options: script[at].options,
    ended: at >= script.length - 1,
    anchor: '',
  };
}

/** 假棋局：15×15 五子棋，玩家 ● 与假 AI ○。这里只是让浏览器预览走得动，胜负判定也照五连算。 */
const MOCK_BOARD: string[][] = Array.from({ length: 15 }, () => Array.from({ length: 15 }, () => ''));

function mockBoardView() {
  return {
    rows: 15,
    cols: 15,
    cells: MOCK_BOARD.map((row) => row.slice()),
    playerTurn: true,
    over: mockGameOver,
    winner: mockWinner,
    moveCount: MOCK_BOARD.flat().filter(Boolean).length,
    log: '',
  };
}

let mockGameOver = false;
let mockWinner = '';

function mockFive(r: number, c: number, mark: string): boolean {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  return dirs.some(([dr, dc]) => {
    let count = 1;
    for (const sign of [1, -1]) {
      let rr = r + dr * sign;
      let cc = c + dc * sign;
      while (rr >= 0 && rr < 15 && cc >= 0 && cc < 15 && MOCK_BOARD[rr][cc] === mark) {
        count += 1;
        rr += dr * sign;
        cc += dc * sign;
      }
    }
    return count >= 5;
  });
}

/** 假登记表：一台装好的向量模型，用来验列表与删除。 */
const MOCK_MODELS = [
  {
    id: 'md-demo',
    name: 'bge-small-zh',
    kind: 'Embedding',
    source: 'https://example.invalid/bge-small-zh.onnx',
    installPath: 'C:/models/bge-small-zh',
    status: 'Installed',
    lastError: '',
    bytes: 104857600,
    addedAt: '2026-11-18T10:00:00.000Z',
  },
];

/** 假场景库：一条，引用假地图里的书房，用来验「引用地图场景」与「变换规则」。 */
const MOCK_SCENELIB = [
  {
    id: 'sl-demo',
    name: '书房夜读',
    note: '灯下补书',
    mapSceneRef: 'sc-study',
    aiRules: '深夜自动把灯光调暗。',
    modes: [
      {
        id: 'sm-night',
        name: '夜灯',
        lighting: 'dim',
        timeRanges: ['22:00-06:00'],
        backgroundUrl: '',
        bgm: '',
        bgmName: '',
      },
    ],
  },
];

/** 假世界书：一份，用来验列表与编辑器的版式。 */
const MOCK_WORLDS: {
  id: string;
  title: string;
  description: string;
  userDescription: string;
  mode: string;
  coverImageUrl: string;
  aiPolished: boolean;
  createdAt: string;
  characters: { name: string; gender: string; personality: string; description: string; spriteUrl: string }[];
}[] = [
  {
    id: 'w-demo',
    title: '雨夜旧城',
    description: '只在雨夜出现的旧城：路灯是暖黄的，街角有一家开到天亮的糖水铺。',
    userDescription: '一座只在雨夜出现的旧城。',
    mode: 'TextOnly',
    coverImageUrl: '',
    aiPolished: false,
    createdAt: '2026-11-20T09:00:00.000Z',
    characters: [
      { name: '沈砚', gender: '女', personality: '安静，记仇也记好', description: '糖水铺的常客，总在同一个位置坐到天亮。', spriteUrl: '' },
    ],
  },
];

/** 假存档：一份，主角是上面那位，地点取假地图里的书房，主界面的读数就都有来源。 */
const MOCK_SAVES = [
  {
    id: 'demo-save',
    label: '在一起的第二天',
    character: 'demo',
    scene: '书房',
    savedAt: '2026-11-26T14:41:00.000Z',
    minutes: 147,
    world: '温暖世界',
    branch: '主线',
    historyNote: '',
  },
];

const handlers = {
  'characters.list': () => ({ characters: MOCK_CHARACTERS.map((row) => ({ ...row })) }),
  'saves.list': () => ({ slots: MOCK_SAVES.map((row) => ({ ...row })) }),
  'novels.list': () => ({ novels: MOCK_NOVELS.map((row) => ({ ...row, characters: [...row.characters] })) }),
  'ai.providers': () => ({
    providers: MOCK_PROVIDERS.map((row) => ({ ...row, models: row.models.map((m) => ({ ...m })) })),
  }),
  'ai.provider.add': (params: Params<'ai.provider.add'>) => {
    if (!params.url.trim()) throw { code: 'E_BAD_PARAMS' as const, message: '先填端点地址（OpenAI 兼容）。' };
    const keys = params.keys.split(/[\n,]/).map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0) throw { code: 'E_BAD_PARAMS' as const, message: '至少要给一枚密钥。' };
    if (MOCK_PROVIDERS.some((row) => row.endpoint.toLowerCase() === params.url.trim().toLowerCase())) {
      throw { code: 'E_REJECTED' as const, message: '这个端点已经在表里了。' };
    }
    const id = 'mock-' + Math.random().toString(36).slice(2, 8);
    MOCK_PROVIDERS.push({
      id,
      name: params.name?.trim() || params.url.replace(/^https?:\/\//, '').split('/')[0],
      endpoint: params.url.trim(),
      enabled: true,
      keyCount: keys.length,
      models: params.model?.trim()
        ? [{ model: params.model.trim(), label: params.model.trim(), enabled: true, contextWindow: 0, tools: true, json: false, vision: false }]
        : [],
    });
    return { ok: true, id, message: '接上了（浏览器里的假后端只记在内存里）。' };
  },
  'ai.provider.toggle': (params: Params<'ai.provider.toggle'>) => {
    const row = MOCK_PROVIDERS.find((p) => p.id === params.id);
    if (!row) throw { code: 'E_NOT_FOUND' as const, message: '表里没有这家厂商。' };
    row.enabled = params.enabled;
    return { ok: true, enabled: params.enabled, message: params.enabled ? '已启用。' : '已停用，轮换会跳过它。' };
  },
  'ai.provider.remove': (params: Params<'ai.provider.remove'>) => {
    const at = MOCK_PROVIDERS.findIndex((p) => p.id === params.id);
    if (at < 0) throw { code: 'E_NOT_FOUND' as const, message: '表里没有这家厂商。' };
    const [row] = MOCK_PROVIDERS.splice(at, 1);
    return { ok: true, message: `删掉了「${row.name}」。` };
  },
  // 假后端没有对话存档：照实回一张空表，主界面那句「这一局还没有说过话」才是真的。
  'chat.history': (params: Params<'chat.history'>) => ({
    characterId: params.characterId ?? 'demo',
    messages: [],
    hasMore: false,
    nextBefore: null,
  }),
  'memory.graph': () => ({
    charId: 'demo',
    canvas: { width: 900, height: 600 },
    nodes: MOCK_GRAPH.nodes.map((row) => ({ ...row })),
    edges: MOCK_GRAPH.edges.map((row) => ({ ...row })),
    nets: MOCK_GRAPH.nets.map((row) => ({ ...row })),
    hidden: 0,
    params: { k: 8, fan: 1, hop: 0.55, halfLife: 60, permanent: 0.3, floor: 0.02 },
    stats: { turns: 42, terms: 61, pairs: 118, backend: '本地统计（nPMI + 语境向量）', links: 6 },
  }),
  'memory.graph.json': () => ({ charId: 'demo', json: JSON.stringify({ nodes: MOCK_GRAPH.nodes, edges: MOCK_GRAPH.edges }, null, 2) }),
  'memory.graph.weave': () => ({ charId: 'demo', written: 0 }),
  'memory.graph.link': (params: Params<'memory.graph.link'>) => ({
    ok: true,
    fromId: params.fromId,
    toId: params.toId,
    kind: params.kind || 'Associated',
    kindText: '联系',
  }),
  'memory.graph.unlink': (params: Params<'memory.graph.unlink'>) => ({
    ok: true,
    fromId: params.fromId,
    toId: params.toId,
    message: '断开了。',
  }),
  'memory.graph.weight': (params: Params<'memory.graph.weight'>) => ({
    ok: true,
    fromId: params.fromId,
    toId: params.toId,
    weight: params.weight,
  }),
  'memory.graph.forget': (params: Params<'memory.graph.forget'>) => ({ ok: true, nodeId: params.nodeId }),
  'memory.graph.params': (params: Params<'memory.graph.params'>) => ({
    ok: true,
    params: { k: params.k ?? 8, fan: params.fan ?? 1, hop: params.hop ?? 0.55, halfLife: params.halfLife ?? 60, permanent: params.permanent ?? 0.3, floor: params.floor ?? 0.02 },
  }),
  'memory.graph.quant': (params: Params<'memory.graph.quant'>) => ({
    charId: params.charId,
    text: params.text,
    backend: '本地统计（nPMI + 语境向量）',
    matches: [
      { term: '下雨', cosine: 0.81, npmi: 0.42, turns: 9, via: '雨天' },
      { term: '伞', cosine: 0.74, npmi: 0.51, turns: 6, via: '雨天' },
    ],
  }),
  'characters.importAvatar': () => ({ canceled: false, avatarUrl: '' }),
  'characters.subProfile': () => ({
    exists: true,
    charId: 'demo',
    name: '沈砚',
    mainPersonality: '话不多，先做事；答应过的事会一直记得。',
    mainDescription: '在旧城区开一家小书店，二楼住人。',
    subPersonality: '话不多，先做事；这阵子更愿意把担心说出口。',
    subDescription: '在旧城区开一家小书店，二楼住人。雨停之后会把窗开着。',
    tone: '安静的松弛，带一点提防',
    notes: ['怕对方把伞偏过来太多次', '想在冬天前修好暖炉'],
    driftCount: 2,
    lastReason: '一起淋雨回家',
    updatedAt: new Date('2026-11-26T21:00:00Z').toISOString(),
    history: [
      { at: new Date('2026-11-24T20:10:00Z').toISOString(), reason: '煮糊了一锅面', tone: '有点抱歉', notes: ['记住下次水开再下面'] },
      { at: new Date('2026-11-20T10:30:00Z').toISOString(), reason: '一起淋雨回家', tone: '安静', notes: [] },
    ],
  }),
  'characters.subProfile.reset': () => ({ ok: true, charId: 'demo' }),
  'showcases.list': () => ({
    showcases: [
      {
        id: MOCK_SHOWCASE.id,
        name: MOCK_SHOWCASE.name,
        description: MOCK_SHOWCASE.description,
        characterName: MOCK_SHOWCASE.characterName,
        steps: MOCK_SHOWCASE.steps.length,
        backgroundUrl: '',
        updatedAt: MOCK_SHOWCASE.updatedAt,
      },
    ],
  }),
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
  // 一次改多组：路径与真宿主的白名单同形（sound.bgm / pet.scale …），照路径落到假设置上。
  'settings.patch': (params: Params<'settings.patch'>) => {
    for (const [path, value] of Object.entries(params.patch)) {
      const parts = path.split('.');
      let node: Record<string, unknown> = store.values as unknown as Record<string, unknown>;
      for (const key of parts.slice(0, -1)) {
        const next = node[key];
        if (!next || typeof next !== 'object') throw { code: 'E_BAD_PARAMS', message: 'unknown setting path: ' + path } satisfies ErrorBody;
        node = next as Record<string, unknown>;
      }
      const leaf = parts[parts.length - 1];
      if (!(leaf in node)) throw { code: 'E_BAD_PARAMS', message: 'unknown setting path: ' + path } satisfies ErrorBody;
      node[leaf] = path === 'pet.hoverButtons' ? String(value).split(',').filter(Boolean) : value;
    }
    return { values: store.values };
  },
  'pet.anchor': (params: Params<'pet.anchor'>) => {
    const pet = store.values.pet;
    if (params.action === 'capture') {
      throw { code: 'E_REJECTED', message: '浏览器里没有桌面，到应用里再点这一颗。' } satisfies ErrorBody;
    }
    if (params.action === 'clear') {
      pet.anchorX = null;
      pet.anchorY = null;
      return { ok: true, x: null, y: null, remembered: pet.rememberPosition, message: '位置记的锚点已经清掉了。' };
    }
    return { ok: true, x: pet.anchorX, y: pet.anchorY, remembered: pet.rememberPosition, message: '' };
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

  'save.branch': (params: Params<'save.branch'>) => ({
    ok: true,
    id: 's' + Math.random().toString(36).slice(2, 8),
    label: params.label || '分支存档',
    message: '分出来了。',
  }),
  'save.export': (params: Params<'save.export'>) => ({
    ok: true,
    cancelled: false,
    fileName: `存档_${params.id}.wbsave`,
    sizeLabel: '128 KB',
    message: '已导出。',
  }),
  'memory.tag.add': (params: Params<'memory.tag.add'>) => ({ ok: true, tag: params.tag, subject: params.subject || 'event' }),
  'memory.tag.remove': (params: Params<'memory.tag.remove'>) => ({ ok: true, tag: params.tag }),
  'game.touch': (params: Params<'game.touch'>) => {
    if (params.kind === 'kiss') {
      return { ok: false, refused: true, kind: 'kiss', line: 'TA 脸红了，躲开了…… 好感还不够呢。', affection: 620, gained: 0 };
    }
    const line = params.kind === 'hug' ? 'TA 轻轻抱住了你，很温暖。' : 'TA 被摸了摸头，害羞地笑了。';
    return { ok: true, refused: false, kind: params.kind, line, reason: '摸头', affection: 630, gained: 20 };
  },
  'map.photos.list': () => ({
    photos: [
      { id: 'ph1', url: '', binding: 'street', bindingText: '街道', streetId: 'e1', streetT: 0.4, targetSceneId: '', floor: null, unit: '', doorRef: '', order: 1 },
      { id: 'ph2', url: '', binding: '', bindingText: '未绑', streetId: '', streetT: 0, targetSceneId: '', floor: null, unit: '', doorRef: '', order: 2 },
    ],
    streets: [
      { id: 'e1', name: '梧桐路' },
      { id: 'e2', name: '河边步道' },
    ],
    scenes: [
      { id: 'sc-home', name: '书房', floor: 2, unit: 'A' },
      { id: 'sc-cafe', name: '咖啡馆', floor: 1, unit: 'B' },
    ],
  }),
  'map.photos.import': () => ({ canceled: false, added: 1, message: '导入了 1 张，先落在「未绑」。' }),
  'map.photos.bind': (params: Params<'map.photos.bind'>) => ({
    ok: true,
    id: params.id,
    binding: params.binding,
    message: params.binding === 'street' ? '记在这条街上了。' : '记在这个户型里了。',
  }),
  'map.photos.remove': (params: Params<'map.photos.remove'>) => ({ ok: true, id: params.id }),
  'map.captures.export': () => ({ ok: true, cancelled: false, message: '已打包 2 张照片（含绑定与顺序）。' }),
  'map.captures.import': () => ({ ok: true, cancelled: false, message: '已导入取景包：2 张照片、1 扇门。' }),
  'flows.list': () => ({
    rules: [
      {
        id: 'f1',
        name: '天黑了开门口的灯',
        enabled: true,
        trigger: 'sun',
        triggerKey: '',
        triggerText: '太阳换档',
        when: '现在 黑天',
        then: '把「门口的灯」改成「开」',
        actions: 1,
        cooldown: 0,
        note: '',
      },
      {
        id: 'f2',
        name: '回家先喊一声',
        enabled: false,
        trigger: 'scene_enter',
        triggerKey: '',
        triggerText: '进场景',
        when: '只要触发',
        then: '说一句：我回来了。',
        actions: 1,
        cooldown: 30,
        note: '',
      },
    ],
    triggers: [
      { id: 'scene_enter', text: '进场景' },
      { id: 'state_change', text: '状态变化' },
      { id: 'tick', text: '定时' },
      { id: 'manual', text: '手动' },
      { id: 'sun', text: '太阳换档' },
      { id: 'affection', text: '好感跨越' },
      { id: 'ai_call', text: 'AI 说完话' },
    ],
  }),
  'flows.run': (params: Params<'flows.run'>) => ({ ok: true, message: `跑了一遍「${params.nameOrId}」：动作执行完了，去场景里看结果。` }),
  'flows.save': (params: Params<'flows.save'>) => ({
    ok: true,
    rule: {
      id: params.id || 'f' + Date.now(),
      name: params.name,
      enabled: params.enabled ?? true,
      trigger: params.trigger || 'manual',
      triggerKey: params.triggerKey || '',
      triggerText: '手动',
      when: '只要触发',
      then: '说一句：' + (params.actions?.[0]?.text ?? ''),
      actions: params.actions?.length ?? 0,
      cooldown: params.cooldown ?? 0,
      note: params.note || '',
    },
  }),
  'flows.delete': (params: Params<'flows.delete'>) => ({ ok: true, id: params.id }),
  'mental.list': (params: Params<'mental.list'>) => ({
    charId: params.charId,
    states: [
      { id: 'social_anxiety', name: '社交焦虑', severity: 2, severityText: '中度', stability: 0.4, since: new Date().toISOString(), note: '人多的场合会先退半步' },
    ],
  }),
  'mental.set': () => ({ ok: true, message: '记下了：这条状况会进 TA 的人设。' }),
  'mental.remove': () => ({ ok: true }),
  'pet.studio.state': (params: Params<'pet.studio.state'>) => ({
    charId: params.charId,
    cadence: '6 帧 · 6 fps · 167 ms/帧',
    pack: {
      exists: true,
      states: [
        { id: 'normal', name: '普通', frames: 1, fps: 6, complete: true, previewUrl: '' },
        { id: 'walk', name: '走动', frames: 6, fps: 6, complete: true, previewUrl: '' },
        { id: 'jump', name: '跳跃', frames: 4, fps: 6, complete: false, previewUrl: '' },
      ],
    },
  }),
  'pet.studio.generate': () => ({ ok: true, cancelled: false, message: '桌宠素材包已就绪：11 个状态。', frames: 19 }),
  'pet.studio.cancel': () => ({ ok: true, message: '正在取消…（会把手上这一帧画完再停）' }),
  'map.search': (params: Params<'map.search'>) => ({
    query: params.query,
    hits: [
      {
        name: '上城区',
        adminPath: '浙江省 杭州市 上城区',
        kind: 'district',
        placeId: 'osm-1',
        latitude: 30.2426,
        longitude: 120.1694,
        source: 'osm',
        sourceLabel: '开放街道图',
        south: 30.19,
        west: 120.12,
        north: 30.29,
        east: 120.22,
        hasBox: true,
        title: '上城区 · 杭州市',
        subtitle: '约 9.7 × 11.1 公里',
        boxWidthMeters: 9700,
        boxHeightMeters: 11100,
      },
    ],
    note: '',
    message: '找到 1 处。',
  }),
  'map.amapKey.set': (params: Params<'map.amapKey.set'>) => ({
    ok: true,
    hasKey: params.key.trim().length > 0,
    message: params.key.trim().length === 0 ? '已清空高德 Key：检索回到开放街道图。' : '高德 Key 存好了，下次检索改走高德。',
  }),
  'map.build': () => ({
    roads: 412,
    buildings: 233,
    namedPlaces: 58,
    junctions: 96,
    regions: 7,
    extent: '约 1.0 × 1.0 公里',
    warning: '',
    truncated: false,
    scaleText: '比例尺：1 单位 ≈ 0.8 米',
    sceneCount: 4,
    message: '这一片实际取到：412 段道路 · 233 栋建筑 · 58 个带名字的地点 · 96 个路口',
  }),
  'map.adopt': () => ({ ok: true, message: '已导入地图：上城区（4 个场景）', sceneCount: 4 }),
  'map.importJson': () => ({ ok: true, cancelled: false, message: '已导入地图：书房一带（4 个场景）' }),
  'map.exportJson': () => ({ ok: true, cancelled: false, message: '已导出：书房一带.json' }),
  'map.background.fill': () => ({ done: 4, failed: 0, total: 4, message: '补好了 4 张。' }),
  'figures.list': () => ({
    packs: [
      { id: 'figure_maid', name: '新形象 · 女仆', parts: 6, outfits: 2, schemes: 3, motions: 1 },
      { id: 'figure_school', name: '校园', parts: 4, outfits: 1, schemes: 1, motions: 0 },
    ],
    characters: [{ id: 'demo', name: '沈砚', figurePackId: 'figure_maid' }],
    hasVideoFrames: false,
  }),
  'figures.preview': (params: Params<'figures.preview'>) => ({ packId: params.packId, url: '' }),
  'figures.import': () => ({ canceled: false, needsOverwrite: false, id: 'figure_maid', message: '形象包「figure_maid」导入完成。' }),
  'figures.delete': (params: Params<'figures.delete'>) => ({ ok: true, packId: params.packId }),
  'figures.bind': (params: Params<'figures.bind'>) => ({ ok: true, charId: params.charId, packId: params.packId }),
  'figures.unbind': (params: Params<'figures.unbind'>) => ({ ok: true, charId: params.charId }),
  'figures.motion.importFrames': () => ({ canceled: false, message: '导入了 12 帧。', frames: 12 }),
  'figures.motion.importVideo': () => ({ canceled: false, message: '从视频抽了 24 帧。', frames: 24 }),
  'figures.generate': (params: Params<'figures.generate'>) => ({ ok: true, packId: params.packId, message: '已生成并写入 6 个部件。', files: 6 }),
  'novels.import': () => ({
    canceled: false,
    id: 'nv' + Date.now(),
    title: '雨停之前',
    characters: 4,
    events: 12,
    message: '导入了「雨停之前」：4 个人物、12 件关键事件。',
  }),
  'novels.delete': (params: Params<'novels.delete'>) => ({ ok: true, id: params.id }),
  'novels.play': (params: Params<'novels.play'>) => {
    const row = MOCK_NOVELS.find((n) => n.id === params.id) ?? MOCK_NOVELS[0];
    const node = mockNode(row.id, params.node ?? 0);
    return { id: row.id, title: row.title, titleCharacters: [...row.characters], ...node };
  },
  'novels.answer': (params: Params<'novels.answer'>) => {
    const row = MOCK_NOVELS.find((n) => n.id === params.id) ?? MOCK_NOVELS[0];
    const here = mockNode(row.id, params.node);
    if (typeof params.option === 'number') {
      if (params.option < 0 || params.option >= here.options.length) {
        return {
          matched: false,
          matchedOption: -1,
          how: 'option',
          reply: '',
          note: `这一节只有 ${here.options.length} 个选项，没有第 ${params.option + 1} 个。`,
          next: here,
        };
      }
      const next = mockNode(row.id, here.index + 1);
      return {
        matched: true,
        matchedOption: params.option,
        how: 'option',
        reply: here.ended ? `「${here.options[params.option]}」——到这里这本书就讲完了。` : next.narration,
        note: here.ended ? '已经走到最后一节：这一步是结局，没有下一节了。' : `走到了第 ${next.index + 1}/${next.total} 节。`,
        next,
      };
    }
    const said = (params.text ?? '').trim();
    if (!said) {
      return { matched: false, matchedOption: -1, how: 'text', reply: '', note: '先说一句想做什么，再说走不走。', next: here };
    }
    if (here.options.length === 0) {
      return { matched: true, matchedOption: -1, how: 'text', reply: here.narration, note: '这一节没有分支选项：说什么都只是说给这个世界听，剧情不会因此拐弯。', next: here };
    }
    let best = -1;
    let score = 0;
    here.options.forEach((option, index) => {
      const s = mockSimilarity(said, option);
      if (s > score) {
        score = s;
        best = index;
      }
    });
    if (best >= 0 && score >= 0.34) {
      const next = mockNode(row.id, here.index + 1);
      return {
        matched: true,
        matchedOption: best,
        how: 'text',
        reply: here.ended ? `「${here.options[best]}」——到这里这本书就讲完了。` : next.narration,
        note: here.ended ? '已经走到最后一节：这一步是结局，没有下一节了。' : `走到了第 ${next.index + 1}/${next.total} 节。`,
        next,
      };
    }
    return {
      matched: false,
      matchedOption: -1,
      how: 'text',
      reply: '',
      note: `本地匹配不上这条路（相似度 ${score.toFixed(2)}，要到 0.34 才算）。这一节可走的是：${here.options.join(' / ')}。换个说法，或者直接点选项。`,
      next: here,
    };
  },
  'novels.character': (params: Params<'novels.character'>) => ({
    name: params.name,
    title: (MOCK_NOVELS.find((n) => n.id === params.id) ?? MOCK_NOVELS[0]).title,
    fromSource: false,
    sourceMissing: true,
    sourceLength: 0,
    mentions: 0,
    quotes: [],
    relations: [],
    events: [],
    branches: [],
  }),
  'usage.stats': () => {
    const span = (calls: number, prompt: number, completion: number, cached: number, cost: number) => ({
      calls,
      prompt,
      completion,
      cachedInput: cached,
      cachedOutput: 0,
      cost,
      billed: prompt + completion,
      pricePerMillion: cost > 0 && prompt + completion > 0 ? Math.round((cost / (prompt + completion)) * 1e6 * 1000) / 1000 : 0,
    });
    const today = new Date();
    const byDay = Array.from({ length: 14 }, (_, i) => {
      const at = new Date(today.getTime() - (13 - i) * 86_400_000);
      const calls = [3, 0, 5, 8, 2, 0, 6, 9, 4, 1, 7, 0, 3, 6][i];
      return {
        day: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`,
        calls,
        prompt: calls * 3800,
        completion: calls * 620,
        cachedInput: calls * 1200,
        cachedOutput: 0,
        cost: Math.round(calls * 0.012 * 1000) / 1000,
      };
    });
    return {
      hasPrices: true,
      overview: {
        today: span(6, 22800, 3720, 7200, 0.072),
        last7: span(38, 144400, 23560, 45600, 0.456),
        all: span(64, 243200, 39680, 76800, 0.768),
      },
      byModel: [
        { model: 'gpt-6.2-sol', calls: 40, prompt: 152000, completion: 26000, cachedInput: 48000, cachedOutput: 0, cost: 0.52 },
        { model: 'claude-haiku-5-5', calls: 24, prompt: 91200, completion: 13680, cachedInput: 28800, cachedOutput: 0, cost: 0.248 },
      ],
      byCharacter: [
        { name: '沈砚', id: 'demo', calls: 48, prompt: 180000, completion: 31000, cachedInput: 60000, cachedOutput: 0, cost: 0.61 },
        { name: '（未标记）', id: '', calls: 16, prompt: 63200, completion: 8680, cachedInput: 16800, cachedOutput: 0, cost: 0.158 },
      ],
      byDay,
      heat: Array.from({ length: 7 }, (_, weekday) =>
        Array.from({ length: 24 }, (_, hour) => ({
          weekday,
          hour,
          tokens: ((weekday * 24 + hour) * 37) % 2600,
          calls: ((weekday * 24 + hour) * 7) % 9,
        })),
      ).flat(),
      prices: [
        { model: 'gpt-6.2-sol', input: 2, output: 10, cachedInput: 0.2, cachedOutput: 0 },
        { model: 'claude-haiku-5-5', input: 0.1, output: 0.5, cachedInput: 0.01, cachedOutput: 0 },
      ],
    };
  },
  'usage.price.set': (params: Params<'usage.price.set'>) => ({ ok: true, model: params.model, message: '已记录单价。' }),
  'usage.export': () => ({ ok: true, cancelled: false, fileName: '用量账本.csv', message: '已导出。' }),
  'materials.list': () => ({
    backgrounds: [
      { id: 'bg1', name: '书房 · 灯下', format: 'png', isVideo: false, url: '', thumbUrl: '' },
      { id: 'bg2', name: '河边 · 傍晚', format: 'mp4', isVideo: true, url: '', thumbUrl: '' },
    ],
    music: [
      { id: 'mu1', name: '雨声', format: 'mp3', durationMs: 182000, url: '' },
      { id: 'mu2', name: '旧钢琴', format: 'wav', durationMs: 96000, url: '' },
    ],
    roots: { backgrounds: 'assets/backgrounds', audio: 'assets/audio' },
  }),
  'materials.importBackground': () => ({ canceled: false, id: 'bg' + Date.now(), message: '导入了。' }),
  'materials.importMusic': () => ({ canceled: false, id: 'mu' + Date.now(), message: '导入了。' }),
  'materials.rename': (params: Params<'materials.rename'>) => ({ ok: true, id: params.id, name: params.name }),
  'materials.delete': (params: Params<'materials.delete'>) => ({ ok: true, id: params.id }),
  'memory.tags': () => ({
    tags: [
      { name: '雨天', subject: 'event', count: 3 },
      { name: '喜好', subject: 'talk', count: 2 },
      { name: '厨房', subject: 'place', count: 1 },
    ],
  }),
  'memory.list': () => ({ charId: 'demo', entries: MOCK_MEMORY.map((row) => ({ ...row })) }),
  'memory.add': (params: Params<'memory.add'>) => {
    const row = {
      id: 'm' + (MOCK_MEMORY.length + 1),
      text: params.text,
      kind: 'Event',
      core: false,
      trauma: false,
      importance: 0.5,
      recallCount: 0,
      tags: [],
      createdAt: new Date().toISOString(),
    };
    MOCK_MEMORY.unshift(row);
    return { ok: true, id: row.id, text: row.text };
  },
  'memory.core': (params: Params<'memory.core'>) => {
    const hit = MOCK_MEMORY.find((row) => row.id === params.id);
    if (!hit) throw { code: 'E_REJECTED' as const, message: '没有这一条记忆了。' };
    hit.core = params.core;
    return { ok: true, id: params.id, core: params.core };
  },
  'memory.search': (params: Params<'memory.search'>) => {
    const q = (params.query || '').trim();
    const hits = MOCK_MEMORY.filter(
      (row) => q.length === 0 || row.text.includes(q) || row.tags.some((tag) => tag.includes(q)),
    ).map((row) => ({
      id: row.id,
      text: row.text,
      kind: row.kind,
      core: row.core,
      trauma: row.trauma,
      score: 3 + row.importance,
      why: '话里说到',
      tags: row.tags,
      createdAt: row.createdAt,
    }));
    return { charId: params.charId, query: q, hits };
  },
  'memory.forget': (params: Params<'memory.forget'>) => {
    const at = MOCK_MEMORY.findIndex((row) => row.id === params.id);
    if (at >= 0) MOCK_MEMORY.splice(at, 1);
    return { ok: true, id: params.id };
  },
  'memory.heal': (params: Params<'memory.heal'>) => ({
    ok: true,
    id: params.id,
    message: '情绪淡了一些，这件事本身还在。',
    stage: 1,
    intensity: 0.6,
  }),
  'memory.chain': (params: Params<'memory.chain'>) => {
    const q = params.clue;
    const hits = MOCK_MEMORY.filter((row) => row.text.includes(q) || row.tags.some((tag) => tag.includes(q))).map((row) => ({
      id: row.id,
      text: row.text,
      score: 0.8,
      why: '字面对上',
      depth: 1,
    }));
    return { ok: true, hits, summary: hits.length > 0 ? '' : '没有想起与这句话有关的条目。' };
  },
  'showcase.get': () => ({ ...MOCK_SHOWCASE, steps: MOCK_SHOWCASE.steps.map((step) => ({ ...step })) }),
  'showcase.save': (params: Params<'showcase.save'>) => {
    if (params.name) MOCK_SHOWCASE.name = params.name;
    if (params.steps) {
      MOCK_SHOWCASE.steps = params.steps.map((step) => ({
        type: 'dialogue',
        speaker: step.speaker,
        text: step.text,
        cgPath: '',
      }));
    }
    MOCK_SHOWCASE.updatedAt = new Date().toISOString();
    return { ...MOCK_SHOWCASE, steps: MOCK_SHOWCASE.steps.map((step) => ({ ...step })) };
  },
  'showcase.create': (params: Params<'showcase.create'>) => {
    MOCK_SHOWCASE.id = 'sh-' + Math.random().toString(36).slice(2, 8);
    MOCK_SHOWCASE.name = params.name || '未命名的展示案';
    MOCK_SHOWCASE.steps = [];
    return { id: MOCK_SHOWCASE.id, name: MOCK_SHOWCASE.name };
  },
  'showcase.delete': (params: Params<'showcase.delete'>) => ({ id: params.id, deleted: true }),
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
  'game.start': () => {
    for (const row of MOCK_BOARD) row.fill('');
    mockGameOver = false;
    mockWinner = '';
    return { ok: true, kind: 'Gobang', message: '五子棋开始！点击空位落子，连成五子即胜（假后端只有落子与五连判定，没有 AI 应手）。', board: mockBoardView() };
  },
  'game.move': (params: Params<'game.move'>) => {
    if (mockGameOver) return { ok: false, message: '游戏已结束', board: mockBoardView() };
    const { r, c } = params;
    if (MOCK_BOARD[r]?.[c]) return { ok: false, message: '这里不能下', board: mockBoardView() };
    MOCK_BOARD[r][c] = '●';
    if (mockFive(r, c, '●')) {
      mockGameOver = true;
      mockWinner = '你赢了！五子连珠';
      return { ok: true, message: mockWinner, board: mockBoardView() };
    }
    return { ok: true, message: '', board: mockBoardView() };
  },
  'game.taunt': () => ({ ok: true, message: '假后端没有模型：这一句没有真撩出去。' }),
  'game.concede': () => {
    mockGameOver = true;
    mockWinner = '你投了';
    return { ok: true, message: '假后端没有模型：就当 TA 收下了这一局。', board: mockBoardView() };
  },
  'game.chat': () => ({ ok: true, message: '假后端没有模型：这句话没有真回出去。' }),
  'realchat.status': () => ({
    status: '浏览器里的假后端没有官方通道',
    qq: { enabled: false, configured: false },
    wechat: { enabled: false, configured: false },
    pendingOutbound: 0,
    message: '浏览器里收发的是假后端自己的会话，不是真的 QQ / 微信。',
  }),
  'realchat.test': () => ({ ok: true, message: 'QQ：浏览器里没有通道 / 微信：浏览器里没有通道', status: '未接入' }),
  'realchat.apply': () => ({ ok: true, status: '未接入', message: '浏览器里的假后端没有通道可接。' }),
  'characters.forceCast': (params: Params<'characters.forceCast'>) => {
    if (!params.ids.length) throw { code: 'E_REJECTED' as const, message: '还没有勾选任何角色。' };
    return {
      ok: true,
      firstId: params.ids[0],
      sceneId: params.sceneId ?? '',
      characters: params.ids.map((id) => ({ id, name: id })),
      message: '点名了（浏览器里的假后端只记在内存里）。',
    };
  },
  'model.list': () => ({ deploying: false, models: MOCK_MODELS.map((row) => ({ ...row })) }),
  'model.deploy': () => {
    throw { code: 'E_REJECTED' as const, message: '浏览器里的假后端不下载模型：下载、校验、解压只在应用里跑。' };
  },
  'model.deploy.cancel': () => {
    throw { code: 'E_REJECTED' as const, message: '现在没有在跑的部署。' };
  },
  'model.remove': (params: Params<'model.remove'>) => {
    const at = MOCK_MODELS.findIndex((row) => row.id === params.id);
    if (at < 0) throw { code: 'E_NOT_FOUND' as const, message: '登记表里没有这一份模型。' };
    MOCK_MODELS.splice(at, 1);
    return { ok: true, id: params.id, message: '已移除（浏览器里是内存）。' };
  },
  'scenelib.list': () => ({
    entries: MOCK_SCENELIB.map((row) => ({
      ...row,
      mapSceneName: row.mapSceneRef
        ? (MOCK_MAP.locations.flatMap((loc) => loc.scenes).find((sc) => sc.id === row.mapSceneRef)?.name ?? row.mapSceneRef)
        : '',
      modes: row.modes.map((mode) => ({ ...mode, timeRanges: [...mode.timeRanges] })),
    })),
    scenes: MOCK_MAP.locations.flatMap((loc) => loc.scenes).map((sc) => ({ id: sc.id, name: sc.name })),
    activeEntryId: '',
    activeModeId: '',
  }),
  'scenelib.entry.add': (params: Params<'scenelib.entry.add'>) => {
    const id = 'sl-' + Math.random().toString(36).slice(2, 8);
    MOCK_SCENELIB.push({ id, name: params.name, note: '', mapSceneRef: '', aiRules: '', modes: [] });
    return { ok: true, id, name: params.name, message: `新建了「${params.name}」（浏览器里是内存）。` };
  },
  'scenelib.entry.rename': (params: Params<'scenelib.entry.rename'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    if (!row) throw { code: 'E_NOT_FOUND' as const, message: '场景库里没有这一条。' };
    row.name = params.name;
    return { ok: true, id: row.id, name: row.name, message: `改名为「${row.name}」。` };
  },
  'scenelib.entry.remove': (params: Params<'scenelib.entry.remove'>) => {
    const at = MOCK_SCENELIB.findIndex((entry) => entry.id === params.entryId);
    if (at < 0) throw { code: 'E_NOT_FOUND' as const, message: '场景库里没有这一条。' };
    MOCK_SCENELIB.splice(at, 1);
    return { ok: true, id: params.entryId, message: '删掉了。' };
  },
  'scenelib.mode.add': (params: Params<'scenelib.mode.add'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    if (!row) throw { code: 'E_NOT_FOUND' as const, message: '场景库里没有这一条。' };
    const modeId = 'sm-' + Math.random().toString(36).slice(2, 8);
    row.modes.push({ id: modeId, name: params.name, lighting: 'normal', timeRanges: [], backgroundUrl: '', bgm: '', bgmName: '' });
    return { ok: true, entryId: row.id, modeId, name: params.name, message: `加了模式「${params.name}」。` };
  },
  'scenelib.mode.rename': (params: Params<'scenelib.mode.rename'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    const mode = row?.modes.find((m) => m.id === params.modeId);
    if (!row || !mode) throw { code: 'E_NOT_FOUND' as const, message: '没有这个模式。' };
    mode.name = params.name;
    return { ok: true, entryId: row.id, modeId: mode.id, name: mode.name, message: `模式改名为「${mode.name}」。` };
  },
  'scenelib.mode.remove': (params: Params<'scenelib.mode.remove'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    const at = row?.modes.findIndex((m) => m.id === params.modeId) ?? -1;
    if (!row || at < 0) throw { code: 'E_NOT_FOUND' as const, message: '没有这个模式。' };
    row.modes.splice(at, 1);
    return { ok: true, entryId: row.id, modeId: params.modeId, message: '删掉了这个模式。' };
  },
  'scenelib.mode.set': (params: Params<'scenelib.mode.set'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    const mode = row?.modes.find((m) => m.id === params.modeId);
    if (!row || !mode) throw { code: 'E_NOT_FOUND' as const, message: '没有这个模式。' };
    if (params.lighting) mode.lighting = params.lighting;
    if (params.timeRanges !== undefined) {
      mode.timeRanges = params.timeRanges.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.backgroundId !== undefined) mode.backgroundUrl = params.backgroundId ? `mock://background/${params.backgroundId}` : '';
    if (params.bgmId !== undefined) {
      const names: Record<string, string> = { mu1: '雨声', mu2: '旧钢琴' };
      mode.bgm = params.bgmId;
      mode.bgmName = params.bgmId ? (names[params.bgmId] ?? params.bgmId) : '';
    }
    return {
      ok: true,
      entryId: row.id,
      modeId: mode.id,
      lighting: mode.lighting,
      timeRanges: mode.timeRanges,
      backgroundUrl: mode.backgroundUrl,
      bgm: mode.bgm,
      bgmName: mode.bgmName,
      message: `「${mode.name}」：灯光 ${mode.lighting}，时间 ${mode.timeRanges.join('、') || '不限'}。`,
    };
  },
  'scenelib.apply': (params: Params<'scenelib.apply'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    if (!row) throw { code: 'E_NOT_FOUND' as const, message: '场景库里没有这一条。' };
    return {
      ok: true,
      status: 'applied',
      message: `切到了「${row.name}」（浏览器里没有画面可换，只记下这一步）。`,
      visibleChange: true,
      activeEntryId: row.id,
      activeModeId: params.modeId ?? '',
    };
  },
  'scenelib.mapScene': (params: Params<'scenelib.mapScene'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    if (!row) throw { code: 'E_NOT_FOUND' as const, message: '场景库里没有这一条。' };
    row.mapSceneRef = params.sceneId;
    const scene = MOCK_MAP.locations.flatMap((loc) => loc.scenes).find((sc) => sc.id === params.sceneId);
    return {
      ok: true,
      entryId: row.id,
      mapSceneRef: params.sceneId,
      mapSceneName: scene?.name ?? '',
      message: params.sceneId ? `现在复用地图上的「${scene?.name ?? params.sceneId}」。` : '不再引用地图场景。',
    };
  },
  'scenelib.rules': (params: Params<'scenelib.rules'>) => {
    const row = MOCK_SCENELIB.find((entry) => entry.id === params.entryId);
    if (!row) throw { code: 'E_NOT_FOUND' as const, message: '场景库里没有这一条。' };
    row.aiRules = params.rules;
    return { ok: true, entryId: row.id, rules: row.aiRules, message: params.rules ? '规则已存下（浏览器里是内存）。' : '规则清空了。' };
  },
  'worldbook.list': () => ({
    worlds: MOCK_WORLDS.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      mode: row.mode,
      characters: row.characters.length,
      createdAt: row.createdAt,
    })),
  }),
  'worldbook.get': (params: Params<'worldbook.get'>) => {
    const row = MOCK_WORLDS.find((w) => w.id === params.id);
    if (!row) throw { code: 'E_NOT_FOUND' as const, message: '盘上没有这份世界书。' };
    return { world: structuredClone(row) };
  },
  'worldbook.save': (params: Params<'worldbook.save'>) => {
    const id = params.id && params.id.length > 0 ? params.id : 'w-' + Math.random().toString(36).slice(2, 8);
    const world = {
      id,
      title: params.title,
      description: params.description,
      userDescription: params.userDescription,
      mode: params.mode,
      coverImageUrl: '',
      aiPolished: false,
      createdAt: new Date().toISOString(),
      characters: params.characters.map((c) => ({ ...c, spriteUrl: '' })),
    };
    const at = MOCK_WORLDS.findIndex((w) => w.id === id);
    if (at < 0) MOCK_WORLDS.push(world);
    else MOCK_WORLDS[at] = world;
    return { ok: true, world: structuredClone(world), message: `「${world.title}」已写进盘（浏览器里存内存）。` };
  },
  'worldbook.remove': (params: Params<'worldbook.remove'>) => {
    const at = MOCK_WORLDS.findIndex((w) => w.id === params.id);
    if (at < 0) throw { code: 'E_REJECTED' as const, message: '盘上本来就没有这份世界书。' };
    MOCK_WORLDS.splice(at, 1);
    return { ok: true, id: params.id, message: '已从盘上删掉（浏览器里是内存）。' };
  },
  'worldbook.generate': () => {
    throw { code: 'E_REJECTED' as const, message: '浏览器里的假后端没有模型：造世界要在应用里、配了模型之后才能跑。' };
  },
  'worldbook.polish': () => {
    throw { code: 'E_REJECTED' as const, message: '浏览器里的假后端没有模型：润色要在应用里、配了模型之后才能跑。' };
  },
  'chatimport.preview': (params: Params<'chatimport.preview'>) => {
    if (params.pick) {
      throw { code: 'E_BAD_PARAMS' as const, message: '浏览器里不能选文件：把记录粘到下面那个框里。' };
    }
    const text = (params.text ?? '').trim();
    if (!text) throw { code: 'E_BAD_PARAMS' as const, message: '先粘贴一段聊天记录，再点解析。' };
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length < 2) throw { code: 'E_REJECTED' as const, message: '这些内容里没有读出任何一句对话：至少要两行。' };
    const speakers = new Map<string, number>();
    for (const line of lines) {
      const hit = line.match(/^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T][\d:]{4,8}\s+)?([^:：]{1,20})[:：]/);
      const who = hit ? hit[1].trim() : '未知';
      speakers.set(who, (speakers.get(who) ?? 0) + 1);
    }
    const rows = [...speakers.entries()].map(([name, messages]) => ({ name, messages }));
    const messages = rows.reduce((sum, row) => sum + row.messages, 0);
    return {
      ok: true,
      cancelled: false,
      source: '粘贴的内容',
      message: `读出 ${messages} 句（浏览器里的假后端只做粗数）`,
      sources: [{ name: '粘贴的内容', format: 'txt', messages, skipped: 0, note: '假后端粗分', error: '' }],
      duplicates: 0,
      warnings: ['浏览器里的假后端只按「说话人：」粗分；真正的解析（合并、去重、关系推算）只在应用里跑。'],
      digest: {
        messages,
        userMessages: 0,
        characterMessages: 0,
        otherMessages: messages,
        spanDays: 1,
        affection: 500,
        trust: 500,
        characterSpeaker: '',
        userSpeaker: '',
        speakers: rows,
      },
    };
  },
  'save.new': (params: Params<'save.new'>) => ({
    id: 'mock-' + Math.random().toString(36).slice(2, 8),
    characterId: params.characterId,
    character: params.characterId,
    label: params.label ?? '新的一局',
    importText: params.importChat ? '浏览器里的假后端不写记忆：浏览器里只演示入口，记录没有真落盘。' : '',
  }),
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
