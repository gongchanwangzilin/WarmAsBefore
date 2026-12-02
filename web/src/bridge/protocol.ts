/**
 * Web 前端与 C# 后端之间的唯一契约。
 *
 * 三种形状：
 *   请求   { id, method, params }        前端 → 后端
 *   应答   { id, ok, result | error }    后端 → 前端（与请求同 id）
 *   事件   { event, payload }            后端 → 前端（无 id，可随时来）
 *
 * 这份文件不依赖任何运行时；mock 与真机桥都按它发/收，所以两边不会各说各话。
 */

/** 服务端下发的令牌：全部是 CSS 自定义属性的文本值。 */
export type TokenMap = Record<`--w-${string}`, string>;

/** 背景模式的三个档（对应 BackgroundMode 的 none / image / clear）。 */
export type BackgroundMode = 'solid' | 'image' | 'clear';

/**
 * 天气场景：一份枚举名，就是 C# 的 <c>WeatherSceneKind</c>（Models/Background/BackgroundModels.cs）。
 * 不让前端自己编档 —— 用户能得到的天气只有这八种，宿主按实时天气解析出来的也是这八种。
 */
export type WeatherKind =
  | 'Sunny'
  | 'Cloudy'
  | 'Drizzle'
  | 'LightRain'
  | 'HeavyRain'
  | 'Storm'
  | 'Snow'
  | 'Fog';

/**
 * 「外观与主题」这一页的全部可调项。
 * 玻璃三项 + 轻量模式驱动整屏材质（App 把它们写进 --w-alpha / --w-frost / --w-liquid），
 * 背景与场景特效只决定玻璃背后透出什么。
 */
export type Appearance = {
  /** 玻璃透明度 0..1，驱动 --w-face-k */
  alpha: number;
  /** 磨砂程度 0..1，驱动 backdrop blur */
  frost: number;
  /** 液态高度 0..1，驱动柱面带高度 */
  liquid: number;
  /** 轻量模式：撤掉指针光与背景响应 */
  lightweight: boolean;
  /** 减弱透明降级（无障碍）：玻璃切不透明磨砂层 */
  reducedTransparency: boolean;
  background: {
    mode: BackgroundMode;
    /** 纯色底；空串 = 跟主题走 */
    solidHex: string;
    /** 页面色；空串 = 跟色板走 */
    pageTintHex: string;
    /** 背景图片的文件名；没有图片时是「尚未选择图片」 */
    imageLabel: string;
  };
  scene: {
    /** 测试版场景特效：总闸，关掉时下面四项不生效 */
    experimental: boolean;
    /** 天气场景叠加 */
    weather: boolean;
    /** 场景光照与光柱 */
    light: boolean;
    /** 场景音效 */
    audio: boolean;
    /** 场景音量 0..1 */
    audioLevel: number;
    /** 当前天气场景（BackgroundService.CurrentScene.Kind，随天气轮询变化） */
    weatherKind: WeatherKind;
    /** 当前场景强度 0..1（BackgroundCatalog 里该场景的 Intensity，随场景固定） */
    weatherIntensity: number;
  };
};

/**
 * 一套预设配色（C# 的 DesignSystem/Theme/PalettePresets.cs）。
 * 后端只给种子（主色 + 状态色 + 底色档），这里拿到的是它按对比度锁出来的两颗最终颜色 ——
 * 所以预览色块不必在页面里写死任何十六进制。
 */
export type PalettePreset = {
  /** 落盘用的 id：ochre / slate / sakura / moss / amber */
  id: string;
  /** 两到三字的中文短名 */
  name: string;
  /** 一句气质说明 */
  note: string;
  /** 主色：对卡面已锁到 ≥4.5:1（主行动、当前项、图形笔画） */
  accent: string;
  /** 这套预设自己底色档上的卡面 */
  surface: string;
};

/** 标题页「上次的存档」卡。 */
export type SaveSummary = {
  /** 存档 id：「继续」拿它去 save.load */
  id?: string;
  label?: string;
  character: string;
  scene: string;
  /** ISO-8601 */
  savedAt: string;
  minutes: number;
};

export type ThemeName = 'classic' | 'sakura' | 'bamboo' | 'mist' | 'endfield';

/** 思考由谁决定（UserSettings.ThinkMode）：auto=跟随 AI / on=总是开 / off=总是关。 */
export type ThinkMode = 'auto' | 'on' | 'off';

/**
 * 设置首页每一行的右侧摘要就是这几个数拼出来的（对应 SettingsViewModel.RefreshSectionSummaries）。
 * 拼法在 lib/settingsHome.ts，这里只放后端给的原值。
 */
export type SettingsValues = {
  /** theme 是旧色板轴的残余值（永远 endfield）；palette 才是现在真正生效的那套预设配色的短名。 */
  appearance: { liquid: boolean; glass: boolean; frost: boolean; theme: ThemeName; palette: string };
  sound: { bgm: number; sfx: number };
  text: { scale: number };
  story: { autoSave: boolean };
  language: { locale: 'zh-CN' | 'en-US' };
  ai: {
    providers: number;
    smartSaving: boolean;
    timeoutSeconds: number;
    /**
     * 思考档位（对应 UserSettings.ThinkMode / ThinkBarEnabled / …）。
     * mode：auto=跟随 AI（默认，不摆手动开关，这一轮要不要深入想由那次模型调用自己给）、
     * on=总是开（按 tiers 与 paramValues 里当前档位强制注入）、off=总是关（一律不注入，AI 也不能抬档）。
     */
    think: {
      mode: ThinkMode;
      bar: boolean;
      quick: boolean;
      tiers: number;
      labels: string;
      paramKey: string;
      paramValues: string;
    };
  };
  memory: { windowDays: number; contextLimit: string };
  ui: {
    orientation: 'auto' | 'landscape' | 'portrait';
    chatStyle: 'bubble' | 'galgame';
    difficulty: 'easy' | 'normal' | 'hard';
  };
  platform: { petIdleMinutes: number; preferDiscreteGpu: boolean };
  integrations: { qq: boolean; wechat: boolean; mcp: boolean };
  life: { notifications: boolean; weatherCity: string; customWeatherSource: boolean };
  data: { skillsInstalled: boolean };
  /**
   * 桌宠设置（UserSettings 的 Pet* 字段）。设置页每一行都写在这里，
   * 宿主收到 settings.patch 后 Apply + Persist，桌宠那边下一次读设置就是新值。
   */
  pet: {
    scale: number;
    fontSize: number;
    glow: number;
    fps: number;
    fpsLock: boolean;
    bubbleSpeed: number;
    statusBubble: boolean;
    inputBubble: boolean;
    typingSound: boolean;
    /** 悬停按钮的 id 顺序（talk/think/pet/purr/walk/sleep/settings/home，最多 6 个）。 */
    hoverButtons: string[];
    /** 绑定的角色 id；空 = 跟随当前存档主角。 */
    characterId: string;
    doubleClick: string;
    /** off = 站着不动；roam = 在屏幕底沿来回走。 */
    walking: string;
    sfx: { tap: number; typing: number; purr: number; speak: number };
    purrSeconds: number;
    rememberPosition: boolean;
    /** 记下的锚点（虚拟桌面物理像素）；null = 从没记过。 */
    anchorX: number | null;
    anchorY: number | null;
    hideOnFullscreen: boolean;
    crossScreen: boolean;
    idleMinutes: number;
    thinkMode: string;
    thinkInterval: number;
    speakReplies: boolean;
    voice: string;
    pitch: number;
    rate: number;
    respond: string;
    selfConfig: boolean;
    language: string;
  };
};

/** settings.set 的载荷按 key 收窄，写错类型在编译期就报。 */
export type SettingEdit =
  | { key: 'text.scale'; value: number }
  | { key: 'story.autoSave'; value: boolean }
  | { key: 'language.locale'; value: SettingsValues['language']['locale'] };

/** 一条记得的事（C# 的 HumanMemoryEntry，取页面上用得到的字段）。 */
/**
 * 主设定 × 副设定对比（C# 的 Comparison 投影）。
 * 没有这个角色时只有一个 exists=false：宁可少给一屏，也不给一屏「（空）」装作读到了。
 */
export type SubProfileView =
  | { exists: false; charId: string }
  | {
      exists: true;
      charId: string;
      name: string;
      mainPersonality: string;
      mainDescription: string;
      subPersonality: string;
      subDescription: string;
      tone: string;
      notes: string[];
      driftCount: number;
      lastReason: string;
      updatedAt: string;
      history: { at: string; reason: string; tone: string; notes: string[] }[];
    };

/** 一张取景照片（未绑 / 街道 / 室内）。 */
export type MapPhotoRow = {
  id: string;
  url: string;
  binding: string;
  bindingText: string;
  streetId: string;
  streetT: number;
  targetSceneId: string;
  floor: number | null;
  unit: string;
  doorRef: string;
  order: number;
};

export type MapPhotosView = {
  photos: MapPhotoRow[];
  streets: { id: string; name: string }[];
  scenes: { id: string; name: string; floor: number | null; unit: string }[];
};

/** 一条流程图规则（人话版的触发 / 条件 / 动作）。 */
export type FlowRuleRow = {
  id: string;
  name: string;
  enabled: boolean;
  trigger: string;
  triggerKey: string;
  triggerText: string;
  when: string;
  then: string;
  actions: number;
  cooldown: number;
  note: string;
};

/** 角色身上挂着的一条心理状况。 */
export type MentalStateRow = {
  id: string;
  name: string;
  severity: number;
  severityText: string;
  stability: number;
  since: string;
  note: string;
};

/** 桌宠包里的一个状态。 */
export type PetPackStateRow = {
  id: string;
  name: string;
  frames: number;
  fps: number;
  complete: boolean;
  previewUrl: string;
};

/** 地图检索的一条结果（前端把它原样送回 map.build / map.adopt，宿主不存悬空状态）。 */
export type MapHitRow = {
  name: string;
  adminPath: string;
  kind: string;
  placeId: string;
  latitude: number;
  longitude: number;
  source: string;
  sourceLabel: string;
  south: number;
  west: number;
  north: number;
  east: number;
  hasBox: boolean;
  title: string;
  subtitle: string;
  boxWidthMeters: number;
  boxHeightMeters: number;
};

export type MapBuildView = {
  roads: number;
  buildings: number;
  namedPlaces: number;
  junctions: number;
  regions: number;
  extent: string;
  warning: string;
  truncated: boolean;
  scaleText: string;
  sceneCount: number;
  message: string;
};

/** 一个形象包（部件/服装/配色/动作的计数）。 */
export type FigurePackRow = {
  id: string;
  name: string;
  parts: number;
  outfits: number;
  schemes: number;
  motions: number;
};

export type FigureCharacterRow = { id: string; name: string; figurePackId: string };

export type FigureListView = {
  packs: FigurePackRow[];
  characters: FigureCharacterRow[];
  hasVideoFrames: boolean;
};

/** 一档用量：调用次数、四类 token、花费与平均每百万 token 的价。 */
export type UsageSpanRow = {
  calls: number;
  prompt: number;
  completion: number;
  cachedInput: number;
  cachedOutput: number;
  cost: number;
  billed: number;
  pricePerMillion: number;
};

export type UsageModelRow = {
  model: string;
  calls: number;
  prompt: number;
  completion: number;
  cachedInput: number;
  cachedOutput: number;
  cost: number;
};

export type UsageCharacterRow = UsageModelRow & { name: string; id: string };

export type UsageDayRow = {
  day: string;
  calls: number;
  prompt: number;
  completion: number;
  cachedInput: number;
  cachedOutput: number;
  cost: number;
};

export type UsageHeatRow = { weekday: number; hour: number; tokens: number; calls: number };

export type UsagePriceRow = {
  model: string;
  input: number;
  output: number;
  cachedInput: number;
  cachedOutput: number;
};

export type UsageStatsView = {
  hasPrices: boolean;
  overview: { today: UsageSpanRow; last7: UsageSpanRow; all: UsageSpanRow };
  byModel: UsageModelRow[];
  byCharacter: UsageCharacterRow[];
  byDay: UsageDayRow[];
  heat: UsageHeatRow[];
  prices: UsagePriceRow[];
};

/** 素材库的一件背景（MP4 用自己的首帧当缩略图）。 */
export type MaterialBackground = {
  id: string;
  name: string;
  format: string;
  isVideo: boolean;
  url: string;
  thumbUrl: string;
};

/** 素材库的一首音乐。 */
export type MaterialMusic = { id: string; name: string; format: string; durationMs: number; url: string };

/** 素材库两张表 + 两个落盘目录。 */
export type MaterialList = {
  backgrounds: MaterialBackground[];
  music: MaterialMusic[];
  roots: { backgrounds: string; audio: string };
};

/** 关系网里的一个点（坐标已摊到 900×600 的画布上）。 */
export type GraphNodeRow = {
  id: string;
  label: string;
  kind: string;
  kindText: string;
  net: string;
  x: number;
  y: number;
  depth: number;
  salience: number;
  source: string;
};

/** 关系网里的一条联系。 */
export type GraphEdgeRow = { from: string; to: string; kind: string; kindText: string; weight: number; source: string };

/** 一片网：TA 脑子里挨得最近的一坨概念。 */
export type GraphNetRow = {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  count: number;
  dominant: string;
  isLoose: boolean;
};

/** 关系网的参数模型（这张网怎么算）。 */
export type GraphParams = {
  k: number;
  fan: number;
  hop: number;
  halfLife: number;
  permanent: number;
  floor: number;
};

/** 一次取网：节点、边、分片、参数、底账计数。 */
export type GraphView = {
  charId: string;
  canvas: { width: number; height: number };
  nodes: GraphNodeRow[];
  edges: GraphEdgeRow[];
  nets: GraphNetRow[];
  hidden: number;
  params: GraphParams;
  stats: { turns: number; terms: number; pairs: number; backend: string; links: number };
};

/** 量化模型找到的一行：像不像（余弦）、有没有共现证据（nPMI）、见过几轮、靠哪个词算的。 */
export type QuantMatchRow = { term: string; cosine: number; npmi: number; turns: number; via: string };

export type MemorySearchHit = {
  id: string;
  text: string;
  kind: string;
  core: boolean;
  trauma: boolean;
  score: number;
  why: string;
  tags: string[];
  createdAt: string;
};

export type MemoryEntryRow = {
  id: string;
  text: string;
  kind: string;
  core: boolean;
  trauma: boolean;
  importance: number;
  recallCount: number;
  tags: string[];
  createdAt: string;
};

/** 展示案的一步（C# 的 ShowcaseStep，Web 端只编辑对话）。 */
export type ShowcaseStepRow = { type: string; speaker: string; text: string; cgPath: string };

/** 一整案。 */
export type ShowcaseScript = {
  id: string;
  name: string;
  description: string;
  characterId: string;
  characterName: string;
  backgroundPath: string;
  updatedAt: string;
  steps: ShowcaseStepRow[];
};

/** 地图里的一页场景（C# 的 MapScene，只取画面上用得到的字段）。 */
export type MapSceneRow = {
  id: string;
  name: string;
  note: string;
  background: string;
  backgroundColor: string;
  x: number;
  y: number;
};

/** 一个地点（一组场景）。 */
export type MapLocationRow = {
  id: string;
  name: string;
  parentId: string;
  note: string;
  x: number;
  y: number;
  scenes: MapSceneRow[];
};

/** 一条连线。A / B 是场景或临时节点的 id。 */
export type MapEdgeRow = { id: string; a: string; b: string; kind: string; note: string };

/** 商店的一件商品（C# 的 Models/ShopItem，只取页面上真的用得到的字段）。 */
export type ShopItemRow = {
  id: string;
  name: string;
  category: string;
  desc: string;
  price: number;
  ticket: boolean;
  owned: number;
  merchant: string;
  emoji: string;
};

/** 云存档里的一份远端存档（C# 的 CloudSaveEntry）。 */
export type CloudSaveRow = {
  key: string;
  saveId: string;
  name: string;
  device: string;
  savedAtUtc: string;
  sizeBytes: number;
  currentDevice: boolean;
  existsLocally: boolean;
};

/** 一行一个方法：params 是请求的载荷，result 是 ok 时的载荷。 */
export type Requests = {
  'ui.ready': { params: Record<string, never>; result: { ok: boolean } };
  'ui.tokens': {
    params: Record<string, never>;
    result: { tokens: TokenMap; theme: 'dark' };
  };
  'settings.get': {
    params: Record<string, never>;
    /** values 为 null = 后端还没注册任何设置项（空状态） */
    result: { values: SettingsValues | null; save: SaveSummary | null };
  };
  'settings.set': {
    params: SettingEdit;
    result: { values: SettingsValues };
  };
  /** 一次改多组设置；键是白名单里的路径（sound.bgm / ui.chatStyle / life.notifications …）。 */
  'settings.patch': {
    params: { patch: Record<string, string | number | boolean> };
    result: { values: SettingsValues };
  };
  'appearance.get': {
    params: Record<string, never>;
    /** appearance 为 null = 这套设备还没有下发外观（空状态） */
    result: { appearance: Appearance | null };
  };
  'appearance.set': {
    params: { appearance: Appearance };
    result: { appearance: Appearance };
  };
  /**
   * 应用与宿主信息。`run` 回答「现在有没有在跑一份存档」——
   * 系在存档上的入口（QQ、论坛、监测）靠它决定出不出现，没存档就没有 TA 的状态可看。
   */
  /**
   * 语音：能不能听、听一句、停掉这一句、念一段。
   * status 决定按钮可不可点（不能点就把 note 原样摆出来），listen 等一句话再回文字，
   * 没听出字时 text 为空、note 说原因（没麦、没授权、没说话）。speak 交给宿主的朗读引擎。
   */
  'voice.status': {
    params: { shell?: ChatShell };
    result: { sttEnabled: boolean; sttEngine: string; ttsEnabled: boolean; ttsEngine: string; canListen: boolean; note: string };
  };
  'voice.listen': {
    params: { shell?: ChatShell; characterId?: string };
    result: { characterId: string; text: string; note: string };
  };
  'voice.cancel': {
    params: Record<string, never>;
    result: { stopped: boolean };
  };
  'voice.speak': {
    params: { text: string; characterId?: string };
    result: { ok: boolean };
  };
  'app.info': {
    params: Record<string, never>;
    result: {
      name: string;
      version: string;
      build: string;
      platform: string;
      kind: string;
      webView: { engine: string; version: string };
      dev: string;
      debug: boolean;
      /**
       * 这一扇窗是什么角色：`main` 是最初那扇主窗，`sub` 是独立窗（手机这类，`key` 是它的路由名）。
       * 全局提醒（启动自检、她发来一条）只由 `main` 弹；独立窗只更新角标。
       * 老宿主没有这个字段 —— 读不到就当 `main`，宁可多弹一次，也不让主窗悄悄少一条。
       */
      window?: { role: 'main' | 'sub'; key?: string };
      /** active=false 时 saveId 与 character 都是空串 */
      run: { active: boolean; saveId: string; character: string };
    };
  };
  /** 退出整个应用（标题页脚那颗「退出游戏」）。退不掉时 quitting=false，前端把原因留在页上。 */
  'app.quit': {
    params: Record<string, never>;
    result: { quitting: boolean };
  };
  /** 用系统浏览器打开一条 http(s) 链接（赞助页、主页这类外链）。 */
  'app.openUrl': { params: { url: string }; result: { opened: boolean } };
  /** 选一个 .zip 资料包交给宿主：按内容判断是角色 / 存档 / 插件 / 素材。 */
  'import.zip': {
    params: Record<string, never>;
    result: { ok: boolean; cancelled: boolean; kind: string; message: string };
  };
  /** 选一个目录，把存档整份备份过去。 */
  'save.backup': {
    params: Record<string, never>;
    result: { ok: boolean; cancelled: boolean; count: number; message: string };
  };
  /** 立刻做一次云存档双向同步。 */
  'cloud.sync': { params: Record<string, never>; result: { ok: boolean; message: string } };
  /** 试听桌宠音效：tap / typing / purr（走桌宠自己的播放通道）。 */
  'pet.sfx': { params: { category: 'tap' | 'typing' | 'purr' }; result: { played: boolean; category: string } };
  /**
   * 桌宠位置锚点：get 只读，capture 把角色当前在桌面上的位置记下来（角色没贴桌面时 ok=false），
   * clear 抹掉记过的锚点。坐标是虚拟桌面物理像素，可负。
   */
  'pet.anchor': {
    params: { action: 'get' | 'capture' | 'clear' };
    result: { ok: boolean; x: number | null; y: number | null; remembered: boolean; message: string };
  };
  /** 记忆：列全部 / 手动记一条 / 钉核心 / 链式回忆。 */
  /** 存档：分一档（原档不动）与导出一档（.wbsave 走系统保存对话框）。 */
  'save.branch': { params: { id: string; label?: string }; result: { ok: boolean; id: string; label: string; message: string } };
  'save.export': {
    params: { id: string };
    result: { ok: boolean; cancelled: boolean; fileName: string; path?: string; sizeLabel: string; message: string };
  };
  'memory.list': { params: { charId: string }; result: { charId: string; entries: MemoryEntryRow[] } };
  'memory.add': { params: { charId: string; text: string }; result: { ok: boolean; id: string; text: string } };
  'memory.core': {
    params: { charId: string; id: string; core: boolean };
    result: { ok: boolean; id: string; core: boolean };
  };
  /** 标签表：人工加一个标签 / 删掉一个。 */
  'memory.tag.add': { params: { charId: string; tag: string; subject?: string }; result: { ok: boolean; tag: string; subject: string } };
  'memory.tag.remove': { params: { charId: string; tag: string }; result: { ok: boolean; tag: string } };
  /** 搜事件：宿主检索（话里 / 标签 / 联想 / 情绪 / 日期），每条带回命中理由。 */
  'memory.search': {
    params: { charId: string; query?: string };
    result: { charId: string; query: string; hits: MemorySearchHit[] };
  };
  /** 忘掉一条（不可恢复）与给一段创伤降温（内容保留，情绪强度下调）。 */
  'memory.forget': { params: { charId: string; id: string }; result: { ok: boolean; id: string } };
  'memory.heal': {
    params: { charId: string; id: string; eventKind?: string };
    result: { ok: boolean; id: string; message: string; stage: number; intensity: number };
  };
  'memory.chain': {
    params: { charId: string; clue: string };
    result: { ok: boolean; hits: { id: string; text: string; score: number; why: string; depth: number }[]; summary: string };
  };
  /** 展示案：读一案 / 保存（改名与整段替换步骤）/ 新建 / 删除。 */
  'showcase.get': { params: { id: string }; result: ShowcaseScript };
  'showcase.save': {
    params: { id: string; name?: string; description?: string; steps?: { speaker: string; text: string }[] };
    result: ShowcaseScript;
  };
  'showcase.create': { params: { name?: string }; result: { id: string; name: string } };
  'showcase.delete': { params: { id: string }; result: { id: string; deleted: boolean } };
  /** 整张场景图：地点 → 场景、连线、当前位置。 */
  'map.state': {
    params: Record<string, never>;
    result: {
      name: string;
      currentSceneId: string;
      startSceneId: string;
      metersPerUnit: number;
      locations: MapLocationRow[];
      edges: MapEdgeRow[];
      transits: { id: string; x: number; y: number }[];
    };
  };
  /** 走到某页场景：找路与行走都在宿主里，这里回路线与预计秒数。 */
  'map.travel': {
    params: { id: string };
    result: { ok: boolean; route: string[]; seconds: number; message?: string };
  };
  /** 商店：整张货架 + 钱包 + 战绩。 */
  'shop.catalog': {
    params: Record<string, never>;
    result: { coins: number; wallet: string; record: string; syncRepo: string; items: ShopItemRow[] };
  };
  /** 买 / 送 / 用：三件事都由宿主做，前端只把回的原话上屏。 */
  'shop.buy': { params: { id: string }; result: { ok: boolean; message: string; coins: number; owned: number } };
  'shop.gift': { params: { id: string }; result: { ok: boolean; message: string; coins: number; owned: number } };
  'shop.use': { params: { id: string }; result: { ok: boolean; message: string; coins: number; owned: number } };
  'shop.generate': { params: { prompt: string }; result: { ok: boolean; message: string; coins: number } };
  'shop.sync': { params: { repo?: string }; result: { ok: boolean; message: string; repo: string } };
  /** 云存档：远端清单 / 取回一份。 */
  'cloud.list': {
    params: Record<string, never>;
    result: { ok: boolean; message: string; deviceName: string; lastSyncUtc: string; saves: CloudSaveRow[] };
  };
  'cloud.pull': { params: { key: string }; result: { ok: boolean; message: string } };
  /** 本局设定：这一局绑的世界与用户人设。 */
  'run.settings.get': {
    params: Record<string, never>;
    result: { active: boolean; saveId: string; character: string; worldId: string; worldName: string; persona: string };
  };
  'run.settings.update': {
    params: { worldId?: string; worldName?: string; persona?: string };
    result: { worldId: string; worldName: string; persona: string };
  };
  'nav.open': {
    params: { route: string };
    result: { accepted: boolean };
  };
  'nav.back': {
    params: { from: string };
    result: { accepted: boolean };
  };
  /**
   * 把一条路由交给**主窗口**打开（手机那扇窄窗里点「QV」「角色库」这类格子）。
   * 主窗不在、或它的前端还没加载完时 ok=false，手机页退回页内导航并在页脚说原因。
   */
  'nav.openMain': {
    params: { route: string };
    result: { ok: boolean; route?: string; reason?: string };
  };
  /** 把一页搬进自己的窗口（手机、关系网这类「旁边摊一扇」的页）。开不了窗时 opened=false。 */
  'window.open': {
    params: { route: string; title?: string; width?: number; height?: number };
    result: { opened: boolean; route?: string; reason?: string };
  };
  /** 关掉自己那扇窗（窗里的「←」）。主窗不关。 */
  'window.close': {
    params: Record<string, never>;
    result: { closed: boolean };
  };
  /** 真的存档表，按保存时间倒序。 */
  'saves.list': {
    params: Record<string, never>;
    result: { slots: SaveRow[] };
  };
  /**
   * 真的把这一档载入当前局（SaveManager.Load）。
   * loaded=false 且 needsConfirm=true = 存档能打开但核心状态整段重建过，先停在原地让用户确认；
   * 读不出来时整条应答失败，error.message 是宿主给的原话。
   */
  'save.load': {
    params: { id: string };
    result: { id: string; loaded: boolean; needsConfirm: boolean; note: string };
  };
  /** 开新的一局：重置局面、定主角、分新档号、把这一档的人设/世界整理成记忆、落盘。 */
  'save.new': {
    params: {
      characterId: string;
      label?: string;
      worldId?: string;
      worldName?: string;
      persona?: string;
      /** true = 把 chatimport.preview 暂存的那份聊天记录写进这一局（记忆、关系网、初始好感信任）。 */
      importChat?: boolean;
    };
    result: { id: string; characterId: string; character: string; label: string; importText?: string };
  };
  /** 改写 meta.Label 并原子回写；写不进去整条应答失败。 */
  'save.rename': {
    params: { id: string; label: string };
    result: { id: string; label: string };
  };
  /** 删掉这一档；文件本来就不在时整条应答失败（不谎报已删）。 */
  'save.delete': {
    params: { id: string };
    result: { id: string; deleted: boolean };
  };
  /** 这一档的插件/工具/角色白名单（存进这份存档的 state.permissions）。 */
  'save.rules.get': {
    params: { id?: string };
    result: SaveRules;
  };
  /** 把白名单写进这一档；写回失败整条应答失败，原有规则不变。 */
  'save.rules.set': {
    params: { id?: string; rules: SaveRulesEdit };
    result: { id: string; saved: boolean; rules: SaveRulesEdit };
  };
  /** 微信 / QQ 的会话名册：显式好友在前，这一档其余角色补在后面。 */
  'chat.contacts': {
    params: { shell?: ChatShell };
    result: {
      contacts: ChatContactRow[];
      /** 默认会话对象（没有会话时是 null） */
      partner: { id: string; name: string } | null;
      /** 顶栏那句模式：真接入 / 本地陪聊 */
      modeLabel: string;
    };
  };
  /** 加微信好友：名字照角色库解析（Id / 名字 / 昵称都认），备注随联系人落盘。
   *  已经加过的人 added=false 并给出源码那句提示，不覆盖备注；没有当前档整条应答失败。 */
  'chat.contact.add': {
    params: { name: string; note?: string };
    result: { id: string; name: string; added: boolean; message: string };
  };
  /** 从好友表里删掉一位（不可撤销）。删不掉时整条应答失败，原因在 error.message。 */
  'chat.contact.remove': {
    params: { id: string };
    result: { id: string; message: string };
  };
  /**
   * 未读总数（顶栏「手机」的小点、手机桌面与 Dock 的 QV 角标）。
   * byContact 只列有未读的人；total 是它们的和。没读够 0 条时就是一张空表 —— 不画角标。
   */
  'chat.unread.summary': {
    params: Record<string, never>;
    result: { total: number; byContact: { id: string; count: number }[] };
  };
  /** 一段会话的历史，倒着分页：before 传上一次的 nextBefore，空 = 最新一页。 */
  'chat.history': {
    params: { shell?: ChatShell; characterId?: string; before?: string; limit?: number };
    result: { characterId: string; messages: ChatRow[]; hasMore: boolean; nextBefore: string | null };
  };
  /** 真的把这句话送进聊天引擎，拿到回复再落盘。失败时整条应答失败，原因在 error.message。 */
  'chat.send': {
    params: { shell?: ChatShell; characterId?: string; text: string };
    result: { characterId: string; user: ChatRow; reply: ChatRow };
  };
  /** 弹宿主的选图/选文件框，把选中的文件存成一条媒体消息（拷进 assets/chat/，与 chat.send 同一条落盘路径）。
   *  文件存不进去整条应答失败；用户在选图框里点了取消是 canceled: true，不是失败。 */
  'chat.attach': {
    params: { shell?: ChatShell; characterId?: string; kind: ChatMediaKind };
    result: { canceled: boolean; id: string; kind: ChatMediaKind; url: string; fileName: string; size: number };
  };
  /** 用系统默认程序打开一条文件消息里的那个文件；消息不在会话里或文件已不在素材夹里都整条失败。 */
  'chat.openMedia': {
    params: { shell?: ChatShell; characterId?: string; id: string };
    result: { opened: boolean; path: string };
  };
  /** 把表情库里的一张图发进这一格会话（落盘与 chat.attach 同一条路：拷进素材夹 → 按 sticker 落一条消息）。
   *  表情库里没有这张、文件不在了整条失败；发出去的那条消息 Text 仍是「[表情]」，只认文字的老读法照旧。 */
  'chat.sendSticker': {
    params: { shell?: ChatShell; characterId?: string; stickerId: string };
    result: { stickerId: string; message: ChatRow };
  };
  /** 表情面板要的分组 + 最近用过的表情 Id（最近的在前）。库是空的时候 groups 是空数组。
   *  分组只有 StickerLibrary 现有的那一个「我的表情包」——库本身没有分组概念，桥不造组。 */
  'stickers.list': {
    params: Record<string, never>;
    result: {
      groups: { id: string; name: string; items: { id: string; url: string; name: string }[] }[];
      recent: string[];
    };
  };
  /** 弹宿主的选择框按 kind 收表情：folder = 整个文件夹（含子目录）、zip = 一个压缩包、file = 若干图片。
   *  去重 / 格式校验沿用 StickerLibrary.ImportAsync；added + skipped 就是这次碰到的张数。点了取消是 canceled: true。 */
  'stickers.import': {
    params: { kind: 'folder' | 'file' | 'zip' };
    result: { canceled: boolean; added: number; skipped: number; groupId: string };
  };
  /** 纯色底那十颗色板：直接来自 DesignSystem 的调色板 XAML，前端不再自带一份。 */
  'palette.swatches': {
    params: Record<string, never>;
    result: {
      /** 五套预设配色（presets），预览色块用它们的两颗算好的颜色 */
      presets: PalettePreset[];
      /** 纯色底那十颗（swatches） */
      swatches: { hex: string; name: string }[];
    };
  };
  /** 现在用着的是哪一套预设配色（前端载入时对一次选中态）。 */
  'palette.get': {
    params: Record<string, never>;
    result: { preset: string };
  };
  /**
   * 换一套预设配色：后端换种子 → Publish 重算 → 落盘。
   * 应答里的 tokens 是**重发之后**的那一份，前端拿它当场刷 :root；
   * 写不进盘时整条应答失败（error.message 就是可以上屏的原因），后端已退回原来那套。
   */
  'palette.set': {
    params: { id: string };
    result: { id: string; name: string; note: string; tokens: TokenMap };
  };
  /** 一个角色的全部细节：档案 + 状态 + 立绘清单。null = 没有这个角色。 */
  'characters.get': {
    params: { id: string };
    result: {
      id: string;
      name: string;
      nickname: string;
      gender: string;
      age: number | null;
      catchphrase: string;
      avatarUrl: string;
      outfit: string;
      emotion: string;
      affection: number;
      trust: number;
      energy: number;
      emotions: { outfit: string; emotion: string; url: string }[];
    } | null;
  };
  /** 设置里的 AI 厂商与模型（绝不含密钥）。 */
  'ai.providers': {
    params: Record<string, never>;
    result: {
      providers: {
        /** 厂商 id：启停与删除都靠它，桌面端改了以后 id 会变，所以每次重读。 */
        id: string;
        name: string;
        endpoint: string;
        enabled: boolean;
        timeoutSeconds: number;
        keyCount: number;
        models: {
          model: string;
          label: string;
          enabled: boolean;
          vision: boolean;
          tools: boolean;
          json: boolean;
          contextWindow: number;
        }[];
      }[];
    };
  };
  /**
   * 解析一份聊天记录（选文件 pick:true，或直接给 text）并暂存结果。
   * 读不出任何对话时整条应答失败，error.message 是宿主原话；用户取消选文件是 cancelled:true。
   */
  'chatimport.preview': {
    params: { charId: string; text?: string; pick?: boolean };
    result: ChatImportPreviewView;
  };
  /** 接一家 OpenAI 兼容厂商：端点必填，密钥一行一枚（可多枚轮换），可顺带挂首款模型。 */
  'ai.provider.add': {
    params: { name?: string; url: string; keys: string; model?: string; timeoutSeconds?: number };
    result: { ok: boolean; id: string; message: string };
  };
  /** 启停一家厂商：关掉的不参与轮换。 */
  'ai.provider.toggle': {
    params: { id: string; enabled: boolean };
    result: { ok: boolean; enabled: boolean; message: string };
  };
  /** 删掉一家厂商（连带它的模型与密钥，不可恢复）。 */
  'ai.provider.remove': { params: { id: string }; result: { ok: boolean; message: string } };
  /** 已装插件。 */
  'plugins.list': {
    params: Record<string, never>;
    result: {
      plugins: {
        id: string;
        name: string;
        version: string;
        description: string;
        author: string;
        enabled: boolean;
        permissions: string[];
        settingsIssue: string;
        missing: string[];
      }[];
    };
  };
  /** 取景照片：列（含街道与户型选项）、导入、绑定、删除；取景包导出导入。 */
  'map.photos.list': { params: Record<string, never>; result: MapPhotosView };
  'map.photos.import': { params: Record<string, never>; result: { canceled: boolean; added: number; message: string } };
  'map.photos.bind': {
    params: { id: string; binding: 'street' | 'indoor'; streetId?: string; streetT?: number; targetSceneId?: string };
    result: { ok: boolean; id: string; binding: string; message: string };
  };
  'map.photos.remove': { params: { id: string }; result: { ok: boolean; id: string } };
  'map.captures.export': { params: Record<string, never>; result: { ok: boolean; cancelled: boolean; message: string } };
  'map.captures.import': { params: Record<string, never>; result: { ok: boolean; cancelled: boolean; message: string } };
  /** 流程图规则：列、试跑、存、删。 */
  'flows.list': { params: Record<string, never>; result: { rules: FlowRuleRow[]; triggers: { id: string; text: string }[] } };
  'flows.run': { params: { nameOrId: string }; result: { ok: boolean; message: string } };
  'flows.save': {
    params: {
      id?: string;
      name: string;
      enabled?: boolean;
      trigger?: string;
      triggerKey?: string;
      cooldown?: number;
      note?: string;
      actions?: { kind: 'notify' | 'state'; text: string; key?: string }[];
    };
    result: { ok: boolean; rule: FlowRuleRow };
  };
  'flows.delete': { params: { id: string }; result: { ok: boolean; id: string } };
  /** 心理状况：列、加/改、摘掉。 */
  'mental.list': { params: { charId: string }; result: { charId: string; states: MentalStateRow[] } };
  'mental.set': {
    params: { charId: string; condition: string; severity?: number; note?: string };
    result: { ok: boolean; message: string };
  };
  'mental.remove': { params: { charId: string; condition: string }; result: { ok: boolean } };
  /** 桌宠动画：读包状态、生成整套、取消。 */
  'pet.studio.state': {
    params: { charId: string };
    result: { charId: string; cadence: string; pack: { exists: boolean; states: PetPackStateRow[] } };
  };
  'pet.studio.generate': {
    params: { charId: string };
    result: { ok: boolean; cancelled: boolean; message: string; frames?: number };
  };
  'pet.studio.cancel': { params: Record<string, never>; result: { ok: boolean; message: string } };
  /** 地图生成器：检索一片地方、数它的道路与建筑、落地成这一局的地图、JSON 导入导出、补背景。 */
  'map.search': { params: { query: string }; result: { query: string; hits: MapHitRow[]; note: string; message: string } };
  'map.amapKey.set': { params: { key: string }; result: { ok: boolean; hasKey: boolean; message: string } };
  'map.build': { params: MapHitRow & { radius?: number; useBox?: boolean }; result: MapBuildView };
  'map.adopt': {
    params: MapHitRow & { radius?: number; useBox?: boolean };
    result: { ok: boolean; message: string; sceneCount: number };
  };
  'map.importJson': { params: Record<string, never>; result: { ok: boolean; cancelled: boolean; message: string } };
  'map.exportJson': { params: Record<string, never>; result: { ok: boolean; cancelled: boolean; message: string } };
  'map.background.fill': {
    params: { limit?: number };
    result: { done: number; failed: number; total: number; message: string };
  };
  /** 形象包：列表、渲染预览、导入 zip、删除、绑定/解绑、导入动作、AI 生成部件。 */
  'figures.list': { params: Record<string, never>; result: FigureListView };
  'figures.preview': {
    params: { packId: string; outfitId?: string; schemeId?: string; emotion?: string; motionId?: string; frame?: number };
    result: { packId: string; url: string };
  };
  'figures.import': {
    params: { overwrite?: boolean };
    result: { canceled: boolean; needsOverwrite: boolean; id: string; message: string };
  };
  'figures.delete': { params: { packId: string }; result: { ok: boolean; packId: string } };
  'figures.bind': { params: { charId: string; packId: string }; result: { ok: boolean; charId: string; packId: string } };
  'figures.unbind': { params: { charId: string }; result: { ok: boolean; charId: string } };
  'figures.motion.importFrames': {
    params: { packId: string; motionId?: string; fps?: number; loop?: boolean };
    result: { canceled: boolean; message: string; frames: number };
  };
  'figures.motion.importVideo': {
    params: { packId: string; motionId?: string; fps?: number; loop?: boolean };
    result: { canceled: boolean; message: string; frames: number };
  };
  'figures.generate': {
    params: { packId: string; prompt: string; name?: string; rows?: number; columns?: number; slot?: string };
    result: { ok: boolean; packId: string; message: string; files: number };
  };
  /** 平行宇宙：把一本书读成一个世界（慢，要按长超时发），以及删掉一份。 */
  'novels.import': {
    params: Record<string, never>;
    result: { canceled: boolean; id: string; title: string; characters?: number; events?: number; message: string };
  };
  'novels.delete': { params: { id: string }; result: { ok: boolean; id: string } };
  /**
   * 平行宇宙的本地演出：取一节剧本、回答一节、从原文里抽某人的设定。
   * 三条都不经模型 —— 剧本是导入时摘出来的分支，回答是本地文本匹配。
   */
  'novels.play': {
    params: { id: string; node?: number };
    result: {
      id: string;
      title: string;
      titleCharacters: string[];
      index: number;
      total: number;
      narration: string;
      options: string[];
      ended: boolean;
      anchor: string;
    };
  };
  'novels.answer': {
    params: { id: string; node: number; text?: string; option?: number };
    result: {
      matched: boolean;
      matchedOption: number;
      how: string;
      reply: string;
      note: string;
      next: {
        index: number;
        total: number;
        narration: string;
        options: string[];
        ended: boolean;
        anchor: string;
      };
    };
  };
  'novels.character': {
    params: { id: string; name: string };
    result: {
      name: string;
      title: string;
      fromSource: boolean;
      sourceMissing: boolean;
      sourceLength: number;
      mentions: number;
      quotes: string[];
      relations: { name: string; count: number }[];
      events: string[];
      branches: string[];
    };
  };
  /** 用量账本：一页的统计、录单价、导出 CSV。 */
  'usage.stats': { params: { days?: number }; result: UsageStatsView };
  'usage.price.set': {
    params: { model: string; input?: number; output?: number; cachedInput?: number; cachedOutput?: number };
    result: { ok: boolean; model: string; message: string };
  };
  'usage.export': { params: Record<string, never>; result: { ok: boolean; cancelled: boolean; fileName: string; path?: string; message: string } };
  /** 主界面那三下：摸头 / 拥抱 / 亲吻（亲吻有 40% 好感门槛，够不着就 refused）。 */
  'game.touch': {
    params: { kind: 'headpat' | 'hug' | 'kiss'; charId?: string };
    result: { ok: boolean; refused: boolean; kind: string; line: string; reason?: string; affection: number; gained: number };
  };
  /** 素材库：列表、导入背景、导入音乐、改名、删除。 */
  'materials.list': { params: Record<string, never>; result: MaterialList };
  'materials.importBackground': { params: Record<string, never>; result: { canceled: boolean; id: string; message: string } };
  'materials.importMusic': { params: Record<string, never>; result: { canceled: boolean; id: string; message: string } };
  'materials.rename': { params: { kind: string; id: string; name: string }; result: { ok: boolean; id: string; name: string } };
  'materials.delete': { params: { kind: string; id: string }; result: { ok: boolean; id: string } };
  /** 关系网：取整张网、原始 JSON、补线、连/断/调权重、忘掉一个点、存参数、量化检索。 */
  'memory.graph': { params: { charId: string }; result: GraphView };
  'memory.graph.json': { params: { charId: string }; result: { charId: string; json: string } };
  'memory.graph.weave': { params: { charId: string }; result: { charId: string; written: number } };
  'memory.graph.link': {
    params: { charId: string; fromId: string; toId: string; kind?: string };
    result: { ok: boolean; fromId: string; toId: string; kind: string; kindText: string };
  };
  'memory.graph.unlink': {
    params: { charId: string; fromId: string; toId: string };
    result: { ok: boolean; fromId: string; toId: string; message: string };
  };
  'memory.graph.weight': {
    params: { charId: string; fromId: string; toId: string; weight: number };
    result: { ok: boolean; fromId: string; toId: string; weight: number };
  };
  'memory.graph.forget': { params: { charId: string; nodeId: string }; result: { ok: boolean; nodeId: string } };
  'memory.graph.params': { params: { charId: string } & Partial<GraphParams>; result: { ok: boolean; params: GraphParams } };
  'memory.graph.quant': {
    params: { charId: string; text: string };
    result: { charId: string; text: string; backend: string; matches: QuantMatchRow[] };
  };
  /** 开发者展示案。 */
  'showcases.list': {
    params: Record<string, never>;
    result: {
      showcases: {
        id: string;
        name: string;
        description: string;
        characterName: string;
        steps: number;
        backgroundUrl: string;
        updatedAt: string;
      }[];
    };
  };
  /** 平行宇宙（导入的小说世界）。 */
  'novels.list': {
    params: Record<string, never>;
    result: {
      novels: {
        id: string;
        title: string;
        summary: string;
        characters: string[];
        branches: number;
        importedAt: string;
      }[];
    };
  };
  /** 世界书（世界树）。 */
  'worldbook.list': {
    params: Record<string, never>;
    result: {
      worlds: { id: string; title: string; description: string; mode: string; characters: number; createdAt: string }[];
    };
  };
  /** 开一局（默认五子棋）；棋盘、AI 问候、记谱都在宿主 MiniGameEngine 里。 */
  'game.start': {
    params: { kind?: string; charId?: string };
    result: { ok: boolean; kind: string; message: string; board: GameBoardView };
  };
  /** 落子/走子：{r,c} 0 起；走子时再加 fromR/fromC。回引擎原话与新棋盘。 */
  'game.move': {
    params: { r: number; c: number; fromR?: number; fromC?: number };
    result: { ok: boolean; message: string; board: GameBoardView };
  };
  /** 让 TA 撩一句。 */
  'game.taunt': { params: Record<string, never>; result: { ok: boolean; message: string } };
  /** 认输，AI 给一句收场话。 */
  'game.concede': { params: Record<string, never>; result: { ok: boolean; message: string; board: GameBoardView } };
  /** 棋盘边随口聊一句。 */
  'game.chat': { params: { text: string }; result: { ok: boolean; message: string } };
  /** 官方通道（QQ / 微信）现在连不连得上、配置齐不齐 —— 全是设置里的真值。 */
  'realchat.status': { params: Record<string, never>; result: RealChatStatus };
  /** 照官方通道试一次连接，原话返回。 */
  'realchat.test': { params: Record<string, never>; result: { ok: boolean; message: string; status: string } };
  /** 改完设置后重新接入一次。 */
  'realchat.apply': { params: Record<string, never>; result: { ok: boolean; status: string; message: string } };
  /** 点名：给勾选的角色定初始位置并加进微信好友，第一位作为这一局主角。 */
  'characters.forceCast': {
    params: { ids: string[]; sceneId?: string };
    result: { ok: boolean; firstId: string; sceneId: string; characters: { id: string; name: string }[]; message: string };
  };
  /** 登记表里已经装好的模型（含失败原因）+ 现在有没有在跑部署。 */
  'model.list': {
    params: Record<string, never>;
    result: {
      deploying: boolean;
      models: {
        id: string;
        name: string;
        kind: string;
        source: string;
        installPath: string;
        status: string;
        lastError: string;
        bytes: number;
        addedAt: string;
      }[];
    };
  };
  /** 下载 → 校验 → 解压 → 登记；进度走 model.deploy.progress 事件。同一时刻只跑一次。 */
  'model.deploy': {
    params: { name: string; kind: string; source: string; installPath: string; checksum?: string };
    result: { ok: boolean; id: string; message: string };
  };
  /** 取消正在跑的那一次部署。 */
  'model.deploy.cancel': { params: Record<string, never>; result: { ok: boolean; message: string } };
  /** 从登记表移除一份模型，并删掉它的安装目录。 */
  'model.remove': { params: { id: string }; result: { ok: boolean; id: string; message: string } };
  /** 场景库：宿主 SceneDirector.Library 那一份 + 地图上能引用的场景清单。 */
  'scenelib.list': {
    params: Record<string, never>;
    result: {
      entries: {
        id: string;
        name: string;
        note: string;
        mapSceneRef: string;
        mapSceneName: string;
        aiRules: string;
        modes: {
          id: string;
          name: string;
          lighting: string;
          timeRanges: string[];
          /** 模式自己的背景（素材地址）；空 = 沿用条目背景 */
          backgroundUrl: string;
          /** 素材库里那首曲子的 id；空 = 不改音乐 */
          bgm: string;
          bgmName: string;
        }[];
      }[];
      scenes: { id: string; name: string }[];
      activeEntryId: string;
      activeModeId: string;
    };
  };
  /** 新建一条场景库条目。 */
  'scenelib.entry.add': { params: { name: string }; result: { ok: boolean; id: string; name: string; message: string } };
  /** 条目改名。 */
  'scenelib.entry.rename': {
    params: { entryId: string; name: string };
    result: { ok: boolean; id: string; name: string; message: string };
  };
  /** 删条目（连模式一起）。 */
  'scenelib.entry.remove': { params: { entryId: string }; result: { ok: boolean; id: string; message: string } };
  /** 加模式。 */
  'scenelib.mode.add': {
    params: { entryId: string; name: string };
    result: { ok: boolean; entryId: string; modeId: string; name: string; message: string };
  };
  /** 模式改名。 */
  'scenelib.mode.rename': {
    params: { entryId: string; modeId: string; name: string };
    result: { ok: boolean; entryId: string; modeId: string; name: string; message: string };
  };
  /** 删模式。 */
  'scenelib.mode.remove': { params: { entryId: string; modeId: string }; result: { ok: boolean; entryId: string; modeId: string; message: string } };
  /** 模式的灯光与时间区间：lighting 认 dim/normal/bright，timeRanges 是逗号分隔的 HH:mm-HH:mm。 */
  'scenelib.mode.set': {
    params: {
      entryId: string;
      modeId: string;
      lighting?: string;
      timeRanges?: string;
      /** 背景素材 id；空串 = 沿用条目背景 */
      backgroundId?: string;
      /** 音乐素材 id；空串 = 不改音乐 */
      bgmId?: string;
    };
    result: {
      ok: boolean;
      entryId: string;
      modeId: string;
      lighting: string;
      timeRanges: string[];
      backgroundUrl: string;
      bgm: string;
      bgmName: string;
      message: string;
    };
  };
  /** 应用到画面：真的切换当前场景。 */
  'scenelib.apply': {
    params: { entryId: string; modeId?: string };
    result: { ok: boolean; status: string; message: string; visibleChange: boolean; activeEntryId: string; activeModeId: string };
  };
  /** 引用/取消引用地图场景：sceneId 空串 = 改用自己的背景。 */
  'scenelib.mapScene': {
    params: { entryId: string; sceneId: string };
    result: { ok: boolean; entryId: string; mapSceneRef: string; mapSceneName: string; message: string };
  };
  /** 变换规则：注入 AI 语境的「何时切换」。 */
  'scenelib.rules': {
    params: { entryId: string; rules: string };
    result: { ok: boolean; entryId: string; rules: string; message: string };
  };
  /** 一份世界书的全文（编辑器用；列表只给计数）。 */
  'worldbook.get': { params: { id: string }; result: { world: WorldbookFull } };
  /** 新增或整份覆盖；id 空着就是新建。角色表整份替换。 */
  'worldbook.save': { params: WorldbookEdit; result: { ok: boolean; world: WorldbookFull; message: string } };
  /** 从盘上删掉一份。 */
  'worldbook.remove': { params: { id: string }; result: { ok: boolean; id: string; message: string } };
  /** 让 AI 按一句话造一份并落盘；没配模型时整条应答失败。 */
  'worldbook.generate': { params: { prompt: string; mode?: string }; result: { ok: boolean; world: WorldbookFull; message: string } };
  /** AI 润色一份已有的世界书；原文没改动时 ok=false 并给原因。 */
  'worldbook.polish': { params: { id: string }; result: { ok: boolean; message: string; world: WorldbookFull } };
  /** 某个角色身上的记忆标签。 */
  'memory.tags': {
    params: { charId: string };
    result: { tags: { name: string; subject: string; count: number }[] };
  };
  /** 角色库真表。 */
  'characters.list': {
    params: Record<string, never>;
    result: { characters: CharacterRow[] };
  };
  /** 主设定 × 副设定：读对比、副设定回正。 */
  'characters.subProfile': { params: { charId: string }; result: SubProfileView };
  'characters.subProfile.reset': { params: { charId: string }; result: { ok: boolean; charId: string } };
  'characters.importAvatar': {
    params: { id: string };
    result: { canceled: boolean; avatarUrl: string };
  };
  /** 新建角色并落盘。名字与性别是唯一门槛（其余留空落 CreateDefault 的出厂值）。 */
  'character.create': {
    params: {
      name: string;
      gender: string;
      personality?: string;
      description?: string;
      greeting?: string;
      userAddress?: string;
      nickname?: string;
      birthday?: string;
      naturalAging?: boolean;
      romance?: boolean;
    };
    result: { id: string; name: string; gender: string };
  };
  /** 工作室保存：只写传了的那些字段，盘上别的字段不动。 */
  'character.save': {
    params: { id: string; fields: CharacterFields };
    result: { id: string; name: string; written: string[] };
  };
  /** 删除角色（资料 + 立绘目录）。存档里引用过它的人不会一起删。 */
  'character.delete': {
    params: { id: string };
    result: { id: string; message: string };
  };
  /** 打包单个角色并交给系统分享面板。 */
  'character.export': {
    params: { id: string };
    result: { fileName: string; path: string; sizeLabel: string; shared: boolean; message: string };
  };
};

/**
 * 工作室表单能改的字段（character.save 的白名单）。
 * 键名就是页面那一份 Fields 的键；按「传了哪个写哪个」合并，整份覆盖会把页面没读出来的字段冲成空。
 */
export type CharacterFields = {
  // 设定
  name?: string;
  nickname?: string;
  userAddress?: string;
  gender?: string;
  personality?: string;
  description?: string;
  greeting?: string;
  moral?: string;
  life?: string;
  biography?: string;
  political?: string;
  ideology?: string;
  deepMemories?: string;
  trauma?: string;
  /** 年龄：空串 = 没填 */
  age?: string;
  /** 生日：MM-dd */
  birthday?: string;
  naturalAging?: boolean;
  romance?: boolean;
  // 状态
  /** 好感点数 0..1000 */
  affection?: number;
  trust?: number;
  energy?: number;
  libido?: number;
  libidoLocked?: boolean;
  libidoLockValue?: number;
  mood?: string;
  location?: string;
  cycleTracked?: boolean;
  cycleDay?: string;
  cyclePhase?: string;
  // 这一个角色的 AI 参数（空串 = 跟随全局）
  ovMemoryTurns?: string;
  ovContextLimit?: string;
  ovTemperature?: string;
  ovWindowDays?: string;
  ovRecall?: string;
  // 这一个角色的声音（空串 = 跟随全局）
  voiceEnabled?: boolean;
  voiceEngine?: string;
  voiceName?: string;
  voiceExtra?: string;
  voiceApiUrl?: string;
  voiceApiKey?: string;
  voiceApiMode?: string;
  voiceTtsModel?: string;
};

/** 存档一行（saves.list）。 */
/** 棋盘快照（MiniGameEngine）：cells 里 ● 是玩家、○ 是 TA，空串是空位。 */
export type GameBoardView = {
  rows: number;
  cols: number;
  cells: string[][];
  playerTurn: boolean;
  over: boolean;
  winner: string;
  moveCount: number;
  log: string;
};

/** 官方通道（QQ / 微信）的状态：全是 UserSettings 里的真值。 */
export type RealChatStatus = {
  status: string;
  qq: { enabled: boolean; configured: boolean };
  wechat: { enabled: boolean; configured: boolean };
  pendingOutbound: number;
  message: string;
};

/** 世界书的一份全文（WorldbookEntry 的前端形状）。 */
export type WorldbookFull = {
  id: string;
  title: string;
  description: string;
  userDescription: string;
  mode: string;
  coverImageUrl: string;
  aiPolished: boolean;
  createdAt: string;
  characters: { name: string; gender: string; personality: string; description: string; spriteUrl: string }[];
};

/** worldbook.save 的载荷：id 空着就是新建。 */
export type WorldbookEdit = {
  id?: string;
  title: string;
  description: string;
  userDescription: string;
  mode: string;
  characters: { name: string; gender: string; personality: string; description: string }[];
};

/** chatimport.preview 的结果：几段来源 + 汇总 + 发言者。写进档发生在 save.new（importChat）。 */
export type ChatImportPreviewView = {
  ok: boolean;
  cancelled: boolean;
  source: string;
  message: string;
  sources: { name: string; format: string; messages: number; skipped: number; note: string; error: string }[];
  duplicates: number;
  warnings: string[];
  digest: {
    messages: number;
    userMessages: number;
    characterMessages: number;
    otherMessages: number;
    spanDays: number;
    affection: number;
    trust: number;
    characterSpeaker: string;
    userSpeaker: string;
    speakers: { name: string; messages: number }[];
  };
};

export type SaveRow = {
  id: string;
  label: string;
  character: string;
  scene: string;
  /** ISO-8601 */
  savedAt: string;
  minutes: number;
  world: string;
  parentId?: string | null;
  branch: string;
  historyNote: string;
};

/** 微信 / QQ / 主界面三面会话共用一枚壳名。 */
export type ChatShell = 'main' | 'wechat' | 'qq';

/** 会话名册的一行（chat.contacts）。 */
export type ChatContactRow = {
  id: string;
  name: string;
  /** 可直接放进 <img src> 的素材地址；空 = 没有头像 */
  avatarUrl: string;
  /** 最近一条的摘要；没有就是「还没有聊过」 */
  last: string;
  /** 右上角时间（今天给时分，昨天给「昨天」）；没有最后一条就是空串 */
  time: string;
  /** 有没有未读（等价于 unreadCount > 0，留着给只认布尔的地方） */
  unread: boolean;
  /** 未读条数：会话行上的数字角标；超过 99 由前端收成「99+」 */
  unreadCount: number;
  /** 加好友时写的备注；空 = 没写 */
  note: string;
  /** friend = 好友表里的（能删）；roster = 只是这一档的角色，补在名册后面 */
  source: 'friend' | 'roster';
  /** 能不能删：只有好友表里的行能删 */
  removable: boolean;
};

/** 一条消息的形态：文字、图片、表情、文件。老存档没有这个字段，宿主一律按 text 读。 */
export type ChatMediaKind = 'text' | 'image' | 'sticker' | 'file';

/** 会话里的一条消息（chat.history / chat.send）。 */
export type ChatRow = {
  id: string;
  text: string;
  /** true = 自己发的 */
  mine: boolean;
  sender: string;
  /** ISO-8601 */
  at: string;
  /** 这条消息是什么：text 画文字气泡，image 画大图，sticker 画小图（120px，无气泡底），file 画文件卡片 */
  kind: ChatMediaKind;
  /** 媒体文件的素材地址（https://wab.assets/…）；文字消息是空串 */
  mediaUrl: string;
  /** 气泡里先用这一张（缓存没有时宿主给的是原图地址）；空 = 没有可用图 */
  thumbUrl: string;
  /** 用户选中的原文件名；只有文件与图片消息有 */
  fileName: string;
  /** 媒体文件的字节数；文字消息是 0 */
  size: number;
};

/** 这一档的插件/工具/角色白名单（save.rules.get）。 */
export type SaveRules = {
  id: string;
  label: string;
  character: string;
  rules: SaveRulesEdit;
  /** 角色库真表；main = 这一档的主角 */
  characters: { id: string; name: string; main: boolean }[];
  plugins: { id: string; name: string; version: string; enabled: boolean }[];
  tools: { name: string; description: string }[];
};

/** 写回去的那一份白名单；items 里没给的项表示「没改」。 */
export type SaveRulesEdit = {
  allowAllPlugins: boolean;
  allowAllTools: boolean;
  allowAiInstallPlugins: boolean;
  /** allowAllCharacters = true 时这份一定是空表（空 = 不限制） */
  allowedCharacters: string[];
  allowedPlugins?: string[];
  allowedTools?: string[];
  allowAllCharacters: boolean;
};

/** 角色一行（characters.list）。 */
export type CharacterRow = {
  id: string;
  name: string;
  nickname: string;
  gender: string;
  age: number | null;
  catchphrase: string;
  avatar: string;
  /** 可直接放进 <img src> 的素材地址（宿主把存储根挂在 wab.assets 上）；空 = 没有素材 */
  avatarUrl: string;
  /** 立绘总数（SpriteMap 的条目数） */
  spriteCount: number;
  /** 有哪些服装 */
  outfits: string[];
  /** 当前该显示的那张立绘；空 = 这个角色还没有立绘 */
  currentSpriteUrl: string;
  affection: number;
  trust: number;
  energy: number;
  /** 安全感 0–1000（与好感同刻度）。 */
  security?: number;
  mood: string;
};

export type Method = keyof Requests;
export type Params<M extends Method> = Requests[M]['params'];
export type Result<M extends Method> = Requests[M]['result'];

export type RequestEnvelope<M extends Method = Method> = {
  id: number;
  method: M;
  params: Params<M>;
};

export type ErrorCode =
  | 'E_BACKEND'
  | 'E_UNKNOWN_METHOD'
  | 'E_BAD_PARAMS'
  | 'E_REJECTED'
  | 'E_TIMEOUT'
  | 'E_TRANSPORT'
  /** 这台设备没有这条通路（没麦克风、没配识别模型、朗读关着）：不是错误代码的问题，是能力不在。 */
  | 'E_UNAVAILABLE'
  /** 上一条还占着同一条通路（比如已经在听上一句）。 */
  | 'E_BUSY';

export type ErrorBody = {
  code: ErrorCode;
  /** 给人看的一句话，直接上屏 */
  message: string;
  /** 给日志的细节，可无 */
  detail?: string;
};

export type ResponseEnvelope<M extends Method = Method> =
  | { id: number; ok: true; result: Result<M> }
  | { id: number; ok: false; error: ErrorBody };

/** 后端主动推给前端的消息。 */
export type ServerEvents = {
  'nav.request': { route: string };
  'appearance.changed': { appearance: Appearance };
  'settings.changed': { values: SettingsValues };
  /** 地图变了（编辑或走完一段路）：地图页据此重画。 */
  'map.changed': { currentSceneId: string };
  /** 部署进度：phase = Pending/Downloading/Verifying/Extracting/Done/Failed，percent 0–100。 */
  'model.deploy.progress': { id: string; phase: string; message: string; percent: number };
  /** 有存档/角色写盘时宿主推一条，页面据此重读（跨窗口联动靠它）。 */
  'data.changed': { what: 'saves' | 'characters' };
  'theme.tokens': { tokens: TokenMap };
  /** 原生侧发生的事（导入成功、存档写入、警告）：条的画法归前端，宿主只给内容。 */
  'ui.toast': { title: string; body: string; code: string; kind: 'info' | 'success' | 'warn' | 'error'; glyph: string };
  /**
   * 她发来一条手机消息（PhoneMessageService.PublishAsync 落盘之后推）。
   * 前端据此刷新未读角标；那一格会话没开着时再弹一条提示，正文就是 preview（消息本身的截断）。
   */
  'chat.arrived': { characterId: string; preview: string; name: string };
  /** 有人把某一格会话标成已读了（打开会话 / 在里面说话）：所有窗的角标都要跟着重读。 */
  'chat.unread.changed': { what: 'read' };
};

export type EventName = keyof ServerEvents;
export type EventEnvelope<E extends EventName = EventName> = {
  event: E;
  payload: ServerEvents[E];
};

export type Incoming = ResponseEnvelope | EventEnvelope;
