using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Maui.ApplicationModel.DataTransfer;
using WarmAsBefore.DesignSystem.Theme;
using WarmAsBefore.Models;
using WarmAsBefore.Modules.SaveSystem;
using WarmAsBefore.Services.Background;

namespace WarmAsBefore.Services.Web;

/// <summary>
/// 前端 ↔ 宿主的消息桥（协议唯一出处在 <c>web/src/bridge/protocol.ts</c>）。
///
/// 协议：
///   前端 → 宿主：<c>{"id":number,"method":string,"params":object}</c>
///   宿主 → 前端：<c>{"id":number,"ok":true,"result":object}</c> 或
///                <c>{"id":number,"ok":false,"error":{"code":"E_*","message":string,"detail"?:string}}</c>
///   宿主 → 前端事件：<c>{"event":string,"payload":object}</c>
///
/// 三条硬约束：
///  1. **方法白名单**：只有 <see cref="DispatchAsync"/> 里列出名字的方法能跑，其余一律
///     <c>E_UNKNOWN_METHOD</c>。前端页面会被第三方内容影响（插件页面等），桥不能变成
///     「宿主任意 API 的反射入口」。
///  2. **异常不越界**：任何托管异常都折成一条 <c>E_BACKEND</c> 回给前端，宿主不崩。
///     这条不是保守：WebView 的消息回调跑在 UI 线程上，漏一个异常就是整窗退出。
///  3. **令牌只读既有的一份**：<c>ui.tokens</c> 从 <see cref="Application.Current"/>.Resources
///     按名取值，再按前端那份词汇表（<c>--w-*</c>）改名发出去；不在这里手写第二份配色。
///
/// 传输层在页面里：Windows 走 WebView2 的 WebMessageReceived / PostWebMessageAsJson，
/// Android 走 JavascriptInterface / EvaluateJavascript。本类只吃字符串、只吐字符串。
/// </summary>
public sealed class WebBridge
{
    /// <summary>开发期前端地址（前端 dev server 的默认端口）：另有 <c>WARM_WEB_URL</c> 环境变量可覆盖。</summary>
    public const string DevUrl = "http://127.0.0.1:5189";

    private readonly SettingsManager _settings;
    private readonly SaveManager _saves;
    private readonly CharacterLibrary _characters;
    private readonly ChatLogImportService _chatImport = null!;
    private readonly Modules.Scene.SceneDirector _scenes = null!;
    private readonly Services.Model.ModelDeploymentService _deployments = null!;
    private readonly Modules.GameModule.MiniGameEngine _games = null!;
    /// <summary>正在跑的那一次部署：取消按钮拔的就是它。</summary>
    private CancellationTokenSource? _deployCts;
    private readonly PageWindowService _windows;
    private readonly PluginHost _plugins;
    private readonly WorldTreeService _worlds;
    private readonly MemoryTagService _tags;
    private readonly Modules.Showcase.ShowcaseStore _showcases;
    private readonly NovelLibrary _novels;
    private readonly GameEngine _engine;
    private readonly Modules.AiChat.ChatEngine _chat;
    private readonly Modules.RealChat.OfficialChatBridge _official;
    private readonly PhoneMessageService _phone;
    private readonly WeChatService _wechat;
    private readonly StickerLibrary _stickers;
    private readonly Modules.Tools.ToolManager _tools;
    private readonly Modules.MinecraftBridge.MaidBridgeService _maid;
    private readonly PersonaMemoryService _persona;
    /// <summary>统一背景服务：天气场景（Kind + 强度）是它的运行时值，前端天气层只认这一份。</summary>
    private readonly BackgroundService _background;
    /// <summary>语音：识别走这台设备已有的引擎与麦克风（与主界面语音按钮同一条路），朗读同理。</summary>
    private readonly SpeechService _speech;
    /// <summary>商店「美了么」：目录、钱包、购买/送礼/使用、AI 上新、仓库同步都在它里面。</summary>
    private readonly Modules.Market.ShopService _shop;
    /// <summary>云存档：列远端、立即同步、取回某一份（合并前留底由它自己负责）。</summary>
    private readonly Services.CloudSync.CloudSyncService _cloud;
    /// <summary>资料包导入：按内容判断是角色 / 存档 / 插件 / 素材，再各走各的通道。</summary>
    private readonly Modules.DataPack.SmartImporter _import;
    /// <summary>场景图：地点、场景、连线与寻路行走。</summary>
    private readonly Services.MapService _map;
    /// <summary>人类记忆库：列条目、手动记一条、钉核心、链式回忆。</summary>
    private readonly HumanMemoryService _human;
    /// <summary>关系网：节点、边、分片布局、参数模型与量化检索。</summary>
    private readonly RelationNetworkService _net;

    /// <summary>一次「生成整套桌宠动画」的取消令牌：取消落在两帧之间，画好的帧留下。</summary>
    private CancellationTokenSource? _petCts;

    /// <summary>一次 <c>voice.listen</c> 的取消令牌：<c>voice.cancel</c> 与它接的正是引擎自己的 StopListening。</summary>
    private CancellationTokenSource? _voiceCts;

    /// <summary>串行闸：settings.set 是「读→改→落盘」，两条消息挤在一起会互相覆盖。</summary>
    private readonly SemaphoreSlim _gate = new(1, 1);

    /// <summary>
    /// 活着的桥（一个 WebView 一条）。提示、数据变更这类「所有窗都该知道」的消息要推给全部，
    /// 不能只推最后挂上的那扇 —— 否则主窗弹的提示在手机窗里看不见。
    /// </summary>
    private static readonly List<WebBridge> Live = new();

    /// <summary>还有 Web 宿主在跑：原生提示控件据此让位，改由前端自己弹。</summary>
    public static bool AnyLive { get { lock (Live) return Live.Count > 0; } }

    /// <summary>把一条事件推给所有活着的 Web 宿主。</summary>
    public static void EmitAll(string name, object? payload)
    {
        WebBridge[] all;
        lock (Live) all = Live.ToArray();
        foreach (var b in all)
        {
            try { b.Emit(name, payload); }
            catch (Exception ex) { App.WriteLog("WebBridge.EmitAll -> " + ex.Message); }
        }
    }

    public WebBridge()
    {
        lock (Live) Live.Add(this);
    }

    public WebBridge(SettingsManager settings, SaveManager saves, CharacterLibrary characters, PageWindowService windows,
        PluginHost plugins, WorldTreeService worlds, MemoryTagService tags,
        Modules.Showcase.ShowcaseStore showcases, NovelLibrary novels,
        GameEngine engine, Modules.AiChat.ChatEngine chat, Modules.RealChat.OfficialChatBridge official,
        PhoneMessageService phone, WeChatService wechat, StickerLibrary stickers,
        Modules.Tools.ToolManager tools, Modules.MinecraftBridge.MaidBridgeService maid,
        PersonaMemoryService persona, BackgroundService background, SpeechService speech,
        Modules.Market.ShopService shop, Services.CloudSync.CloudSyncService cloud,
        Modules.DataPack.SmartImporter import, Services.MapService map,
        HumanMemoryService human, RelationNetworkService net, ChatLogImportService chatImport,
        Modules.Scene.SceneDirector scenes, Services.Model.ModelDeploymentService deployments,
        Modules.GameModule.MiniGameEngine games) : this()
    {
        _settings = settings;
        _saves = saves;
        _characters = characters;
        _windows = windows;
        _plugins = plugins;
        _worlds = worlds;
        _tags = tags;
        _showcases = showcases;
        _novels = novels;
        _engine = engine;
        _chat = chat;
        _official = official;
        _phone = phone;
        _wechat = wechat;
        _stickers = stickers;
        _tools = tools;
        _maid = maid;
        _persona = persona;
        _background = background;
        _speech = speech;
        _shop = shop;
        _cloud = cloud;
        _import = import;
        _chatImport = chatImport;
        _scenes = scenes;
        _deployments = deployments;
        _games = games;
        _map = map;
        _human = human;
        _net = net;

        // 天气轮询改的是背景服务里的场景：它一变，整份外观就重新推一次，
        // 前端天气层（web/src/lib/atmosphere.ts）据此换雨/雪/尘，不用自己猜。
        _background.Changed += _ => EmitAll("appearance.changed", new { appearance = AppearanceOf(_settings.Current) });

        // 地图：编辑或走完一段路都推一条，地图页据此重画（当前位置与卡片顺序都会变）。
        _map.MapChanged += () => EmitAll("map.changed", new { currentSceneId = _map.CurrentSceneId });
        _map.SceneChanged += scene => EmitAll("map.changed", new { currentSceneId = scene.Id });
    }

    /// <summary>宿主 → 前端的发送通道；页面拿到 WebView 后挂上（见 WebShellPage）。</summary>
    /// <summary>
    /// 发往前端的通道。一扇窗挂一条 —— 手机那扇独立窗与主窗是两个 WebView，
    /// 只有一个 ToWeb 时后挂的会把先挂的顶掉，于是「主窗改设置、手机窗不变」。
    /// </summary>
    private readonly List<Func<string, Task>> _sinks = new();

    /// <summary>还没挂上前端时攒下的事件（启动期的提示就是这样丢的：宿主比 WebView 起得早）。</summary>
    private static readonly List<(string name, object? payload)> Pending = new();

    public void AttachSink(Func<string, Task> sink)
    {
        lock (_sinks) if (!_sinks.Contains(sink)) _sinks.Add(sink);
    }

    /// <summary>
    /// 前端挂好了（React 挂载后才发 `ui.ready`）：这时补发启动期攒下的事件。
    /// 不能在 AttachSink 里补 —— 那时 WebView 还没加载，发出去就丢了，
    /// 启动提示于是「原生那条被让位、前端那条也没来」。
    /// </summary>
    public static void FlushPending()
    {
        (string name, object? payload)[] backlog;
        lock (Pending) { backlog = Pending.ToArray(); Pending.Clear(); }
        App.WriteLog($"WebBridge.FlushPending -> {backlog.Length} 条");
        foreach (var (name, payload) in backlog)
        {
            try { EmitAll(name, payload); }
            catch (Exception ex) { App.WriteLog("WebBridge.flush -> " + ex.Message); }
        }
    }

    /// <summary>有窗就广播，没窗就先攒着（第一个窗挂上时补发）。</summary>
    public static void EmitOrQueue(string name, object? payload)
    {
        if (AnyLive) { EmitAll(name, payload); return; }
        lock (Pending) Pending.Add((name, payload));
        App.WriteLog($"WebBridge.queue {name}（暂无窗）");
    }

    public void DetachSink(Func<string, Task> sink)
    {
        lock (_sinks) _sinks.Remove(sink);
    }

    /// <summary>
    /// 前端已经接管宿主的显示（<c>host.ready</c> 发出之后）。由 <c>WebShellPage</c> 在导航成功时置真，
    /// 导航失败或重试时复位。它决定 <c>nav.open</c> 的应答形态。
    /// </summary>
    public bool WebFrontendReady { get; set; }

    /// <summary>前端报上来的当前路由（它每次导航都会调 <c>nav.open</c>）。宿主侧的返回栈/任务栏可以据此对齐。</summary>
    public string? CurrentRoute { get; private set; }

    // ==================== 收 ====================

    /// <summary>
    /// 收一条前端消息并回一条响应。永不抛：解析失败、未知方法、方法内部异常都变成 error。
    /// 全程在 UI 线程上跑（Android 的 JavascriptInterface 回调在线程池上，而设置下发与令牌读取都只认 UI 线程）。
    /// </summary>
    public async Task ReceiveAsync(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return;

        JsonNode? id = null;
        string? method = null;
        JsonElement args = default;
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                await ReplyErrorAsync(null, "E_BAD_PARAMS", "请求不是对象。");
                return;
            }
            // JsonElement 活得比 doc 短，必须 Clone 才能带过 await。
            if (root.TryGetProperty("id", out var idEl)) id = JsonNode.Parse(idEl.GetRawText());
            if (root.TryGetProperty("method", out var mEl) && mEl.ValueKind == JsonValueKind.String)
                method = mEl.GetString();
            if (root.TryGetProperty("params", out var pEl)) args = pEl.Clone();
        }
        catch (JsonException ex)
        {
            await ReplyErrorAsync(null, "E_BAD_PARAMS", "请求不是合法 JSON。", ex.Message);
            return;
        }

        try
        {
            await Helpers.Ui.PostAsync(async () =>
            {
                // chat.send 要等一整轮模型回复（常常几十秒）。占着闸的话，别扇窗的存档、设置、
                // 令牌全排在它后面 —— 主窗一边聊天，手机窗就整片「没反应」。
                var gated = !BypassesGate(method);
                if (gated) await _gate.WaitAsync();
                try
                {
                    var result = await DispatchAsync(method, args);
                    await ReplyAsync(id, result);
                }
                catch (WebBridgeException ex)
                {
                    await ReplyErrorAsync(id, ex.Code, ex.Message);
                }
                catch (Exception ex)
                {
                    // 方法体里抛错是「这条路走不通」，不是「宿主坏了」：日志留一份，前端拿一句话。
                    App.WriteLog($"WebBridge {method} -> {ex}");
                    await ReplyErrorAsync(id, "E_BACKEND", "宿主处理这条请求时出错了。", ex.GetType().Name + ": " + ex.Message);
                }
                finally
                {
                    if (gated) _gate.Release();
                }
            });
        }
        catch (Exception ex)
        {
            // 走到这里说明连 UI 线程都投递不进去（进程正在退出）：记一笔，不再往上抛。
            App.WriteLog("WebBridge.ReceiveAsync -> " + ex);
        }
    }

    // chat.attach / stickers.import 要等用户在系统选择框里点完，与 chat.send 一样会占很久：都不占闸。
    private static bool BypassesGate(string? method)
        => method is "chat.send" or "chat.attach" or "stickers.import" or "voice.listen" or "voice.speak";

    /// <summary>方法白名单。新增方法只在这里加一行，前端拿不到别的任何入口。</summary>
    private async Task<object?> DispatchAsync(string? method, JsonElement p) => method switch
    {
        "ui.tokens" => TokensPayload(),
        "ui.ready" => WebReady(),
        "settings.get" => await SettingsGetAsync(),
        "settings.set" => await SettingsSetAsync(p),
        "settings.patch" => await SettingsPatchAsync(p),
        "appearance.get" => AppearanceGet(),
        "appearance.set" => await AppearanceSetAsync(p),
        "palette.get" => PaletteGet(),
        "palette.swatches" => PaletteSwatches(),
        "palette.set" => await PaletteSetAsync(p),
        "nav.open" => NavOpen(p),
        "nav.openMain" => await NavOpenMainAsync(p),
        "nav.back" => NavBack(p),
        "window.open" => WindowOpen(p),
        "window.close" => WindowClose(),
        "saves.list" => await SavesListAsync(),
        "save.load" => await SaveLoadAsync(p),
        "save.new" => await SaveNewAsync(p),
        "save.rename" => await SaveRenameAsync(p),
        "save.delete" => await SaveDeleteAsync(p),
        "save.rules.get" => await SaveRulesGetAsync(p),
        "save.rules.set" => await SaveRulesSetAsync(p),
        "chat.contacts" => await ChatContactsAsync(p),
        "chat.contact.add" => await ChatContactAddAsync(p),
        "chat.contact.remove" => await ChatContactRemoveAsync(p),
        "chat.unread.summary" => await ChatUnreadSummaryAsync(),
        "chat.history" => await ChatHistoryAsync(p),
        "chat.send" => await ChatSendAsync(p),
        "game.touch" => await GameTouchAsync(p),
        "chat.attach" => await ChatAttachAsync(p),
        "chat.sendSticker" => await ChatSendStickerAsync(p),
        "stickers.list" => await StickersListAsync(),
        "stickers.import" => await StickersImportAsync(p),
        "chat.openMedia" => await ChatOpenMediaAsync(p),
        "characters.list" => await CharactersListAsync(),
        "characters.get" => CharactersGet(p),
        "characters.subProfile" => CharactersSubProfile(p),
        "characters.subProfile.reset" => await CharactersSubProfileResetAsync(p),
        "characters.importAvatar" => await CharactersImportAvatarAsync(p),
        "character.create" => await CharacterCreateAsync(p),
        "character.save" => await CharacterSaveAsync(p),
        "character.delete" => await CharacterDeleteAsync(p),
        "character.export" => await CharacterExportAsync(p),
        "ai.providers" => AiProviders(),
        "plugins.list" => await PluginsListAsync(),
        "worldbook.list" => await WorldbookListAsync(),
        "memory.tags" => await MemoryTagsAsync(p),
        "memory.tag.add" => await MemoryTagAddAsync(p),
        "memory.tag.remove" => await MemoryTagRemoveAsync(p),
        "materials.list" => await MaterialsListAsync(),
        "materials.importBackground" => await MaterialsImportBackgroundAsync(),
        "materials.importMusic" => await MaterialsImportMusicAsync(),
        "materials.rename" => await MaterialsRenameAsync(p),
        "materials.delete" => await MaterialsDeleteAsync(p),
        "showcases.list" => await ShowcasesListAsync(),
        "memory.list" => await MemoryListAsync(p),
        "memory.add" => await MemoryAddAsync(p),
        "memory.core" => await MemoryCoreAsync(p),
        "memory.chain" => await MemoryChainAsync(p),
        "memory.search" => await MemorySearchAsync(p),
        "memory.forget" => await MemoryForgetAsync(p),
        "memory.heal" => await MemoryHealAsync(p),
        "memory.graph" => await MemoryGraphAsync(p),
        "memory.graph.json" => await MemoryGraphJsonAsync(p),
        "memory.graph.weave" => await MemoryGraphWeaveAsync(p),
        "memory.graph.link" => await MemoryGraphLinkAsync(p),
        "memory.graph.unlink" => await MemoryGraphUnlinkAsync(p),
        "memory.graph.weight" => await MemoryGraphWeightAsync(p),
        "memory.graph.forget" => await MemoryGraphForgetAsync(p),
        "memory.graph.params" => await MemoryGraphParamsSetAsync(p),
        "memory.graph.quant" => await MemoryGraphQuantAsync(p),
        "showcase.get" => await ShowcaseGetAsync(p),
        "showcase.save" => await ShowcaseSaveAsync(p),
        "showcase.create" => await ShowcaseCreateAsync(p),
        "showcase.delete" => await ShowcaseDeleteAsync(p),
        "novels.list" => await NovelsListAsync(),
        "novels.import" => await NovelsImportAsync(),
        "novels.delete" => await NovelsDeleteAsync(p),
        "novels.play" => await NovelsPlayAsync(p),
        "novels.answer" => await NovelsAnswerAsync(p),
        "novels.character" => await NovelsCharacterAsync(p),
        "figures.list" => await FiguresListAsync(),
        "figures.preview" => await FiguresPreviewAsync(p),
        "figures.import" => await FiguresImportAsync(p),
        "figures.delete" => await FiguresDeleteAsync(p),
        "figures.bind" => await FiguresBindAsync(p),
        "figures.unbind" => await FiguresUnbindAsync(p),
        "figures.motion.importFrames" => await FiguresMotionFramesAsync(p),
        "figures.motion.importVideo" => await FiguresMotionVideoAsync(p),
        "figures.generate" => await FiguresGenerateAsync(p),
        "app.info" => AppInfoJson(),
        "pet.sfx" => PetSfx(p),
        "pet.anchor" => await PetAnchorAsync(p),
        "game.start" => await GameStartAsync(p),
        "game.move" => await GameMoveAsync(p),
        "game.taunt" => await GameTauntAsync(),
        "game.concede" => await GameConcedeAsync(),
        "game.chat" => await GameChatAsync(p),
        "realchat.status" => RealChatStatus(),
        "realchat.test" => await RealChatTestAsync(),
        "realchat.apply" => RealChatApply(),
        "characters.forceCast" => await ForceCastAsync(p),
        "model.list" => ModelList(),
        "model.deploy" => await ModelDeployAsync(p),
        "model.deploy.cancel" => ModelDeployCancel(p),
        "model.remove" => await ModelRemoveAsync(p),
        "scenelib.list" => await SceneLibListAsync(),
        "scenelib.entry.add" => await SceneLibEntryAddAsync(p),
        "scenelib.entry.rename" => await SceneLibEntryRenameAsync(p),
        "scenelib.entry.remove" => await SceneLibEntryRemoveAsync(p),
        "scenelib.mode.add" => await SceneLibModeAddAsync(p),
        "scenelib.mode.rename" => await SceneLibModeRenameAsync(p),
        "scenelib.mode.remove" => await SceneLibModeRemoveAsync(p),
        "scenelib.mode.set" => await SceneLibModeSetAsync(p),
        "scenelib.apply" => await SceneLibApplyAsync(p),
        "scenelib.mapScene" => await SceneLibMapSceneAsync(p),
        "scenelib.rules" => await SceneLibRulesAsync(p),
        "worldbook.get" => await WorldbookGetAsync(p),
        "worldbook.save" => await WorldbookSaveAsync(p),
        "worldbook.remove" => await WorldbookRemoveAsync(p),
        "worldbook.generate" => await WorldbookGenerateAsync(p),
        "worldbook.polish" => await WorldbookPolishAsync(p),
        "chatimport.preview" => await ChatImportPreviewAsync(p),
        "ai.provider.add" => await AiProviderAddAsync(p),
        "ai.provider.toggle" => await AiProviderToggleAsync(p),
        "ai.provider.remove" => await AiProviderRemoveAsync(p),
        "shop.catalog" => await ShopCatalogAsync(),
        "shop.buy" => await ShopActionAsync(p, "buy"),
        "shop.gift" => await ShopActionAsync(p, "gift"),
        "shop.use" => await ShopActionAsync(p, "use"),
        "shop.generate" => await ShopGenerateAsync(p),
        "shop.sync" => await ShopSyncAsync(p),
        "map.state" => await MapStateAsync(),
        "map.travel" => await MapTravelAsync(p),
        "map.search" => await MapSearchAsync(p),
        "map.amapKey.set" => MapAmapKeySet(p),
        "flows.list" => FlowsList(),
        "flows.run" => await FlowsRunAsync(p),
        "flows.save" => await FlowsSaveAsync(p),
        "flows.delete" => await FlowsDeleteAsync(p),
        "mental.list" => await MentalListAsync(p),
        "mental.set" => await MentalSetAsync(p),
        "mental.remove" => await MentalRemoveAsync(p),
        "pet.studio.state" => await PetStudioStateAsync(p),
        "pet.studio.generate" => await PetStudioGenerateAsync(p),
        "pet.studio.cancel" => PetStudioCancel(),
        "map.build" => await MapBuildAsync(p),
        "map.adopt" => await MapAdoptAsync(p),
        "map.importJson" => await MapImportJsonAsync(),
        "map.exportJson" => await MapExportJsonAsync(),
        "map.background.fill" => await MapBackgroundFillAsync(p),
        "map.photos.list" => MapPhotosList(),
        "map.photos.import" => await MapPhotosImportAsync(),
        "map.photos.bind" => await MapPhotosBindAsync(p),
        "map.photos.remove" => await MapPhotosRemoveAsync(p),
        "map.captures.export" => await MapCapturesExportAsync(),
        "map.captures.import" => await MapCapturesImportAsync(),
        "cloud.list" => await CloudListAsync(),
        "cloud.sync" => await CloudSyncNowAsync(),
        "import.zip" => await ImportZipAsync(),
        "save.backup" => await SaveBackupAsync(),
        "save.branch" => await SaveBranchAsync(p),
        "save.export" => await SaveExportAsync(p),
        "usage.stats" => await UsageStatsAsync(p),
        "usage.price.set" => await UsagePriceSetAsync(p),
        "usage.export" => await UsageExportAsync(),
        "app.openUrl" => await AppOpenUrlAsync(p),
        "cloud.pull" => await CloudPullAsync(p),
        "run.settings.get" => RunSettingsGet(),
        "run.settings.update" => await RunSettingsUpdateAsync(p),
        "app.quit" => AppQuit(),
        "voice.status" => VoiceStatusOf(),
        "voice.listen" => await VoiceListenAsync(p),
        "voice.cancel" => VoiceCancel(),
        "voice.speak" => await VoiceSpeakAsync(p),
        _ => throw new WebBridgeException("E_UNKNOWN_METHOD", "unknown method"),
    };

    // ==================== 发 ====================

    private async Task ReplyAsync(JsonNode? id, object? result)
    {
        var envelope = new JsonObject
        {
            ["id"] = id?.DeepClone(),
            ["ok"] = true,
            ["result"] = result is null ? new JsonObject() : JsonSerializer.SerializeToNode(result),
        };
        await SendAsync(envelope.ToJsonString());
    }

    private async Task ReplyErrorAsync(JsonNode? id, string code, string message, string? detail = null)
    {
        var error = new JsonObject { ["code"] = code, ["message"] = message };
        if (!string.IsNullOrWhiteSpace(detail)) error["detail"] = detail;
        var envelope = new JsonObject
        {
            ["id"] = id?.DeepClone(),
            ["ok"] = false,
            ["error"] = error,
        };
        await SendAsync(envelope.ToJsonString());
    }

    /// <summary>宿主 → 前端事件。发不出去只记日志：事件是通知，不是合同。</summary>
    public void Emit(string name, object? payload)
    {
        // 前端还没挂好就别发：那条 WebView 里的消息通道此时是空的，
        // 发出去等于丢（启动提示就是这么丢的）。攒着，等 ui.ready 一起补发。
        if (!WebFrontendReady)
        {
            lock (Pending) Pending.Add((name, payload));
            return;
        }

        var envelope = new JsonObject
        {
            ["event"] = name,
            ["payload"] = payload is null ? new JsonObject() : JsonSerializer.SerializeToNode(payload),
        };
        if (name == "ui.toast")
        {
            int sinks;
            lock (_sinks) sinks = _sinks.Count;
            App.WriteLog($"WebBridge.emit {name} -> sinks={sinks} ready={WebFrontendReady}");
        }
        _ = SendAsync(envelope.ToJsonString());
    }

    /// <summary>
    /// 宿主 → 前端的导航请求（原生侧想让前端去某个路由时用，比如原生菜单点了「设置」）。
    ///
    /// 注意方向：<c>nav.open</c> 是**前端**告诉宿主「我到了这个路由」，所以它只记录、不回灌
    /// <c>nav.request</c> —— 回灌会让前端再导航一次同一个路由，白白多跳一趟。
    /// </summary>
    public void Navigate(string route) => Emit("nav.request", new { route });

    private async Task SendAsync(string json)
    {
        Func<string, Task>[] sinks;
        lock (_sinks) sinks = _sinks.ToArray();
        if (sinks.Length == 0) { App.WriteLog("WebBridge.SendAsync -> 没有挂发送通道，丢掉一条消息"); return; }
        foreach (var sink in sinks)
        {
            try { await sink(json); }
            catch (Exception ex) { App.WriteLog("WebBridge.SendAsync -> " + ex.Message); }
        }
    }

    // ==================== settings ====================

    /// <summary>
    /// <c>settings.get</c>：前端设置页要的两块 —— 五组设置值 + 「上次的存档」摘要。
    /// 字段名与 <c>web/src/bridge/protocol.ts</c> 的 <c>SettingsValues</c> / <c>SaveSummary</c> 一一对应。
    /// 不搬任何密钥/令牌字段（AiKey、VoiceApiKey、CloudToken…）——桥不搬秘密。
    /// </summary>
    private async Task<object?> SettingsGetAsync()
        => new { values = SettingsValues(), save = await SaveSummaryAsync() };

    private object SettingsValues()
    {
        var s = _settings.Current;
        var providers = s.AiProviders.Count(p => p.Enabled);
        return new
        {
            appearance = new
            {
                liquid = s.LiquidEnabled,
                glass = s.GlassEnabled,
                frost = s.FrostEnabled,
                theme = string.IsNullOrWhiteSpace(s.ThemeName) ? "endfield" : s.ThemeName,
                // 配色轴已经不是 ThemeName（那条锁死终末地），用户真正挑的是预设配色。
                palette = PalettePresets.Resolve(s.PalettePresetId).Name,
            },
            sound = new { bgm = s.BgmLevel, sfx = s.SfxLevel },
            text = new { scale = s.TextSpeed },
            story = new { autoSave = s.AutoSaveEnabled },
            language = new { locale = LocaleOf(s.Lang) },
            ai = new
            {
                providers,
                smartSaving = s.SmartSavingEnabled,
                timeoutSeconds = s.AiTimeoutSeconds,
                think = new
                {
                    mode = Services.Core.ThinkTierRuntime.NormalizeMode(s.ThinkMode),
                    bar = s.ThinkBarEnabled,
                    quick = s.QuickButtonsEnabled,
                    tiers = Math.Clamp(s.ThinkTierCount, 1, 5),
                    labels = s.ThinkTierLabels,
                    paramKey = s.ThinkParamKey,
                    paramValues = s.ThinkParamValues,
                },
            },
            memory = new
            {
                windowDays = s.MemoryWindowDays,
                contextLimit = s.ContextTokenLimit >= 1024 ? $"{s.ContextTokenLimit / 1024}K" : s.ContextTokenLimit.ToString(),
            },
            ui = new
            {
                orientation = s.ScreenOrientation,
                chatStyle = s.ChatStyle,
                difficulty = s.GameDifficulty,
            },
            platform = new { petIdleMinutes = s.PetIdleMinutes, preferDiscreteGpu = s.PreferDiscreteGpu },
            integrations = new { qq = s.QqBotEnabled, wechat = s.WechatEnabled, mcp = s.McpEnabled },
            life = new
            {
                notifications = s.NotificationsEnabled,
                weatherCity = s.WeatherCity,
                customWeatherSource = string.Equals(s.WeatherSource, "custom", StringComparison.OrdinalIgnoreCase),
            },
            data = new { skillsInstalled = Directory.Exists(Path.Combine(AppContext.BaseDirectory, "skills")) },
            pet = new
            {
                scale = s.PetScale,
                fontSize = s.PetFontSize,
                glow = s.PetGlow,
                fps = s.PetFps,
                fpsLock = s.PetFpsLock,
                bubbleSpeed = s.PetBubbleSpeed,
                statusBubble = s.PetStatusBubble,
                inputBubble = s.PetInputBubble,
                typingSound = s.PetTypingSound,
                hoverButtons = s.PetHoverButtons.ToList(),
                characterId = s.PetCharacterId,
                doubleClick = s.PetDoubleClick,
                walking = s.PetWalking,
                sfx = new
                {
                    tap = s.PetSfxLevels.TryGetValue("tap", out var tap) ? tap : 1.0,
                    typing = s.PetSfxLevels.TryGetValue("typing", out var typing) ? typing : 1.0,
                    purr = s.PetSfxLevels.TryGetValue("purr", out var purr) ? purr : 1.0,
                    speak = s.PetSfxLevels.TryGetValue("speak", out var speak) ? speak : 1.0,
                },
                purrSeconds = s.PetPurrSeconds,
                rememberPosition = s.PetRememberPosition,
                anchorX = s.PetAnchorX,
                anchorY = s.PetAnchorY,
                hideOnFullscreen = s.PetHideOnFullscreen,
                crossScreen = s.PetChromeCrossScreen,
                idleMinutes = s.PetIdleMinutes,
                thinkMode = s.PetThinkMode,
                thinkInterval = s.PetThinkIntervalMinutes,
                speakReplies = s.PetSpeakReplies,
                voice = s.PetVoiceName,
                pitch = s.PetVoicePitch,
                rate = s.PetVoiceRate,
                respond = s.PetRespondMode,
                selfConfig = s.PetSelfConfig,
                language = s.PetLanguage,
            },
        };
    }

    /// <summary>标题页「上次的存档」：取最近一份存档的元信息；没有存档就是 null（前端走空状态）。</summary>
    private async Task<object?> SaveSummaryAsync()
    {
        try
        {
            var slots = await _saves.List();
            var slot = slots.FirstOrDefault();
            if (slot is null) return null;
            return new
            {
                id = slot.Id,
                label = slot.Label,
                character = slot.Character,
                scene = slot.Scene,
                savedAt = slot.SavedAt.ToUniversalTime().ToString("o"),
                minutes = slot.PlayMinutes,
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.SaveSummary -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "存档摘要读不出来：" + ex.Message);
        }
    }

    /// <summary>
    /// <c>settings.set</c>：params 是 <c>{key, value}</c>（前端协议按 key 收窄）。
    /// 写回走既有的「下发 → 落盘」两段：<see cref="SettingsManager.Apply"/> 会触发 RuntimeConfigurator
    /// 等全部订阅方，与设置页那条路完全一致。
    /// </summary>
    private async Task<object?> SettingsSetAsync(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object
            || !p.TryGetProperty("key", out var keyEl) || keyEl.ValueKind != JsonValueKind.String
            || !p.TryGetProperty("value", out var valueEl))
            throw new WebBridgeException("E_BAD_PARAMS", "settings.set 需要 {key, value}。");

        var key = keyEl.GetString() ?? "";
        var s = _settings.Current;
        var langChanged = false;
        switch (key)
        {
            case "glass":
            {
                var g = ReadGlass(valueEl);
                s = s with
                {
                    GlassTranslucency = g.Alpha,
                    GlassFrost = g.Frost,
                    GlassHeight = g.Liquid,
                    PerformanceMode = g.Lightweight,
                };
                break;
            }
            case "text.scale":
                s = s with { TextSpeed = Math.Clamp(Number(valueEl, key), 0.5, 2) };
                break;
            case "sound.enabled":
                s = s with { UiSoundEnabled = Boolean(valueEl, key) };
                break;
            case "story.autoSave":
                s = s with { AutoSaveEnabled = Boolean(valueEl, key) };
                break;
            case "language.locale":
            {
                var locale = valueEl.ValueKind == JsonValueKind.String ? valueEl.GetString() ?? "" : "";
                if (locale is not ("zh-CN" or "en-US"))
                    throw new WebBridgeException("E_BAD_PARAMS", "language.locale 只支持 zh-CN / en-US。");
                langChanged = !string.Equals(locale, s.Lang, StringComparison.Ordinal);
                s = s with { Lang = locale };
                break;
            }
            default:
                throw new WebBridgeException("E_BAD_PARAMS", "unknown setting key: " + key);
        }

        _settings.Apply(s);
        if (langChanged) LocalizationService.Current.SetCulture(s.Lang);
        await _settings.Persist();
        var values = SettingsValues();
        Emit("settings.changed", new { values });
        return new { values };
    }

    private static string LocaleOf(string? lang)
        => string.Equals(lang, "en-US", StringComparison.OrdinalIgnoreCase) ? "en-US" : "zh-CN";

    /// <summary><c>characters.get?id</c>：一页角色卡要的全部东西（档案 + 状态 + 立绘清单）。</summary>
    private object? CharactersGet(JsonElement p)
    {
        var id = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("id", out var el) ? el.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(id)) throw new WebBridgeException("E_BAD_PARAMS", "characters.get 需要 {id}。");

        var all = _characters.ListAsync().GetAwaiter().GetResult();
        var c = all.FirstOrDefault(x => x.Profile.Id == id);
        if (c is null) return null;

        return new
        {
            id = c.Profile.Id,
            name = c.Profile.Name,
            nickname = c.Profile.Nickname,
            gender = c.Profile.Gender,
            age = c.Profile.Age,
            catchphrase = c.Profile.Catchphrase,
            avatarUrl = AssetUrl(c.Avatar),
            outfit = ResolveLook(c).outfit,
            emotion = ResolveLook(c).emotion,
            affection = c.State.Affection,
            trust = c.State.Trust,
            energy = c.State.Energy,
            security = SecurityOf(c),
            emotions = c.SpriteMap.Keys
                .Select(k => k.Split('/'))
                .Where(parts => parts.Length > 1)
                .Select(parts => new { outfit = parts[0], emotion = parts[1], url = AssetUrl(c.SpriteMap[string.Join('/', parts)]) })
                .ToList(),
        };
    }

    /// <summary>
    /// <c>characters.importAvatar</c>：点头像就是「换一张图」。宿主弹系统的选图框（前端没有文件系统的门），
    /// 选完拷进角色的 avatar 目录并写回 <c>Avatar</c>，再把新地址回给前端。
    /// 取消返回 <c>canceled=true</c>，不弹错误 —— 用户点掉了不算失败。
    /// </summary>
    private async Task<object?> CharactersImportAvatarAsync(JsonElement p)
    {
        var id = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("id", out var el) ? el.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(id)) throw new WebBridgeException("E_BAD_PARAMS", "characters.importAvatar 需要 {id}。");

        var pick = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickAsync(
            new PickOptions { PickerTitle = "选一张图片当头像", FileTypes = FilePickerFileType.Images }));
        if (pick is null) return new { canceled = true, avatarUrl = "" };

        var rel = await _characters.SetAvatarFromFileAsync(id, pick.FullPath);
        if (rel is null) throw new WebBridgeException("E_BACKEND", "这张图没能写成头像（角色不存在或格式不支持）。");
        Emit("data.changed", new { what = "characters" });
        return new { canceled = false, avatarUrl = AssetUrl(rel) };
    }

    // ==================== 取景照片（照片进出 / 绑定 / 取景包） ====================

    /// <summary>
    /// <c>map.photos.list</c>：这张图上已有的取景照片（含绑定状态与可显示的地址）。
    /// 街道照给边与弧长比例，室内照给楼层与落点场景 —— 前端据此在「选街 / 选户型」里回显。
    /// </summary>
    private object? MapPhotosList()
    {
        var map = _map.Map;
        return new
        {
            photos = map.Photos
                .OrderBy(photo => photo.Order)
                .Select(photo => new
                {
                    id = photo.Id,
                    url = AssetUrl(photo.RelPath),
                    binding = photo.Binding,
                    bindingText = photo.Binding switch
                    {
                        "street" => "街道",
                        "indoor" => "室内",
                        _ => "未绑",
                    },
                    streetId = photo.StreetId,
                    streetT = Math.Round(photo.StreetT, 3),
                    targetSceneId = photo.TargetSceneId,
                    floor = photo.Floor,
                    unit = photo.Unit,
                    doorRef = photo.DoorRef,
                    order = photo.Order,
                })
                .ToList(),
            streets = map.Edges
                .Where(edge => !string.IsNullOrWhiteSpace(edge.RoadName))
                .Select(edge => new { id = edge.Id, name = edge.RoadName })
                .ToList(),
            scenes = map.AllScenes
                .Select(scene => new { id = scene.Id, name = scene.Name, floor = scene.Floor, unit = scene.Unit })
                .ToList(),
        };
    }

    /// <summary><c>map.photos.import</c>：选一张（或几张）照片落进这张图，先记成「未绑」。</summary>
    private async Task<object?> MapPhotosImportAsync()
    {
        var picks = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickMultipleAsync(
            new PickOptions
            {
                PickerTitle = "选取景照片",
                FileTypes = FilePickerFileType.Images,
            }));
        var files = picks?.Where(item => item is not null).Select(item => item!.FullPath).ToList() ?? new List<string>();
        if (files.Count == 0) return new { canceled = true, added = 0, message = "" };

        var added = 0;
        var failed = new List<string>();
        foreach (var file in files)
        {
            var (ok, message) = await _map.AddPhotoAsync(file);
            if (ok) added++;
            else failed.Add(message.Length > 0 ? message : "这张没能进图。");
        }
        if (added > 0) Emit("data.changed", new { what = "map" });
        return new
        {
            canceled = false,
            added,
            message = added == 0
                ? (failed.FirstOrDefault() ?? "没有照片进图。")
                : $"导入了 {added} 张" + (failed.Count > 0 ? $"，{failed.Count} 张没成（{failed[0]}）" : "，先落在「未绑」。"),
        };
    }

    /// <summary>
    /// <c>map.photos.bind</c>：给一张照片记绑定。街道照要边 id 与弧长比例，室内照要落点场景；
    /// 跨层错绑这类由 <see cref="MapService.RebindPhotoAsync"/> 的空间校验拦，拦下来的原话直接回给界面。
    /// </summary>
    private async Task<object?> MapPhotosBindAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        var binding = OptionalText(p, "binding").Trim().ToLowerInvariant();
        if (id.Length == 0 || binding is not ("street" or "indoor"))
            throw new WebBridgeException("E_BAD_PARAMS", "map.photos.bind 需要 {id, binding: street|indoor}。");
        var streetId = OptionalText(p, "streetId").Trim();
        var targetSceneId = OptionalText(p, "targetSceneId").Trim();
        var streetT = p.TryGetProperty("streetT", out var t) && t.ValueKind == JsonValueKind.Number ? t.GetDouble() : 0.5;

        var error = await _map.RebindPhotoAsync(id, photo =>
        {
            photo.Binding = binding;
            if (binding == "street")
            {
                photo.StreetId = streetId;
                photo.StreetT = Math.Clamp(streetT, 0, 1);
                photo.TargetSceneId = "";
                photo.Floor = null;
                photo.Unit = "";
            }
            else
            {
                photo.TargetSceneId = targetSceneId;
                var scene = _map.Map.SceneById(targetSceneId);
                photo.Floor = scene?.Floor;
                photo.Unit = scene?.Unit ?? "";
                photo.StreetId = "";
                photo.StreetT = 0;
            }
        });
        if (error is not null) throw new WebBridgeException("E_REJECTED", error);
        Emit("data.changed", new { what = "map" });
        return new { ok = true, id, binding, message = binding == "street" ? "记在这条街上了。" : "记在这个户型里了。" };
    }

    /// <summary><c>map.photos.remove</c>：删一张（文件一起删）。</summary>
    private async Task<object?> MapPhotosRemoveAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "map.photos.remove 需要 {id}。");
        _map.RemovePhoto(id);
        await _map.SaveAsync();
        Emit("data.changed", new { what = "map" });
        return new { ok = true, id };
    }

    /// <summary><c>map.captures.export</c>：把照片与门整包导出（手机 ↔ 电脑搬运那一套）。</summary>
    private async Task<object?> MapCapturesExportAsync()
    {
        var message = await _map.ExportCaptureBundleAsync();
        return new
        {
            ok = message.StartsWith("已打包", StringComparison.Ordinal),
            cancelled = message.StartsWith("已取消", StringComparison.Ordinal),
            message,
        };
    }

    /// <summary><c>map.captures.import</c>：打开一个取景包，照片与门按 Id 合并进当前图（不整张换图）。</summary>
    private async Task<object?> MapCapturesImportAsync()
    {
        var message = await _map.ImportCaptureBundleAsync();
        var ok = message.StartsWith("已导入", StringComparison.Ordinal);
        if (ok) Emit("data.changed", new { what = "map" });
        return new { ok, cancelled = message.StartsWith("已取消", StringComparison.Ordinal), message };
    }

    // ==================== 流程图规则 ====================

    /// <summary>试跑用的触发清单：主机能把「什么时候看」落到服务上的那几种。</summary>
    private static object DescribeFlowRule(FlowRule rule) => new
    {
        id = rule.Id,
        name = rule.Name,
        enabled = rule.Enabled,
        trigger = rule.Trigger,
        triggerKey = rule.TriggerKey,
        triggerText = FlowTriggers.Display(rule.Trigger),
        when = rule.Condition?.Describe() ?? "只要触发",
        then = rule.Actions.Count == 0 ? "（还没有动作）" : string.Join("；", rule.Actions.Select(a => a.Describe())),
        actions = rule.Actions.Count,
        cooldown = rule.CooldownSeconds,
        note = rule.Note,
    };

    private static readonly string[] FlowTriggerIds =
    {
        FlowTriggers.SceneEnter, FlowTriggers.StateChange, FlowTriggers.Tick, FlowTriggers.Manual,
        FlowTriggers.TrafficLight, FlowTriggers.Time, FlowTriggers.Sun, FlowTriggers.Affection, FlowTriggers.AiCall,
    };

    /// <summary><c>flows.list</c>：这张地图上的流程图规则（按写入顺序）与可选的触发种类。</summary>
    private object? FlowsList()
    {
        return new
        {
            rules = _map.Map.Flows.Select(DescribeFlowRule).ToList(),
            triggers = FlowTriggerIds.Select(id => new { id, text = FlowTriggers.Display(id) }).ToList(),
        };
    }

    /// <summary>
    /// <c>flows.run</c>：真的试跑一条规则（走 FlowService.RunRuleAsync，与游戏里触发时同一条路）。
    /// 名字对不上就如实说，不假装跑过。
    /// </summary>
    private async Task<object?> FlowsRunAsync(JsonElement p)
    {
        var service = Application.Current?.Handler?.MauiContext?.Services?
            .GetService(typeof(FlowService)) as FlowService
            ?? throw new WebBridgeException("E_BACKEND", "流程服务没有注册到 DI，跑不了规则。");
        var nameOrId = OptionalText(p, "nameOrId").Trim();
        if (nameOrId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "flows.run 需要 {nameOrId}。");
        var ok = await service.RunRuleAsync(nameOrId);
        Emit("data.changed", new { what = "flows" });
        return new
        {
            ok,
            message = ok ? $"跑了一遍「{nameOrId}」：动作执行完了，去场景里看结果。" : $"没跑成「{nameOrId}」：没有这条规则，或者它现在被停用了。",
        };
    }

    /// <summary>
    /// <c>flows.save</c>：整条规则写回地图（名字 / 启用 / 触发 / 动作 / 冷却）。
    /// 传 id 是改，不传是新建；动作只收「提示」与「改状态」这两种能安全表达的。
    /// </summary>
    private async Task<object?> FlowsSaveAsync(JsonElement p)
    {
        var name = RequiredText(p, "name").Trim();
        if (name.Length == 0) throw new WebBridgeException("E_REJECTED", "规则要先有个名字。");
        var map = _map.Map;
        var id = OptionalText(p, "id").Trim();
        var rule = id.Length > 0 ? map.FlowById(id) : null;
        if (rule is null)
        {
            rule = new FlowRule { Id = Guid.NewGuid().ToString("N")[..8] };
            map.Flows.Add(rule);
        }
        rule.Name = name;
        rule.Enabled = OptionalBool(p, "enabled") ?? rule.Enabled;
        var trigger = OptionalText(p, "trigger").Trim();
        if (trigger.Length > 0) rule.Trigger = trigger;
        rule.TriggerKey = OptionalText(p, "triggerKey").Trim();
        rule.CooldownSeconds = p.TryGetProperty("cooldown", out var cd) && cd.ValueKind == JsonValueKind.Number
            ? Math.Max(0, cd.GetInt32())
            : 0;
        rule.Note = OptionalText(p, "note");

        if (p.TryGetProperty("actions", out var acts) && acts.ValueKind == JsonValueKind.Array)
        {
            rule.Actions.Clear();
            foreach (var item in acts.EnumerateArray())
            {
                var kind = OptionalText(item, "kind").Trim().ToLowerInvariant();
                var text = OptionalText(item, "text").Trim();
                if (kind == "notify" && text.Length > 0)
                    rule.Actions.Add(new FlowAction { Kind = FlowActionKinds.Notify, Value = text });
                else if (kind == "state" && text.Length > 0)
                    rule.Actions.Add(new FlowAction
                    {
                        Kind = FlowActionKinds.SetState,
                        Key = OptionalText(item, "key").Trim(),
                        Value = text,
                    });
            }
        }

        await _map.SaveAsync();
        Emit("data.changed", new { what = "flows" });
        return new { ok = true, rule = DescribeFlowRule(rule) };
    }

    /// <summary><c>flows.delete</c>：删一条规则。</summary>
    private async Task<object?> FlowsDeleteAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "flows.delete 需要 {id}。");
        var map = _map.Map;
        var removed = map.Flows.RemoveAll(rule => rule.Id == id);
        if (removed == 0) throw new WebBridgeException("E_REJECTED", "没有这条规则了。");
        await _map.SaveAsync();
        Emit("data.changed", new { what = "flows" });
        return new { ok = true, id };
    }

    // ==================== 心理状况 ====================

    private MentalHealthService? Mental => Application.Current?.Handler?.MauiContext?.Services?
        .GetService(typeof(MentalHealthService)) as MentalHealthService;

    /// <summary><c>mental.list</c>：这个角色身上现在挂着的心理状况（含严重度与备注）。</summary>
    private async Task<object?> MentalListAsync(JsonElement p)
    {
        var service = Mental ?? throw new WebBridgeException("E_BACKEND", "心理状况服务没有注册到 DI，读不了。");
        var charId = OptionalText(p, "charId").Trim();
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "mental.list 需要 {charId}。");
        var states = await service.ListAsync(charId);
        return new
        {
            charId,
            states = states.Select(state => new
            {
                id = state.Id,
                name = service.Find(state.Id)?.Name ?? state.Id,
                severity = state.Severity,
                severityText = MentalHealthService.SeverityName(state.Severity),
                stability = Math.Round(state.Stability, 2),
                since = state.Since.ToString("o"),
                note = state.Note,
            }).ToList(),
        };
    }

    /// <summary><c>mental.set</c>：把一条心理状况加到角色身上（或改它的严重度与备注）。</summary>
    private async Task<object?> MentalSetAsync(JsonElement p)
    {
        var service = Mental ?? throw new WebBridgeException("E_BACKEND", "心理状况服务没有注册到 DI，写不了。");
        var charId = OptionalText(p, "charId").Trim();
        var idOrName = OptionalText(p, "condition").Trim();
        if (charId.Length == 0 || idOrName.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "mental.set 需要 {charId, condition}。");
        var severity = p.TryGetProperty("severity", out var s) && s.ValueKind == JsonValueKind.Number ? s.GetInt32() : 1;
        var (ok, message) = await service.SetAsync(charId, idOrName, Math.Clamp(severity, 1, 3), OptionalText(p, "note"));
        if (!ok) throw new WebBridgeException("E_REJECTED", message);
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, message };
    }

    /// <summary><c>mental.remove</c>：摘掉一条心理状况。</summary>
    private async Task<object?> MentalRemoveAsync(JsonElement p)
    {
        var service = Mental ?? throw new WebBridgeException("E_BACKEND", "心理状况服务没有注册到 DI，写不了。");
        var charId = OptionalText(p, "charId").Trim();
        var idOrName = OptionalText(p, "condition").Trim();
        if (charId.Length == 0 || idOrName.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "mental.remove 需要 {charId, condition}。");
        if (!await service.RemoveAsync(charId, idOrName))
            throw new WebBridgeException("E_REJECTED", "这个角色身上没有这一条。");
        Emit("data.changed", new { what = "characters" });
        return new { ok = true };
    }

    // ==================== 桌宠动画（PetStudio） ====================

    private static object DescribePetPack(PetAnimationPack? pack)
    {
        if (pack is null) return new { exists = false, states = new List<object>() };
        return new
        {
            exists = true,
            states = pack.States.Select(state => new
            {
                id = state.Id,
                name = state.Name,
                frames = state.Frames.Count,
                fps = Math.Round(state.Fps, 1),
                complete = state.IsComplete,
                previewUrl = state.Frames.Count == 0 ? "" : AssetUrl(state.Frames[0]),
            }).ToList(),
        };
    }

    /// <summary><c>pet.studio.state</c>：某个角色已经生成到哪一步（每个状态几帧、首帧预览）。</summary>
    private async Task<object?> PetStudioStateAsync(JsonElement p)
    {
        var service = Application.Current?.Handler?.MauiContext?.Services?
            .GetService(typeof(PetStudioService)) as PetStudioService
            ?? throw new WebBridgeException("E_BACKEND", "桌宠工作室服务没有注册到 DI，读不了。");
        var charId = OptionalText(p, "charId").Trim();
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "pet.studio.state 需要 {charId}。");
        var pack = await service.LoadPackAsync(charId);
        return new
        {
            charId,
            cadence = service.PlanWalkCadence().ToString(),
            pack = DescribePetPack(pack),
        };
    }

    /// <summary>
    /// <c>pet.studio.generate</c>：一串状态逐帧出图（要开画面生成，慢，按长超时发）。
    /// 中途取消由 <c>pet.studio.cancel</c> 发信号，画好的帧会留下。
    /// </summary>
    private async Task<object?> PetStudioGenerateAsync(JsonElement p)
    {
        var service = Application.Current?.Handler?.MauiContext?.Services?
            .GetService(typeof(PetStudioService)) as PetStudioService
            ?? throw new WebBridgeException("E_BACKEND", "桌宠工作室服务没有注册到 DI，生成不了。");
        var charId = OptionalText(p, "charId").Trim();
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "pet.studio.generate 需要 {charId}。");
        _petCts?.Dispose();
        _petCts = new CancellationTokenSource();
        try
        {
            var result = await service.GenerateAsync(charId, null, _petCts.Token);
            if (result.Cancelled)
                return new { ok = false, cancelled = true, message = "已取消，但画好的帧都留在素材包里了。" };
            if (!result.Success) throw new WebBridgeException("E_REJECTED", result.Message);
            Emit("data.changed", new { what = "pet" });
            return new { ok = true, cancelled = false, message = result.Message, frames = result.GeneratedFrames };
        }
        finally
        {
            _petCts?.Dispose();
            _petCts = null;
        }
    }

    /// <summary><c>pet.studio.cancel</c>：让正在跑的那一批停在两帧之间。</summary>
    private object? PetStudioCancel()
    {
        var cts = _petCts;
        if (cts is null || cts.IsCancellationRequested)
            return new { ok = false, message = "现在没有在生成的桌宠动画。" };
        cts.Cancel();
        return new { ok = true, message = "正在取消…（会把手上这一帧画完再停）" };
    }

    // ==================== 地图生成器（检索 / 取片 / 导入 / 导出） ====================

    /// <summary>地图检索与取片：把真实地点变成一张能走的地图。</summary>
    private MapImportService? MapImporter => Application.Current?.Handler?.MauiContext?.Services?
        .GetService(typeof(MapImportService)) as MapImportService;

    /// <summary>给还缺背景的场景补 AI 图（要开到画面生成）。</summary>
    private MapBackgroundService? MapBackgrounds => Application.Current?.Handler?.MauiContext?.Services?
        .GetService(typeof(MapBackgroundService)) as MapBackgroundService;

    /// <summary>一条检索结果从请求里读回来（前端把上次给它的那条原样送回来，宿主不存悬空状态）。</summary>
    private static MapSearchHit ReadMapHit(JsonElement p)
    {
        double Num(string name)
            => p.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetDouble() : 0;

        return new MapSearchHit
        {
            Name = OptionalText(p, "name"),
            AdminPath = OptionalText(p, "adminPath"),
            Kind = OptionalText(p, "kind"),
            PlaceId = OptionalText(p, "placeId"),
            Latitude = Num("latitude"),
            Longitude = Num("longitude"),
            Source = OptionalText(p, "source"),
            South = Num("south"),
            West = Num("west"),
            North = Num("north"),
            East = Num("east"),
        };
    }

    private static MapImportOptions ReadMapOptions(JsonElement p)
    {
        var radius = p.TryGetProperty("radius", out var r) && r.ValueKind == JsonValueKind.Number ? r.GetDouble() : 500;
        return new MapImportOptions
        {
            RadiusMeters = Math.Clamp(radius, 50, MapImportOptions.MaxRadiusMeters),
            UseHitBoundingBox = OptionalBool(p, "useBox") ?? false,
        };
    }

    private static object DescribeMapBuild(MapBuildResult built) => new
    {
        roads = built.Roads,
        buildings = built.Buildings,
        namedPlaces = built.NamedPlaces,
        junctions = built.Junctions,
        regions = built.Regions,
        extent = built.Extent,
        warning = built.Warning,
        truncated = built.Truncated,
        scaleText = built.ScaleText,
        sceneCount = built.Map.AllScenes.Count(),
        message = $"这一片实际取到：{built.Roads} 段道路 · {built.Buildings} 栋建筑 · {built.NamedPlaces} 个带名字的地点 · {built.Junctions} 个路口",
    };

    /// <summary><c>map.amapKey.set</c>：记下高德 Key（存 Preferences）；留空就是回到开放街道图。</summary>
    private object? MapAmapKeySet(JsonElement p)
    {
        var importer = MapImporter ?? throw new WebBridgeException("E_BACKEND", "地图导入服务没有注册到 DI，存不了 Key。");
        var key = OptionalText(p, "key").Trim();
        importer.AmapKey = key;
        return new
        {
            ok = true,
            hasKey = importer.HasAmapKey,
            message = key.Length == 0 ? "已清空高德 Key：检索回到开放街道图。" : "高德 Key 存好了，下次检索改走高德。",
        };
    }

    /// <summary>
    /// <c>map.search</c>：按地名或「120.15,30.27」这样的经纬度找一片地方。
    /// 高德与开放街道图两边都会问；高德挂了顶上来的事由 <c>note</c> 说明。
    /// </summary>
    private async Task<object?> MapSearchAsync(JsonElement p)
    {
        var importer = MapImporter ?? throw new WebBridgeException("E_BACKEND", "地图导入服务没有注册到 DI，搜不了。");
        var query = OptionalText(p, "query").Trim();
        if (query.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "map.search 需要 {query}：城市、区县、街道或经纬度。");
        var hits = await importer.SearchAsync(query, CancellationToken.None);
        return new
        {
            query,
            hits = hits.Select(hit => new
            {
                name = hit.Name,
                adminPath = hit.AdminPath,
                kind = hit.Kind,
                placeId = hit.PlaceId,
                latitude = hit.Latitude,
                longitude = hit.Longitude,
                source = hit.Source,
                sourceLabel = hit.SourceLabel,
                south = hit.South,
                west = hit.West,
                north = hit.North,
                east = hit.East,
                hasBox = hit.HasBoundingBox,
                title = hit.Title,
                subtitle = hit.Subtitle,
                boxWidthMeters = Math.Round(hit.BoxWidthMeters),
                boxHeightMeters = Math.Round(hit.BoxHeightMeters),
            }).ToList(),
            note = importer.LastSearchNote,
            message = hits.Count == 0 ? "两边都没找到这一片：写全一点试试（「杭州市上城区」比「上城区」准）。" : $"找到 {hits.Count} 处。",
        };
    }

    /// <summary><c>map.build</c>：只数这一片有多少路、多少楼（不落盘、不改地图）。</summary>
    private async Task<object?> MapBuildAsync(JsonElement p)
    {
        var importer = MapImporter ?? throw new WebBridgeException("E_BACKEND", "地图导入服务没有注册到 DI，取不了片。");
        var built = await importer.FetchAsync(ReadMapHit(p), ReadMapOptions(p), CancellationToken.None);
        return DescribeMapBuild(built);
    }

    /// <summary><c>map.adopt</c>：取片并把它变成当前这一局的地图（这一步之后走路、天气都按新图来）。</summary>
    private async Task<object?> MapAdoptAsync(JsonElement p)
    {
        var importer = MapImporter ?? throw new WebBridgeException("E_BACKEND", "地图导入服务没有注册到 DI，取不了片。");
        var built = await importer.FetchAsync(ReadMapHit(p), ReadMapOptions(p), CancellationToken.None);
        if (!built.Map.AllScenes.Any())
            throw new WebBridgeException("E_REJECTED", "这一片一个建筑或店铺都没有，导进游戏也是一张空图：换个地点或把半径调大。");
        var message = await _map.AdoptAsync(built.Map);
        Emit("data.changed", new { what = "map" });
        return new { ok = true, message, sceneCount = built.Map.AllScenes.Count() };
    }

    /// <summary><c>map.importJson</c>：导入一份自己准备的地图 JSON（形状与路名，背景另说）。</summary>
    private async Task<object?> MapImportJsonAsync()
    {
        var message = await _map.ImportAsync();
        var ok = message.StartsWith("已导入", StringComparison.Ordinal);
        var cancelled = message.StartsWith("已取消", StringComparison.Ordinal);
        if (ok) Emit("data.changed", new { what = "map" });
        return new { ok, cancelled, message };
    }

    /// <summary><c>map.exportJson</c>：把当前地图导出成 JSON（系统保存对话框）。</summary>
    private async Task<object?> MapExportJsonAsync()
    {
        var message = await _map.ExportAsync();
        var ok = message.StartsWith("已导出", StringComparison.Ordinal);
        var cancelled = message.StartsWith("已取消", StringComparison.Ordinal);
        return new { ok, cancelled, message };
    }

    /// <summary>
    /// <c>map.background.fill</c>：给还缺背景的场景补一批 AI 图（最多 12 张，一次一批）。
    /// 没开画面生成时把宿主原话交给界面，不假装画过。
    /// </summary>
    private async Task<object?> MapBackgroundFillAsync(JsonElement p)
    {
        var backgrounds = MapBackgrounds ?? throw new WebBridgeException("E_BACKEND", "地图背景服务没有注册到 DI，补不了图。");
        if (!backgrounds.Enabled)
            throw new WebBridgeException("E_REJECTED", "画面生成没有开启（设置 → AI → 画面生成），补不了背景。");
        var limit = p.TryGetProperty("limit", out var l) && l.ValueKind == JsonValueKind.Number ? l.GetInt32() : 6;
        var result = await backgrounds.FillMissingAsync(_map.Map, limit, null, CancellationToken.None);
        // FillMissingAsync 自己会存，改完把新的背景数说清楚。
        await _map.SaveAsync();
        Emit("data.changed", new { what = "map" });
        return new
        {
            done = result.Done,
            failed = result.Failed,
            total = result.Total,
            message = result.Message ?? (result.AllOk ? $"补好了 {result.Done} 张。" : $"补好 {result.Done} 张，{result.Failed} 张没成。"),
        };
    }

    // ==================== 立绘 / 形象包（FigurePack） ====================

    /// <summary>形象包服务：读包、渲染合成图、绑定到角色。</summary>
    private Modules.Outfit.FigurePackService? Figures => Application.Current?.Handler?.MauiContext?.Services?
        .GetService(typeof(Modules.Outfit.FigurePackService)) as Modules.Outfit.FigurePackService;

    /// <summary>素材流水线：AI 出部件表并切图、从帧序列/视频导入动作。</summary>
    private Modules.Outfit.OutfitAssetPipeline? Pipeline => Application.Current?.Handler?.MauiContext?.Services?
        .GetService(typeof(Modules.Outfit.OutfitAssetPipeline)) as Modules.Outfit.OutfitAssetPipeline;

    /// <summary>
    /// <c>figures.list</c>：所有形象包 + 每个角色当前绑的是哪一个。
    /// 一组给出，前端才知道「这个包绑在谁身上」，不用再单独问一次。
    /// </summary>
    private async Task<object?> FiguresListAsync()
    {
        var figures = Figures ?? throw new WebBridgeException("E_BACKEND", "形象包服务没有注册到 DI，读不了包。");
        var packs = await figures.ListPacksAsync();
        var all = await _characters.ListAsync();
        return new
        {
            packs = packs.Select(info => new
            {
                id = info.Id,
                name = info.Name,
                parts = info.PartCount,
                outfits = info.OutfitCount,
                schemes = info.SchemeCount,
                motions = info.MotionCount,
            }).ToList(),
            characters = all.Select(ch => new
            {
                id = ch.Profile.Id,
                name = ch.Profile.Name,
                figurePackId = ch.FigurePackId ?? "",
            }).ToList(),
            hasVideoFrames = Modules.Outfit.OutfitAssetPipeline.HasVideoFrameExtractor,
        };
    }

    /// <summary><c>figures.preview</c>：渲染一张合成图（静态或动作第 n 帧）交给前端显示。</summary>
    private async Task<object?> FiguresPreviewAsync(JsonElement p)
    {
        var figures = Figures ?? throw new WebBridgeException("E_BACKEND", "形象包服务没有注册到 DI，渲染不了。");
        var packId = OptionalText(p, "packId");
        if (packId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "figures.preview 需要 {packId}。");
        var outfitId = OptionalText(p, "outfitId");
        var schemeId = OptionalText(p, "schemeId");
        var emotion = OptionalText(p, "emotion");
        var motionId = OptionalText(p, "motionId");
        var frame = p.TryGetProperty("frame", out var f) && f.ValueKind == JsonValueKind.Number ? f.GetInt32() : 0;

        var path = motionId.Length > 0
            ? await figures.RenderMotionAsync(packId, outfitId, schemeId, motionId, frame, 540, 960)
            : await figures.RenderAsync(packId, outfitId, schemeId, emotion, 540, 960);
        if (path is null)
            throw new WebBridgeException("E_BACKEND", "这张合成图渲染不出来：包的贴图可能缺了。");
        return new { packId, url = AssetUrl(FigureRelative(path, figures)) };
    }

    /// <summary>渲染缓存落在包目录里，转成存储根下的相对路径就能挂到 wab.assets 上。</summary>
    private static string FigureRelative(string absPath, Modules.Outfit.FigurePackService figures)
    {
        var root = figures.FiguresRoot.Replace('\\', '/');
        var path = absPath.Replace('\\', '/');
        var at = path.IndexOf("/assets/figures/", StringComparison.OrdinalIgnoreCase);
        return at >= 0 ? path[(at + 1)..] : path.StartsWith(root, StringComparison.OrdinalIgnoreCase)
            ? "assets/figures" + path[root.Length..]
            : path;
    }

    /// <summary>
    /// <c>figures.import</c>：把 zip 形象包解开装进 <c>assets/figures/&lt;id&gt;</c>。
    /// 目录里已经有同 id 的包时先回 <c>needsOverwrite=true</c>，由界面问一句再带 overwrite 重来 ——
    /// 覆盖会把旧贴图删掉，不能替用户点头。
    /// </summary>
    private async Task<object?> FiguresImportAsync(JsonElement p)
    {
        var figures = Figures ?? throw new WebBridgeException("E_BACKEND", "形象包服务没有注册到 DI，导不进去。");
        var overwrite = OptionalBool(p, "overwrite") ?? false;

        var pick = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickAsync(
            new PickOptions
            {
                PickerTitle = "选择形象包 zip",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    [DevicePlatform.WinUI] = new[] { ".zip" },
                    [DevicePlatform.Android] = new[] { "application/zip" },
                }),
            }));
        if (pick is null) return new { canceled = true, needsOverwrite = false, id = "", message = "" };

        var root = figures.FiguresRoot;
        Directory.CreateDirectory(root);
        var temp = Path.Combine(Path.GetTempPath(), "wab-figure-" + Guid.NewGuid().ToString("N")[..8]);
        try
        {
            Directory.CreateDirectory(temp);
            string? packId = null;
            using (var zip = System.IO.Compression.ZipFile.OpenRead(pick.FullPath))
            {
                foreach (var entry in zip.Entries)
                {
                    // 路径先展开再校验前缀：zip 里写 ../ 不能把文件扔到包外面去。
                    var target = Path.GetFullPath(Path.Combine(temp, entry.FullName));
                    if (!target.StartsWith(Path.GetFullPath(temp) + Path.DirectorySeparatorChar, StringComparison.Ordinal)
                        && target != Path.GetFullPath(temp))
                        throw new WebBridgeException("E_REJECTED", "这个 zip 里有跳目录的条目（..），没有导入。");
                    if (entry.FullName.EndsWith('/')) { Directory.CreateDirectory(target); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    using (var source = entry.Open())
                    using (var sink = File.Create(target))
                        await source.CopyToAsync(sink);
                    if (packId is null && Path.GetFileName(entry.FullName).Equals("figure.json", StringComparison.OrdinalIgnoreCase))
                        packId = Path.GetFileName(Path.GetDirectoryName(target));
                }
            }

            // figure.json 里声明的 id 更权威；读不出来就用目录名，再不行用 zip 文件名。
            var manifest = Directory.EnumerateFiles(temp, "figure.json", SearchOption.AllDirectories).FirstOrDefault();
            if (manifest is not null)
            {
                try
                {
                    using var doc = JsonDocument.Parse(await File.ReadAllTextAsync(manifest));
                    if (doc.RootElement.TryGetProperty("Id", out var idEl) && idEl.ValueKind == JsonValueKind.String)
                        packId = idEl.GetString();
                    else if (doc.RootElement.TryGetProperty("id", out var idEl2) && idEl2.ValueKind == JsonValueKind.String)
                        packId = idEl2.GetString();
                }
                catch (Exception ex)
                {
                    App.WriteLog("WebBridge.FiguresImport manifest -> " + ex.Message);
                }
            }
            if (string.IsNullOrWhiteSpace(packId))
                packId = Path.GetFileNameWithoutExtension(pick.FileName);
            packId = (packId ?? "").Trim();
            if (!Modules.Outfit.FigurePackService.IsValidPackId(packId))
                throw new WebBridgeException("E_REJECTED", "这个 zip 没有可用的包 id（不能带路径分隔符或 ..）。");

            var targetDir = Path.Combine(root, packId!);
            if (Directory.Exists(targetDir))
            {
                if (!overwrite)
                {
                    SafeDeleteDir(temp);
                    return new { canceled = false, needsOverwrite = true, id = packId, message = $"已经有「{packId}」这个包了。" };
                }
                Directory.Delete(targetDir, true);
            }
            Directory.Move(temp, targetDir);
            figures.Invalidate(packId);
            Emit("data.changed", new { what = "figures" });
            return new { canceled = false, needsOverwrite = false, id = packId, message = $"形象包「{packId}」导入完成。" };
        }
        catch (WebBridgeException) { SafeDeleteDir(temp); throw; }
        catch (Exception ex)
        {
            SafeDeleteDir(temp);
            App.WriteLog("WebBridge.FiguresImport -> " + ex);
            throw new WebBridgeException("E_BACKEND", "导入失败：" + ex.Message);
        }
    }

    private static void SafeDeleteDir(string dir)
    {
        try { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
        catch (Exception ex) { App.WriteLog("WebBridge.SafeDeleteDir -> " + ex.Message); }
    }

    /// <summary><c>figures.delete</c>：删掉一个形象包（绑着它的角色会回到旧版立绘）。</summary>
    private async Task<object?> FiguresDeleteAsync(JsonElement p)
    {
        var figures = Figures ?? throw new WebBridgeException("E_BACKEND", "形象包服务没有注册到 DI，删不了。");
        var packId = OptionalText(p, "packId").Trim();
        if (packId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "figures.delete 需要 {packId}。");
        if (!Modules.Outfit.FigurePackService.IsValidPackId(packId)) throw new WebBridgeException("E_BAD_PARAMS", "包 id 不合法。");
        var dir = figures.PackDirectory(packId);
        if (!Directory.Exists(dir)) throw new WebBridgeException("E_REJECTED", "这个包已经不在了。");
        SafeDeleteDir(dir);
        figures.Invalidate(packId);
        Emit("data.changed", new { what = "figures" });
        return new { ok = true, packId };
    }

    /// <summary><c>figures.bind</c>：把形象包绑到角色身上（写 <c>CharacterData.FigurePackId</c>）。</summary>
    private async Task<object?> FiguresBindAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId").Trim();
        var packId = OptionalText(p, "packId").Trim();
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "figures.bind 需要 {charId, packId}。");
        var all = await _characters.ListAsync();
        var ch = all.FirstOrDefault(row => row.Profile.Id == charId)
            ?? throw new WebBridgeException("E_REJECTED", "没有这个角色。");
        if (!await _characters.UpdateAsync(ch with { FigurePackId = packId }))
            throw new WebBridgeException("E_BACKEND", "绑定失败：角色资料没能写进盘。");
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, charId, packId };
    }

    /// <summary><c>figures.unbind</c>：解绑，回到旧版立绘素材。</summary>
    private async Task<object?> FiguresUnbindAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId").Trim();
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "figures.unbind 需要 {charId}。");
        var all = await _characters.ListAsync();
        var ch = all.FirstOrDefault(row => row.Profile.Id == charId)
            ?? throw new WebBridgeException("E_REJECTED", "没有这个角色。");
        if (!await _characters.UpdateAsync(ch with { FigurePackId = "" }))
            throw new WebBridgeException("E_BACKEND", "解绑失败：角色资料没能写进盘。");
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, charId };
    }

    /// <summary><c>figures.motion.importFrames</c>：选一串帧图当动作（顺序按选中的顺序）。</summary>
    private async Task<object?> FiguresMotionFramesAsync(JsonElement p)
    {
        var pipeline = Pipeline ?? throw new WebBridgeException("E_BACKEND", "素材流水线没有注册到 DI，导不进来。");
        var packId = OptionalText(p, "packId").Trim();
        var motionId = OptionalText(p, "motionId").Trim();
        if (packId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "figures.motion.importFrames 需要 {packId}。");
        if (motionId.Length == 0) motionId = "walk";
        var fps = p.TryGetProperty("fps", out var f) && f.ValueKind == JsonValueKind.Number ? f.GetDouble() : 10;
        if (fps is < 1 or > 30) throw new WebBridgeException("E_REJECTED", "帧率要在 1–30 之间。");
        var loop = OptionalBool(p, "loop") ?? true;

        var picks = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickMultipleAsync(
            new PickOptions
            {
                PickerTitle = "选择动作帧（按文件名顺序）",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    [DevicePlatform.WinUI] = new[] { ".png", ".jpg", ".jpeg", ".webp", ".bmp" },
                    [DevicePlatform.Android] = new[] { "image/*" },
                }),
            }));
        var files = picks?.Where(item => item is not null).Select(item => item!.FullPath).ToList() ?? new List<string>();
        if (files.Count == 0) return new { canceled = true, message = "", frames = 0 };

        var result = await pipeline.ImportMotionFromFramesAsync(packId, motionId, files, (int)Math.Round(1000.0 / fps), loop);
        if (!result.Success) throw new WebBridgeException("E_REJECTED", result.Message);
        Emit("data.changed", new { what = "figures" });
        return new { canceled = false, message = result.Message, frames = result.FrameCount };
    }

    /// <summary><c>figures.motion.importVideo</c>：透明背景视频抽帧成动作（本机没 ffmpeg 就如实说）。</summary>
    private async Task<object?> FiguresMotionVideoAsync(JsonElement p)
    {
        var pipeline = Pipeline ?? throw new WebBridgeException("E_BACKEND", "素材流水线没有注册到 DI，导不进来。");
        if (!Modules.Outfit.OutfitAssetPipeline.HasVideoFrameExtractor)
            throw new WebBridgeException("E_REJECTED", "本机没找到 ffmpeg，视频抽帧不可用；把视频拆成 PNG 帧再导入即可。");
        var packId = OptionalText(p, "packId").Trim();
        if (packId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "figures.motion.importVideo 需要 {packId}。");
        var motionId = OptionalText(p, "motionId").Trim();
        if (motionId.Length == 0) motionId = "walk";
        var fps = p.TryGetProperty("fps", out var f) && f.ValueKind == JsonValueKind.Number ? f.GetDouble() : 10;
        if (fps is < 1 or > 30) throw new WebBridgeException("E_REJECTED", "帧率要在 1–30 之间。");
        var loop = OptionalBool(p, "loop") ?? true;

        var pick = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickAsync(
            new PickOptions
            {
                PickerTitle = "选择透明背景视频",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    [DevicePlatform.WinUI] = new[] { ".mp4", ".mov", ".webm", ".mkv" },
                    [DevicePlatform.Android] = new[] { "video/*" },
                }),
            }));
        if (pick is null) return new { canceled = true, message = "", frames = 0 };

        var result = await pipeline.ImportMotionFromVideoAsync(packId, motionId, pick.FullPath, fps, loop);
        if (!result.Success) throw new WebBridgeException("E_REJECTED", result.Message);
        Emit("data.changed", new { what = "figures" });
        return new { canceled = false, message = result.Message, frames = result.FrameCount };
    }

    /// <summary>
    /// <c>figures.generate</c>：让生图模型画一张部件素材表，按网格切件写进包。
    /// 生图本身要配置并花钱，没开就照宿主原话回去。
    /// </summary>
    private async Task<object?> FiguresGenerateAsync(JsonElement p)
    {
        var pipeline = Pipeline ?? throw new WebBridgeException("E_BACKEND", "素材流水线没有注册到 DI，生成不了。");
        var packId = OptionalText(p, "packId").Trim();
        var prompt = OptionalText(p, "prompt").Trim();
        if (packId.Length == 0 || prompt.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "figures.generate 需要 {packId, prompt}。");
        if (!Modules.Outfit.FigurePackService.IsValidPackId(packId))
            throw new WebBridgeException("E_REJECTED", "包 id 不合法：不能带路径分隔符、..、首尾点或非法文件名字符。");
        var rows = p.TryGetProperty("rows", out var r) && r.ValueKind == JsonValueKind.Number ? r.GetInt32() : 2;
        var columns = p.TryGetProperty("columns", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : 2;
        if (rows is < 1 or > 8 || columns is < 1 or > 8)
            throw new WebBridgeException("E_REJECTED", "行数/列数要在 1–8 之间。");
        var slot = OptionalText(p, "slot").Trim();
        var name = OptionalText(p, "name").Trim();

        var result = await pipeline.GeneratePartsAsync(
            packId,
            prompt,
            new Modules.Outfit.OutfitSliceOptions
            {
                Rows = rows,
                Columns = columns,
                DefaultSlot = slot.Length == 0 ? "accessory" : slot,
                PackName = name.Length == 0 ? packId : name,
            },
            null,
            "1024x1024");
        if (!result.Success) throw new WebBridgeException("E_REJECTED", result.Message);
        Emit("data.changed", new { what = "figures" });
        return new { ok = true, packId, message = result.Message, files = result.WrittenFiles.Count };
    }

    // ==================== 用量统计 ====================

    /// <summary>用量账本：token 与花费都记在本地盘上（CostEstimatorService）。</summary>
    private CostEstimatorService? Usage => Application.Current?.Handler?.MauiContext?.Services?
        .GetService(typeof(CostEstimatorService)) as CostEstimatorService;

    /// <summary>
    /// <c>usage.stats</c>：总览（今日 / 近 7 天 / 累计）、三个维度的明细、时间序列、星期×小时热力与单价表。
    /// 一页要的东西一次给齐，省得前端为同一份账本打五枪。
    /// </summary>
    private async Task<object?> UsageStatsAsync(JsonElement p)
    {
        var usage = Usage ?? throw new WebBridgeException("E_BACKEND", "用量账本没有注册到 DI，读不了统计。");
        var days = p.TryGetProperty("days", out var d) && d.ValueKind == JsonValueKind.Number
            ? Math.Clamp(d.GetInt32(), 7, 90)
            : 14;

        var overview = await usage.OverviewAsync();
        var byModel = await usage.ModelUsageRowsAsync();
        var byCharacter = await usage.CharacterUsageRowsAsync();
        var byDay = await usage.DayUsageRowsAsync(days);
        var heat = await usage.HeatmapAsync();
        var prices = await usage.PricesAsync();

        object Span(CostEstimatorService.UsageSpan span) => new
        {
            calls = span.Calls,
            prompt = span.Prompt,
            completion = span.Completion,
            cachedInput = span.CachedInput,
            cachedOutput = span.CachedOutput,
            cost = Math.Round(span.Cost, 4),
            billed = span.BilledTokens,
            pricePerMillion = Math.Round(span.PricePerMillion, 3),
        };

        return new
        {
            hasPrices = usage.HasPrices,
            overview = new
            {
                today = Span(overview.Today),
                last7 = Span(overview.Last7),
                all = Span(overview.All),
            },
            byModel = byModel.Select(row => new
            {
                model = row.Model,
                calls = row.Calls,
                prompt = row.Prompt,
                completion = row.Completion,
                cachedInput = row.CachedInput,
                cachedOutput = row.CachedOutput,
                cost = Math.Round(row.Cost, 4),
            }).ToList(),
            byCharacter = byCharacter.Select(row => new
            {
                name = row.Name,
                id = row.Id,
                calls = row.Calls,
                prompt = row.Prompt,
                completion = row.Completion,
                cachedInput = row.CachedInput,
                cachedOutput = row.CachedOutput,
                cost = Math.Round(row.Cost, 4),
            }).ToList(),
            byDay = byDay.Select(row => new
            {
                day = row.Day.ToString("yyyy-MM-dd"),
                calls = row.Calls,
                prompt = row.Prompt,
                completion = row.Completion,
                cachedInput = row.CachedInput,
                cachedOutput = row.CachedOutput,
                cost = Math.Round(row.Cost, 4),
            }).ToList(),
            heat = heat.Select(bucket => new
            {
                weekday = bucket.Weekday,
                hour = bucket.Hour,
                tokens = bucket.Tokens,
                calls = bucket.Calls,
            }).ToList(),
            prices = prices.Select(price => new
            {
                model = price.Model,
                input = price.InputPerMillion,
                output = price.OutputPerMillion,
                cachedInput = price.CachedInputPerMillion,
                cachedOutput = price.CachedOutputPerMillion,
            }).ToList(),
        };
    }

    /// <summary><c>usage.price.set</c>：录一个模型的单价（每百万 token，只填一侧也可以）。</summary>
    private async Task<object?> UsagePriceSetAsync(JsonElement p)
    {
        var usage = Usage ?? throw new WebBridgeException("E_BACKEND", "用量账本没有注册到 DI，录不了单价。");
        var model = OptionalText(p, "model").Trim();
        if (model.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "usage.price.set 需要 {model}。");
        double? Pick(string name)
            => p.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetDouble() : null;

        var (ok, message) = await usage.SetPriceAsync(model, Pick("input"), Pick("output"), Pick("cachedInput"), Pick("cachedOutput"));
        if (!ok) throw new WebBridgeException("E_REJECTED", message);
        Emit("data.changed", new { what = "usage" });
        return new { ok = true, model, message };
    }

    /// <summary><c>usage.export</c>：把账本导出成 CSV，交给系统保存对话框。</summary>
    private async Task<object?> UsageExportAsync()
    {
        var usage = Usage ?? throw new WebBridgeException("E_BACKEND", "用量账本没有注册到 DI，导不出。");
        var csv = await usage.ExportCsvAsync();
        var fileName = $"用量账本_{DateTime.Now:yyyyMMdd_HHmm}.csv";
        try
        {
            using var ms = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(csv));
            var saved = await CommunityToolkit.Maui.Storage.FileSaver.Default.SaveAsync(fileName, ms, CancellationToken.None);
            if (!saved.IsSuccessful)
                return new { ok = false, cancelled = true, fileName, message = "没有选保存位置，账本没导出。" };
            return new { ok = true, cancelled = false, fileName, path = saved.FilePath, message = $"已导出 {fileName}。" };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.UsageExport -> " + ex);
            throw new WebBridgeException("E_BACKEND", "系统保存对话框没打开：" + ex.Message);
        }
    }

    // ==================== 素材库（背景 / 音乐） ====================

    /// <summary>素材库服务：按需从 DI 取（它是单例，只在这里用）。</summary>
    private MaterialLibrary? Materials => Application.Current?.Handler?.MauiContext?.Services?
        .GetService(typeof(MaterialLibrary)) as MaterialLibrary;

    /// <summary>
    /// <c>materials.list</c>：背景库与音乐库两张表。
    /// 背景给缩略图（MP4 用首帧缓存），音乐给时长 —— 列表要能一眼看出「这是哪张图、多长」。
    /// </summary>
    private async Task<object?> MaterialsListAsync()
    {
        var lib = Materials ?? throw new WebBridgeException("E_BACKEND", "素材库服务没有注册到 DI，读不了素材。");
        await lib.EnsureLoadedAsync();
        return new
        {
            backgrounds = lib.BackgroundItems
                .Select(item => new
                {
                    id = item.Id,
                    name = item.Name,
                    format = item.Format,
                    isVideo = string.Equals(item.Format, "mp4", StringComparison.OrdinalIgnoreCase),
                    url = AssetUrl(item.RelPath),
                    thumbUrl = AssetUrl(string.IsNullOrWhiteSpace(item.ThumbRelPath) ? item.RelPath : item.ThumbRelPath),
                })
                .ToList(),
            music = lib.MusicItems
                .Select(item => new
                {
                    id = item.Id,
                    name = item.Name,
                    format = item.Format,
                    durationMs = item.DurationMs,
                    url = AssetUrl(item.RelPath),
                })
                .ToList(),
            roots = new { backgrounds = lib.BgRoot, audio = lib.AudioRoot },
        };
    }

    /// <summary><c>materials.importBackground</c>：弹选图框，把图/视频拷进背景库（同名同内容会去重）。</summary>
    private async Task<object?> MaterialsImportBackgroundAsync()
    {
        var lib = Materials ?? throw new WebBridgeException("E_BACKEND", "素材库服务没有注册到 DI，导不进去。");
        var pick = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickAsync(
            new PickOptions
            {
                PickerTitle = "选一张背景（JPG / PNG / MP4）",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    [DevicePlatform.WinUI] = new[] { ".jpg", ".jpeg", ".png", ".mp4" },
                    [DevicePlatform.Android] = new[] { "image/*", "video/mp4" },
                }),
            }));
        if (pick is null) return new { canceled = true, id = "", message = "" };

        var (ok, message, item) = await lib.ImportBackgroundAsync(pick.FullPath);
        if (!ok || item is null) throw new WebBridgeException("E_BACKEND", message.Length > 0 ? message : "这张背景没能进库。");
        Emit("data.changed", new { what = "materials" });
        return new { canceled = false, id = item.Id, message = message.Length > 0 ? message : $"导入了「{item.Name}」。" };
    }

    /// <summary><c>materials.importMusic</c>：弹选文件框，把音频拷进音乐库。</summary>
    private async Task<object?> MaterialsImportMusicAsync()
    {
        var lib = Materials ?? throw new WebBridgeException("E_BACKEND", "素材库服务没有注册到 DI，导不进去。");
        var pick = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickAsync(
            new PickOptions
            {
                PickerTitle = "选一首音乐（MP3 / WAV / M4A）",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    [DevicePlatform.WinUI] = new[] { ".mp3", ".wav", ".m4a", ".ogg" },
                    [DevicePlatform.Android] = new[] { "audio/*" },
                }),
            }));
        if (pick is null) return new { canceled = true, id = "", message = "" };

        var (ok, message, item) = await lib.ImportMusicAsync(pick.FullPath);
        if (!ok || item is null) throw new WebBridgeException("E_BACKEND", message.Length > 0 ? message : "这首音乐没能进库。");
        Emit("data.changed", new { what = "materials" });
        return new { canceled = false, id = item.Id, message = message.Length > 0 ? message : $"导入了「{item.Name}」。" };
    }

    /// <summary><c>materials.rename</c>：改名字（只改显示名，不动文件）。</summary>
    private async Task<object?> MaterialsRenameAsync(JsonElement p)
    {
        var lib = Materials ?? throw new WebBridgeException("E_BACKEND", "素材库服务没有注册到 DI，改不了名。");
        var kind = OptionalText(p, "kind").Trim().ToLowerInvariant();
        var id = OptionalText(p, "id").Trim();
        var name = OptionalText(p, "name").Trim();
        if (id.Length == 0 || name.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "materials.rename 需要 {kind, id, name}。");
        var ok = kind == "music" ? await lib.RenameMusicAsync(id, name) : await lib.RenameBackgroundAsync(id, name);
        if (!ok) throw new WebBridgeException("E_REJECTED", "这一件素材已经不在库里了。");
        Emit("data.changed", new { what = "materials" });
        return new { ok = true, id, name };
    }

    /// <summary><c>materials.delete</c>：从库里删掉这一件（文件一起删）。</summary>
    private async Task<object?> MaterialsDeleteAsync(JsonElement p)
    {
        var lib = Materials ?? throw new WebBridgeException("E_BACKEND", "素材库服务没有注册到 DI，删不了。");
        var kind = OptionalText(p, "kind").Trim().ToLowerInvariant();
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "materials.delete 需要 {kind, id}。");
        var ok = kind == "music" ? await lib.DeleteMusicAsync(id) : await lib.DeleteBackgroundAsync(id);
        if (!ok) throw new WebBridgeException("E_REJECTED", "这一件素材已经不在库里了。");
        Emit("data.changed", new { what = "materials" });
        return new { ok = true, id };
    }

    // ==================== 角色写盘：建 / 存 / 删 / 导出 ====================

    /// <summary>
    /// <c>character.create</c>：新建一个角色并立刻落盘。
    ///
    /// 校验与默认值照 NewCharacterViewModel.Create 那一路：名字与性别是唯一门槛
    /// （空名字进名册会在各处显示「（无名）」，空性别会一路按「未知」拼提示词，替用户猜一个不如直说）；
    /// 其余字段留空就落 <see cref="CharacterLibrary.CreateDefault"/> 的出厂值。副设定按最终的主设定重新播种。
    /// </summary>
    private async Task<object?> CharacterCreateAsync(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object)
            throw new WebBridgeException("E_BAD_PARAMS", "character.create 需要 {name, gender}。");

        var name = RequiredText(p, "name").Trim();
        var gender = RequiredText(p, "gender").Trim();
        if (name.Length == 0) throw new WebBridgeException("E_REJECTED", "名字不能空着：先给 TA 起个名字。");
        if (gender.Length == 0) throw new WebBridgeException("E_REJECTED", "选一个性别：称呼与周期规则都从这里来。");

        var draft = _characters.CreateDefault(name, gender, OptionalText(p, "personality"));
        var profile = draft.Profile with
        {
            Nickname = OptionalText(p, "nickname"),
            Greeting = OptionalText(p, "greeting"),
            UserAddress = Fallback(OptionalText(p, "userAddress"), draft.Profile.UserAddress),
            Description = Fallback(OptionalText(p, "description"), draft.Profile.Description),
            Birthday = CharacterAgeService.NormalizeBirthday(OptionalText(p, "birthday")),
            NaturalAging = OptionalBool(p, "naturalAging") ?? draft.Profile.NaturalAging,
            IsRomanceTarget = OptionalBool(p, "romance") ?? draft.Profile.IsRomanceTarget,
        };

        var data = draft with
        {
            Profile = profile,
            SpriteMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase),
            SubProfile = CharacterSubProfileService.Seed(profile),
            Voice = new CharacterVoice(),
            Model = new CharacterModelBinding(),
        };

        if (!await _characters.AddAsync(data))
            throw new WebBridgeException("E_BACKEND", "角色表这次没能写进盘，这个角色没有建立。");

        Emit("data.changed", new { what = "characters" });
        return new { id = profile.Id, name = profile.Name, gender = profile.Gender };
    }

    /// <summary>
    /// <c>character.save</c>：把工作室表单改过的字段写回角色，立即落盘。
    ///
    /// 只认 <see cref="SaveFields"/> 里那批键（工作室表单真能改的那些），按「传了哪个就写哪个」合并到盘上那一份，
    /// 没传的字段一个都不碰 —— 前端不整份覆盖，页面上没从盘上读出来的字段就不会被空值冲掉。
    /// 认不出的键一律 E_BAD_PARAMS：不猜着写，也不假装写过了。
    /// </summary>
    private async Task<object?> CharacterSaveAsync(JsonElement p)
    {
        var id = ReadId(p, "character.save");
        if (!p.TryGetProperty("fields", out var fields) || fields.ValueKind != JsonValueKind.Object)
            throw new WebBridgeException("E_BAD_PARAMS", "character.save 需要 {id, fields}。");

        var all = await _characters.ListAsync();
        var ch = all.FirstOrDefault(x => x.Profile.Id == id);
        if (ch is null) throw new WebBridgeException("E_REJECTED", "角色库里没有这个人，没有可保存的对象。");

        var profile = ch.Profile;
        var state = ch.State;
        var overrides = ch.Overrides ?? new CharacterOverrides();
        var voice = ch.Voice ?? new CharacterVoice();
        var ageTouched = false;
        var written = new List<string>();

        foreach (var kv in fields.EnumerateObject())
        {
            var key = kv.Name;
            var value = kv.Value;
            switch (key)
            {
                // ── 设定 ──────────────────────────────────────────────
                case "name":
                {
                    var v = Text(value, key).Trim();
                    if (v.Length > 0) profile = profile with { Name = v };
                    break;
                }
                case "nickname": profile = profile with { Nickname = Text(value, key).Trim() }; break;
                case "userAddress":
                {
                    var v = Text(value, key).Trim();
                    if (v.Length > 0) profile = profile with { UserAddress = v };
                    break;
                }
                case "gender":
                {
                    var v = Text(value, key).Trim();
                    if (v.Length > 0) profile = profile with { Gender = v };
                    break;
                }
                case "personality":
                {
                    var v = Text(value, key).Trim();
                    if (v.Length > 0) profile = profile with { Personality = v };
                    break;
                }
                case "description": profile = profile with { Description = Text(value, key).Trim() }; break;
                case "greeting": profile = profile with { Greeting = Text(value, key).Trim() }; break;
                case "moral": profile = profile with { MoralOutlook = Text(value, key).Trim() }; break;
                case "life": profile = profile with { LifeOutlook = Text(value, key).Trim() }; break;
                case "biography": profile = profile with { Biography = Text(value, key).Trim() }; break;
                case "political": profile = profile with { PoliticalOutlook = Text(value, key).Trim() }; break;
                case "ideology": profile = profile with { Ideology = Text(value, key).Trim() }; break;
                case "deepMemories": profile = profile with { DeepMemories = Text(value, key).Trim() }; break;
                case "trauma": profile = profile with { TraumaBackground = Text(value, key).Trim() }; break;
                case "age":
                    profile = profile with { Age = NullableInt(value, "年龄") };
                    ageTouched = true;
                    break;
                case "birthday":
                    profile = profile with { Birthday = CharacterAgeService.NormalizeBirthday(Text(value, key)) };
                    break;
                case "naturalAging": profile = profile with { NaturalAging = Boolean(value, key) }; break;
                case "romance": profile = profile with { IsRomanceTarget = Boolean(value, key) }; break;

                // ── 状态 ──────────────────────────────────────────────
                case "affection":
                    state = state with { Affection = Helpers.AffectionScale.Clamp(Percent(value, key)) };
                    break;
                case "trust": state = state with { Trust = Percent(value, key) }; break;
                case "energy": state = state with { Energy = Percent(value, key) }; break;
                case "libido": state = state with { Libido = Percent(value, key) }; break;
                case "libidoLocked":
                    state = state with
                    {
                        LibidoLock = Boolean(value, key) ? Math.Clamp(state.LibidoLock ?? state.Libido, 0, 100) : null,
                    };
                    break;
                case "libidoLockValue": state = state with { LibidoLock = Percent(value, key) }; break;
                case "mood":
                {
                    var v = Text(value, key).Trim().ToLowerInvariant();
                    state = state with { Mood = v.Length == 0 ? "normal" : v };
                    break;
                }
                case "location":
                {
                    var v = Text(value, key).Trim();
                    if (v.Length > 0) state = state with { Location = v };
                    break;
                }
                case "cycleTracked":
                    state = state with { Cycle = state.Cycle with { Tracked = Boolean(value, key) } };
                    break;
                case "cycleDay":
                {
                    var day = NullableInt(value, "周期第几天");
                    if (day is not null) state = state with { Cycle = state.Cycle with { CycleDay = Math.Max(0, day.Value) } };
                    break;
                }
                case "cyclePhase":
                {
                    var v = Text(value, key).Trim();
                    if (v.Length > 0) state = state with { Cycle = state.Cycle with { Phase = v } };
                    break;
                }

                // ── 这一个角色的 AI 参数（空 = 跟随全局设置）───────────
                case "ovMemoryTurns": overrides = overrides with { MemoryTurns = NullableInt(value, "记忆条数") }; break;
                case "ovContextLimit": overrides = overrides with { ContextTokenLimit = NullableInt(value, "上下文上限") }; break;
                case "ovTemperature": overrides = overrides with { AiTemperature = NullableDouble(value, "温度") }; break;
                case "ovWindowDays": overrides = overrides with { MemoryWindowDays = NullableDouble(value, "遗忘指数") }; break;
                case "ovRecall": overrides = overrides with { MemoryRecallRandomness = NullableDouble(value, "回忆随机度") }; break;

                // ── 这一个角色的声音 ──────────────────────────────────
                case "voiceEnabled": voice = voice with { Enabled = Boolean(value, key) }; break;
                case "voiceEngine": voice = voice with { Engine = Text(value, key).Trim() }; break;
                case "voiceName": voice = voice with { VoiceName = Text(value, key).Trim() }; break;
                case "voiceExtra": voice = voice with { Extra = Text(value, key).Trim() }; break;
                case "voiceApiUrl": voice = voice with { ApiUrl = Text(value, key).Trim() }; break;
                case "voiceApiKey": voice = voice with { ApiKey = Text(value, key).Trim() }; break;
                case "voiceApiMode": voice = voice with { ApiMode = Text(value, key).Trim() }; break;
                case "voiceTtsModel": voice = voice with { TtsModel = Text(value, key).Trim() }; break;

                default:
                    throw new WebBridgeException("E_BAD_PARAMS", "character.save 没有 " + key + " 这个字段，不敢猜着写。");
            }
            written.Add(key);
        }

        // 只有年龄真的变了（或第一次填年龄）才刷新起算日：只改生日/开关不该重置自然增长。
        if (ageTouched)
        {
            profile = profile with
            {
                AgeAsOf = profile.Age != ch.Profile.Age || (ch.Profile.AgeAsOf is null && profile.Age is not null)
                    ? DateTime.Today
                    : ch.Profile.AgeAsOf,
            };
        }

        var updated = ch with { Profile = profile, State = state, Overrides = overrides, Voice = voice };
        if (!await _characters.UpdateAsync(updated))
            throw new WebBridgeException("E_BACKEND", "保存没有落盘：角色表这次没能写进去。");

        Emit("data.changed", new { what = "characters" });
        return new { id, name = updated.Profile.Name, written };
    }

    /// <summary>
    /// <c>character.delete</c>：从名册移除、删掉立绘目录，立即落盘（<see cref="CharacterLibrary.DeleteAsync"/>）。
    /// 存档里引用过它的人不会一起删 —— 那件事要先由前端在确认框里说清楚。
    /// </summary>
    private async Task<object?> CharacterDeleteAsync(JsonElement p)
    {
        var id = ReadId(p, "character.delete");
        var (ok, message) = await _characters.DeleteAsync(id);
        if (!ok) throw new WebBridgeException("E_BACKEND", message);
        Emit("data.changed", new { what = "characters" });
        return new { id, message };
    }

    /// <summary>
    /// <c>character.export</c>：把一个人打成单角色包（<see cref="CharacterPackService"/>，与角色库那颗「导出」
    /// 同一条路），再交给系统的分享面板。包打好了但分享面板没弹出来时如实说包在哪，不谎报「已分享」。
    /// </summary>
    private async Task<object?> CharacterExportAsync(JsonElement p)
    {
        var id = ReadId(p, "character.export");

        var services = Application.Current?.Handler?.MauiContext?.Services;
        if (services?.GetService(typeof(CharacterPackService)) is not CharacterPackService packs)
            throw new WebBridgeException("E_BACKEND", "角色包服务没有注册到 DI，导出不了。");

        var all = await _characters.ListAsync();
        var ch = all.FirstOrDefault(x => x.Profile.Id == id);
        if (ch is null) throw new WebBridgeException("E_REJECTED", "角色库里没有这个人，无法导出。");

        var result = await packs.ExportAsync(ch);
        if (!result.Ok) throw new WebBridgeException("E_BACKEND", result.Message);

        var fileName = Path.GetFileName(result.ZipPath);
        var size = DataPackageService.FormatSize(result.Size);
        var shared = false;
        try
        {
            await Share.Default.RequestAsync(new ShareFileRequest
            {
                Title = $"分享「{ch.Profile.Name}」的角色包",
                File = new ShareFile(result.ZipPath),
            });
            shared = true;
        }
        catch (Exception ex)
        {
            // 包已经打好了，分享面板没打开：把位置说清楚，至少能自己去取。
            App.WriteLog("WebBridge.CharacterExport share -> " + ex);
        }

        return new
        {
            fileName,
            path = result.ZipPath,
            sizeLabel = size,
            shared,
            message = shared
                ? $"角色包已生成并分享：{fileName}（{size}）"
                : $"角色包已生成，但分享面板没打开：{result.ZipPath}",
        };
    }

    /// <summary><c>ui.ready</c>：前端事件通道已挂好，把启动期攒下的提示补发出去。</summary>
    private object WebReady()
    {
        FlushPending();
        return new { ok = true };
    }

    /// <summary><c>ai.providers</c>：设置里的厂商与模型（不含任何密钥）。</summary>
    private object AiProviders()
    {
        var s = _settings.Current;
        return new
        {
            providers = s.AiProviders.Select(p => new
            {
                id = p.Id,
                name = p.Name,
                endpoint = p.Url,
                enabled = p.Enabled,
                timeoutSeconds = p.TimeoutSeconds ?? s.AiTimeoutSeconds,
                keyCount = p.Keys?.Count ?? 0,
                models = p.Models.Select(m => new
                {
                    model = m.Model,
                    label = string.IsNullOrWhiteSpace(m.Label) ? m.Model : m.Label,
                    enabled = m.Enabled,
                    vision = m.SupportsVision,
                    tools = m.SupportsTools,
                    json = m.SupportsJson,
                    contextWindow = m.ContextWindow,
                }).ToList(),
            }).ToList(),
        };
    }

    /// <summary><c>plugins.list</c>：已装插件（清单 + 启停 + 缺依赖）。</summary>
    private async Task<object?> PluginsListAsync()
    {
        try
        {
            var all = await _plugins.AllAsync();
            return new
            {
                plugins = all.Select(e => new
                {
                    id = e.Manifest.Id,
                    name = e.Manifest.Name,
                    version = e.Manifest.Version,
                    description = e.Manifest.Description,
                    author = e.Manifest.Author,
                    enabled = e.Enabled,
                    permissions = e.Manifest.Permissions,
                    settingsIssue = e.SettingsIssue,
                    missing = e.MissingDependencies.Select(d => d.Id).ToList(),
                }).ToList(),
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.PluginsList -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "插件列表读不出来：" + ex.Message);
        }
    }

    /// <summary><c>worldbook.list</c>：世界书（世界树）列表。</summary>
    private async Task<object?> WorldbookListAsync()
    {
        try
        {
            var worlds = await _worlds.ListAsync();
            return new
            {
                worlds = worlds.Select(w => new
                {
                    id = w.Id,
                    title = w.Title,
                    description = w.Description,
                    mode = w.Mode.ToString(),
                    characters = w.Characters.Count,
                    createdAt = w.CreatedAt.ToUniversalTime().ToString("o"),
                }).ToList(),
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.WorldbookList -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "世界书列表读不出来：" + ex.Message);
        }
    }

    /// <summary><c>memory.tags?charId</c>：某个角色身上的记忆标签（人/话题/事/地点/物）。</summary>
    private async Task<object?> MemoryTagsAsync(JsonElement p)
    {
        var charId = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("charId", out var el) ? el.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(charId)) return new { tags = Array.Empty<object>() };
        try
        {
            var tags = await _tags.ListAsync(charId!);
            return new
            {
                tags = tags.Select(t => new { name = t.Name, subject = t.Subject, count = t.Count }).ToList(),
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.MemoryTags -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "标签表读不出来：" + ex.Message);
        }
    }

    /// <summary><c>showcases.list</c>：开发者展示案。</summary>
    private async Task<object?> ShowcasesListAsync()
    {
        try
        {
            var all = await _showcases.LoadAsync();
            return new
            {
                showcases = all
                    .OrderByDescending(s => s.UpdatedAt)
                    .Select(s => new
                    {
                        id = s.Id,
                        name = s.Name,
                        description = s.Description,
                        characterName = s.CharacterName,
                        steps = s.Steps.Count,
                        backgroundUrl = AssetUrl(s.BackgroundPath),
                        updatedAt = s.UpdatedAt.ToUniversalTime().ToString("o"),
                    })
                    .ToList(),
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.ShowcasesList -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "展示案列表读不出来：" + ex.Message);
        }
    }

    /// <summary>
    /// <c>novels.import</c>：选一个文本文件，让模型逐段摘出人物、事件与分支，落成一份「平行宇宙」。
    /// 这一步会真的花钱、也真的慢（几十秒），所以前端要按长超时发；模型没配或没摘出东西就如实抛。
    /// </summary>
    private async Task<object?> NovelsImportAsync()
    {
        var analyzer = Application.Current?.Handler?.MauiContext?.Services?
            .GetService(typeof(Modules.NovelImport.NovelAnalyzer)) as Modules.NovelImport.NovelAnalyzer
            ?? throw new WebBridgeException("E_BACKEND", "小说导入服务没有注册到 DI，导不进。");

        var pick = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickAsync(
            new PickOptions
            {
                PickerTitle = "选一个小说文本（.txt / .md）",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    [DevicePlatform.WinUI] = new[] { ".txt", ".md" },
                    [DevicePlatform.Android] = new[] { "text/*" },
                }),
            }));
        if (pick is null) return new { canceled = true, id = "", title = "", message = "" };

        ScenarioResult? result;
        try
        {
            result = await analyzer.Analyze(pick.FullPath);
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.NovelsImport -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "读这本书的时候断了：" + ex.Message);
        }
        if (result is null || (string.IsNullOrWhiteSpace(result.Title) && string.IsNullOrWhiteSpace(result.Summary)))
            throw new WebBridgeException("E_REJECTED",
                "这本书没能读成世界：文本是空的，或者模型没有应答（先在设置里填好 API Key 再试）。");

        var entry = await _novels.AddAsync(result, pick.FullPath);
        Emit("data.changed", new { what = "novels" });
        return new
        {
            canceled = false,
            id = entry.Id,
            title = entry.Title,
            characters = entry.Characters.Count,
            events = entry.KeyEvents.Count,
            message = $"导入了「{entry.Title}」：{entry.Characters.Count} 个人物、{entry.KeyEvents.Count} 件关键事件。",
        };
    }

    /// <summary><c>novels.delete</c>：删掉一份平行宇宙（书本身没动，删的是这个世界）。</summary>
    private async Task<object?> NovelsDeleteAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "novels.delete 需要 {id}。");
        if (!await _novels.DeleteAsync(id)) throw new WebBridgeException("E_REJECTED", "这一份平行宇宙已经不在了。");
        Emit("data.changed", new { what = "novels" });
        return new { ok = true, id };
    }

    /// <summary><c>novels.list</c>：平行宇宙（导入的小说世界）。</summary>
    private async Task<object?> NovelsListAsync()
    {
        try
        {
            var all = await _novels.ListAsync();
            return new
            {
                novels = all.Select(n => new
                {
                    id = n.Id,
                    title = n.Title,
                    summary = n.Summary,
                    characters = n.Characters,
                    branches = n.Branches.Count,
                    importedAt = n.ImportedAt.ToUniversalTime().ToString("o"),
                }).ToList(),
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.NovelsList -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "平行宇宙列表读不出来：" + ex.Message);
        }
    }

    /// <summary>把宿主的小说条目摊成剧本原料：演出逻辑只认 PlayScript，不认存储模型。</summary>
    private static Modules.NovelImport.PlayScript ScriptOf(NovelEntry entry) => new(
        entry.Title,
        entry.Summary,
        entry.Characters,
        entry.Branches
            .Select(b => new Modules.NovelImport.PlayBranch(b.Description ?? "", b.Options ?? Array.Empty<string>()))
            .ToList(),
        entry.KeyEvents);

    /// <summary>
    /// <c>novels.play</c>：取一节剧本（第 node 节，缺省从第一节开始）。
    /// 叙述来自导入时摘出的分支描述/关键事件，选项来自 PlotBranch.Options —— 全是盘上的数据，不问模型。
    /// </summary>
    private async Task<object?> NovelsPlayAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "novels.play 需要 {id}。");
        var entry = await _novels.GetAsync(id)
            ?? throw new WebBridgeException("E_REJECTED", "这一份平行宇宙已经不在了。");
        var at = p.TryGetProperty("node", out var nodeEl) && nodeEl.ValueKind == JsonValueKind.Number
            ? nodeEl.GetInt32()
            : 0;
        var node = Modules.NovelImport.NovelPlaybook.Node(ScriptOf(entry), at);
        return new
        {
            id,
            title = entry.Title,
            titleCharacters = entry.Characters,
            index = node.Index,
            total = node.Total,
            narration = node.Narration,
            options = node.Options,
            ended = node.Ended,
            anchor = node.Anchor,
        };
    }

    /// <summary>
    /// <c>novels.answer</c>：回答这一节 —— 要么给 option（点选），要么给 text（自己打字）。
    /// 打字走本地二元组匹配；匹配不上就回 matched=false 并在 note 里说清这一节只有哪几条路，不编剧情。
    /// </summary>
    private async Task<object?> NovelsAnswerAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "novels.answer 需要 {id}。");
        var entry = await _novels.GetAsync(id)
            ?? throw new WebBridgeException("E_REJECTED", "这一份平行宇宙已经不在了。");
        var at = p.TryGetProperty("node", out var nodeEl) && nodeEl.ValueKind == JsonValueKind.Number
            ? nodeEl.GetInt32()
            : 0;
        int? option = p.TryGetProperty("option", out var optEl) && optEl.ValueKind == JsonValueKind.Number
            ? optEl.GetInt32()
            : null;
        var text = OptionalText(p, "text");

        var answer = Modules.NovelImport.NovelPlaybook.Answer(ScriptOf(entry), at, text, option);
        return new
        {
            matched = answer.Matched,
            matchedOption = answer.MatchedOption,
            how = answer.How,
            reply = answer.Reply,
            note = answer.Note,
            next = new
            {
                index = answer.Next.Index,
                total = answer.Next.Total,
                narration = answer.Next.Narration,
                options = answer.Next.Options,
                ended = answer.Next.Ended,
                anchor = answer.Next.Anchor,
            },
        };
    }

    /// <summary>
    /// <c>novels.character</c>：从这本书里抽某个人的设定（本地扫原文，不经模型）。
    /// 旧版本导入的世界没有存原文，这时只回索引能给的（分支/事件里提到他的句子）并把 sourceMissing 置真，
    /// 让界面说清「只有索引」。名字不在角色表里也不拦，原文里出现就算。
    /// </summary>
    private async Task<object?> NovelsCharacterAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        var name = OptionalText(p, "name").Trim();
        if (id.Length == 0 || name.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "novels.character 需要 {id, name}。");
        var entry = await _novels.GetAsync(id)
            ?? throw new WebBridgeException("E_REJECTED", "这一份平行宇宙已经不在了。");

        var source = await _novels.ReadSourceAsync(id);
        Modules.NovelImport.CharacterSetting card;
        try
        {
            card = Modules.NovelImport.NovelPlaybook.Extract(ScriptOf(entry), name, source);
        }
        catch (ArgumentException ex)
        {
            throw new WebBridgeException("E_BAD_PARAMS", ex.Message);
        }

        return new
        {
            name = card.Name,
            title = entry.Title,
            fromSource = card.FromSource,
            sourceMissing = source is null,
            sourceLength = card.SourceLength,
            mentions = card.Mentions,
            quotes = card.Quotes,
            relations = card.Relations.Select(r => new { name = r.Name, count = r.Count }).ToList(),
            events = card.Events,
            branches = card.Branches,
        };
    }

    /// <summary>素材 URL：存储根挂在 wab.assets 上，相对路径直接拼过来。空路径 = 没有素材。</summary>
    private static string AssetUrl(string? rel)
    {
        if (string.IsNullOrWhiteSpace(rel)) return "";
        var clean = rel.Replace('\\', '/').TrimStart('/');
        return $"https://{Views.Web.WebShellPage.AssetHostName}/{clean}";
    }

    /// <summary>
    /// 这台角色真正该用的服装/表情。存档里的 CurrentOutfit 可能是 default，
    /// 而形象包里只有「女仆装/偶像/校园」这类真名 —— 认不出就取第一套当默认装扮。
    /// 这就是「有的角色看着没立绘」的真因：状态里的名字对不上图，前端按状态去挑就挑空了。
    /// </summary>
    private static (string outfit, string emotion) ResolveLook(CharacterData c)
    {
        if (c.SpriteMap.Count == 0) return ("", "");
        var keys = c.SpriteMap.Keys.Select(k => k.Split('/')).Where(parts => parts.Length > 1).ToList();
        if (keys.Count == 0) return ("", "");
        var outfit = keys.Any(parts => parts[0] == c.State.CurrentOutfit)
            ? c.State.CurrentOutfit
            : keys.Select(parts => parts[0]).FirstOrDefault() ?? "";
        var emotion = keys.Any(parts => parts[0] == outfit && parts[1] == c.State.CurrentEmotion)
            ? c.State.CurrentEmotion
            : keys.Where(parts => parts[0] == outfit).Select(parts => parts[1]).FirstOrDefault() ?? "";
        return (outfit, emotion);
    }

    /// <summary>
    /// 安全感读数（0–1000，与好感同刻度）。旧档这一格是 -1（没写过）——
    /// 读档时补 600 是读档逻辑的事，这里只按同一个口径对外，别让前端拿 -1 去画。
    /// </summary>
    private static int SecurityOf(CharacterData c)
        => c.State.Security < 0 ? 600 : c.State.Security;

    /// <summary>当前该显示哪张立绘：先按「服装 + 情绪」，退到同服装任一张，再退到任意一张。</summary>
    private static string CurrentSprite(CharacterData c)
    {
        if (c.SpriteMap.Count == 0) return "";
        var (outfit, emotion) = ResolveLook(c);
        // 形象包里只有一层（键里没有「服装/表情」那种分段）时，ResolveLook 给的是空串：
        // 那不是「没有立绘」，是这张图没有服装概念 —— 直接用它。
        if (string.IsNullOrEmpty(outfit))
            return c.SpriteMap.Values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v)) ?? "";
        if (c.SpriteMap.TryGetValue($"{outfit}/{emotion}", out var exact) && !string.IsNullOrWhiteSpace(exact)) return exact;
        var sameOutfit = c.SpriteMap.FirstOrDefault(kv => kv.Key.StartsWith(outfit + "/", StringComparison.Ordinal));
        if (!string.IsNullOrWhiteSpace(sameOutfit.Value)) return sameOutfit.Value;
        return c.SpriteMap.Values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v)) ?? "";
    }

    // ==================== 独立窗口 ====================

    /// <summary>
    /// <c>window.open</c>：把某个路由搬进自己的窗口（手机、关系网这类「旁边摊一扇」的页）。
    /// 默认是**独立进程**（<see cref="PageWindowService.OpenStandalone"/>）：那扇窗有自己的 UI 线程与生命周期，
    /// 主窗卡死或崩掉都不牵连它；<c>--wab-window-mode=window</c> 才退回同进程的第二扇窗（共用单例桥，事件广播）。
    /// 手机上开不了窗时回 <c>opened=false</c>，前端自己退回页内导航，不会点了没反应。
    /// </summary>
    private object WindowOpen(JsonElement p)
    {
        var route = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("route", out var r) && r.ValueKind == JsonValueKind.String
            ? r.GetString() ?? ""
            : "";
        if (string.IsNullOrWhiteSpace(route))
            throw new WebBridgeException("E_BAD_PARAMS", "window.open 需要 {route}。");

        var title = p.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String
            ? t.GetString() ?? "温暖如初"
            : "温暖如初";
        var width = p.TryGetProperty("width", out var w) ? Number(w, "width") : 420;
        var height = p.TryGetProperty("height", out var h) ? Number(h, "height") : 820;

        if (!PageWindowService.Supported) return new { opened = false, reason = "这台设备不支持多窗口" };

        try
        {
            // 默认走独立进程：那扇窗有自己的消息循环与生命周期，主窗卡死/崩了它照样活着。
            if (PageWindowService.ProcessMode)
            {
                if (_windows.OpenStandalone("web:" + route, title!, route!, width, height))
                    return new { opened = true, route, mode = "process" };
                App.WriteLog("WebBridge.window.open -> 独立进程没起来，退回同进程窗口");
            }

            var services = Application.Current?.Handler?.MauiContext?.Services;
            if (services?.GetService(typeof(Views.Web.WebShellPage)) is not Views.Web.WebShellPage page)
                return new { opened = false, reason = "WebShellPage 没有注册到 DI" };
            page.StartAt(route!);
            var opened = _windows.OpenPage("web:" + route, title!, page, width, height);
            return new { opened, route, mode = "window" };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.WindowOpen -> " + ex.Message);
            return new { opened = false, reason = ex.Message };
        }
    }

    /// <summary><c>window.close</c>：窗里的页面自己要收起时用（手机页的「返回」）。主窗不关。</summary>
    /// <summary>
    /// 退出整个应用（标题页那颗「退出游戏」）。
    /// 只在真的能退时回 quitting=true；退不掉时前端把那句话留在页面上，不假装退过。
    /// </summary>
    private object AppQuit()
    {
        try
        {
            var app = Application.Current;
            if (app is null) return new { quitting = false };
            MainThread.BeginInvokeOnMainThread(() => app.Quit());
            return new { quitting = true };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.AppQuit -> " + ex.Message);
            return new { quitting = false };
        }
    }

    private object WindowClose()
    {
        try
        {
            var window = Application.Current?.Windows.FirstOrDefault(x => x.Page is Views.Web.WebShellPage p && p.IsDetachedWindow);
            if (window is not null) Application.Current!.CloseWindow(window);
        }
        catch (Exception ex) { App.WriteLog("WebBridge.WindowClose -> " + ex.Message); }
        return new { closed = true };
    }

    /// <summary>
    /// <c>pet.sfx</c>：试听桌宠音效（设置 → 桌宠 → 声音里的三颗「试听」）。
    /// 走的是桌宠自己那条播放通道（PetService.PlayPetSfx），音量与素材解析与真机一致。
    /// </summary>
    private object PetSfx(JsonElement p)
    {
        var category = OptionalText(p, "category").Trim();
        if (category.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "pet.sfx 需要 {category}：tap / typing / purr。");
        Services.PetService.PlayPetSfx(category);
        return new { played = true, category };
    }

    // ==================== 记忆（看得见、改得动） ====================

    /// <summary>
    /// <c>memory.list</c>：某个角色全部记得的事（核心记忆、创伤、普通条目一起给）。
    /// 「记忆是能打开看的对象」是这款产品的承诺，这里就是把那一份原样交出去。
    /// </summary>
    private async Task<object?> MemoryListAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "memory.list 需要 {charId}。");
        var rows = await _human.AllAsync(charId);
        return new
        {
            charId,
            entries = rows
                .OrderByDescending(m => m.IsCore)
                .ThenByDescending(m => m.CreatedAt)
                .Select(m => new
                {
                    id = m.Id,
                    text = m.Text,
                    kind = m.Kind.ToString(),
                    core = m.IsCore,
                    trauma = m.IsTrauma,
                    importance = m.Importance,
                    recallCount = m.RecallCount,
                    tags = m.Tags,
                    createdAt = m.CreatedAt.ToString("o"),
                })
                .ToList(),
        };
    }

    /// <summary>
    /// <c>memory.tag.add</c>：登记一个标签（只记「这个名字属于哪一类」，不凭空造一条记忆）。
    /// 名字超过 12 个字就退回给用户：标签是给检索用的短扣子，太长反而谁也想不起来。
    /// </summary>
    private async Task<object?> MemoryTagAddAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var tag = OptionalText(p, "tag").Trim();
        var subject = OptionalText(p, "subject").Trim();
        if (charId.Length == 0 || tag.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.tag.add 需要 {charId, tag}。");
        if (tag.Length > 12)
            throw new WebBridgeException("E_REJECTED", "标签最多 12 个字：短一点才记得住、也才搜得到。");
        var kind = subject.Length == 0 ? "event" : subject;
        await _tags.RegisterAsync(charId, tag, kind);
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, tag, subject = kind };
    }

    /// <summary><c>memory.tag.remove</c>：从标签表里删掉这个名字；本来就没有时如实说。</summary>
    private async Task<object?> MemoryTagRemoveAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var tag = OptionalText(p, "tag").Trim();
        if (charId.Length == 0 || tag.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.tag.remove 需要 {charId, tag}。");
        var removed = await _tags.RemoveAsync(charId, tag);
        if (removed == 0) throw new WebBridgeException("E_REJECTED", "标签表里没有这个标签。");
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, tag };
    }

    /// <summary><c>memory.add</c>：手动记一条（角色工作室的「追加记忆」与记忆管理都用它）。</summary>
    private async Task<object?> MemoryAddAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var text = OptionalText(p, "text").Trim();
        if (charId.Length == 0 || text.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.add 需要 {charId, text}。");

        var before = await _human.AllAsync(charId);
        await _human.StoreAsync(charId, text);
        var after = await _human.AllAsync(charId);
        var added = after.FirstOrDefault(row => before.All(old => old.Id != row.Id));

        Emit("data.changed", new { what = "characters" });
        return new { ok = true, id = added?.Id ?? "", text = added?.Text ?? text };
    }

    /// <summary><c>memory.core</c>：把某一条钉成核心记忆 / 取消。</summary>
    private async Task<object?> MemoryCoreAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var memoryId = OptionalText(p, "id");
        var core = p.TryGetProperty("core", out var c) && c.ValueKind is JsonValueKind.True or JsonValueKind.False
            && c.GetBoolean();
        if (charId.Length == 0 || memoryId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.core 需要 {charId, id, core}。");
        if (!await _human.SetCoreAsync(charId, memoryId, core))
            throw new WebBridgeException("E_REJECTED", "没有这一条记忆了：先刷新再看。");
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, id = memoryId, core };
    }

    /// <summary><c>memory.chain</c>：按一条线索链式回忆（关联词搭桥），返回命中的条目与理由。</summary>
    private async Task<object?> MemoryChainAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var clue = OptionalText(p, "clue").Trim();
        if (charId.Length == 0 || clue.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.chain 需要 {charId, clue}。");
        var result = await _human.ChainSearchAsync(charId, clue);
        return new
        {
            ok = true,
            hits = result.Hits.Select(hit => new
            {
                id = hit.Entry.Id,
                text = hit.Entry.Text,
                score = hit.Score,
                why = string.IsNullOrWhiteSpace(hit.Why) ? hit.Bridge : hit.Why,
                depth = hit.Depth,
            }).ToList(),
            summary = result.Summary,
        };
    }

    /// <summary>
    /// <c>memory.search</c>：搜事件。走宿主自己的检索（话里、标签、联想词、情绪配比、还有日期），
    /// 每条带回「凭什么命中」—— 用户看得见是文字、标签还是那天对上的，才知道该不该信这条。
    /// </summary>
    private async Task<object?> MemorySearchAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "memory.search 需要 {charId}。");
        var query = OptionalText(p, "query");
        var hits = await _human.SearchAsync(charId, query);
        return new
        {
            charId,
            query,
            hits = hits.Select(hit => new
            {
                id = hit.Entry.Id,
                text = hit.Entry.Text,
                kind = hit.Entry.Kind.ToString(),
                core = hit.Entry.IsCore,
                trauma = hit.Entry.IsTrauma,
                score = Math.Round(hit.Score, 2),
                why = hit.Why,
                tags = hit.Entry.Tags,
                createdAt = hit.Entry.CreatedAt.ToString("o"),
            }).ToList(),
        };
    }

    /// <summary><c>memory.forget</c>：真的忘掉一条（<see cref="HumanMemoryService.ForgetAsync"/>）。不可恢复。</summary>
    private async Task<object?> MemoryForgetAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var memoryId = OptionalText(p, "id");
        if (charId.Length == 0 || memoryId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.forget 需要 {charId, id}。");
        if (!await _human.ForgetAsync(charId, memoryId))
            throw new WebBridgeException("E_REJECTED", "没有这一条记忆了：先刷新再看。");
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, id = memoryId };
    }

    /// <summary>
    /// <c>memory.heal</c>：给一段创伤降温（记忆内容保留，只把情绪强度往下压一档）。
    /// 设置里关了创伤疗愈时，宿主自己会拒绝并说明原因 —— 那句话原样上屏。
    /// </summary>
    private async Task<object?> MemoryHealAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var memoryId = OptionalText(p, "id");
        if (charId.Length == 0 || memoryId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.heal 需要 {charId, id}。");
        var eventKind = OptionalText(p, "eventKind");
        var (ok, message, stage, intensity) = await _human.HealTraumaAsync(
            charId, memoryId, eventKind.Length > 0 ? eventKind : "陪伴");
        if (!ok) throw new WebBridgeException("E_REJECTED", message);
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, id = memoryId, message, stage, intensity = Math.Round(intensity, 2) };
    }

    // ==================== 关系网 ====================

    /// <summary>画布尺寸：关系网的坐标按这一块算好后交给前端，前端只负责平移缩放。</summary>
    private const double GraphCanvasW = 900;
    private const double GraphCanvasH = 600;

    /// <summary>
    /// <c>memory.graph</c>：取整张网（节点、边、分片、参数、底账计数），并把坐标摊到画布上。
    /// 位置由 <see cref="RelationLayout.BuildMesh"/> 算（纯函数、无随机数），所以同一张网每次摆得一样。
    /// </summary>
    private async Task<object?> MemoryGraphAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "memory.graph 需要 {charId}。");

        var graph = await _net.SnapshotAsync(charId);
        var nets = await _net.NetsAsync(charId);
        var stats = await _net.StatsAsync(charId);
        var mesh = RelationLayout.BuildMesh(graph.Edges, nets, graph.Nodes.Count);

        // 世界坐标 → 画布坐标：等比缩到画布里并居中，边距 60，给标签留位置。
        var places = mesh.Places.Values.ToList();
        var minX = places.Count == 0 ? 0 : places.Min(place => place.X);
        var maxX = places.Count == 0 ? 0 : places.Max(place => place.X);
        var minY = places.Count == 0 ? 0 : places.Min(place => place.Y);
        var maxY = places.Count == 0 ? 0 : places.Max(place => place.Y);
        var spanX = Math.Max(1, maxX - minX);
        var spanY = Math.Max(1, maxY - minY);
        var scale = Math.Min((GraphCanvasW - 120) / spanX, (GraphCanvasH - 120) / spanY);
        if (double.IsInfinity(scale) || scale <= 0) scale = 1;
        var offX = (GraphCanvasW - spanX * scale) / 2 - minX * scale;
        var offY = (GraphCanvasH - spanY * scale) / 2 - minY * scale;
        double FitX(double x) => Math.Round(x * scale + offX, 1);
        double FitY(double y) => Math.Round(y * scale + offY, 1);

        var netOf = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var net in nets)
            foreach (var nodeId in net.NodeIds)
                netOf[nodeId] = net.Name;

        return new
        {
            charId,
            canvas = new { width = GraphCanvasW, height = GraphCanvasH },
            nodes = graph.Nodes
                .Select(node => new
                {
                    id = node.Id,
                    label = node.Label,
                    kind = node.Kind.ToString(),
                    kindText = Relations.NodeText(node.Kind),
                    net = netOf.TryGetValue(node.Id, out var netName) ? netName : "",
                    x = mesh.Places.TryGetValue(node.Id, out var place) ? FitX(place.X) : 0,
                    y = mesh.Places.TryGetValue(node.Id, out var placed) ? FitY(placed.Y) : 0,
                    depth = mesh.Places.TryGetValue(node.Id, out var deep) ? deep.Depth : 0,
                    salience = Math.Round(node.Salience, 2),
                    source = node.Source,
                })
                .ToList(),
            edges = graph.Edges
                .Select(edge => new
                {
                    from = edge.From,
                    to = edge.To,
                    kind = edge.Kind.ToString(),
                    kindText = Relations.KindText(edge.Kind),
                    weight = Math.Round(edge.Weight, 2),
                    source = edge.Source,
                })
                .ToList(),
            nets = mesh.Nets
                .Select(net => new
                {
                    id = net.Id,
                    name = net.Name,
                    x = FitX(net.X),
                    y = FitY(net.Y),
                    radius = Math.Round(net.Radius * scale, 1),
                    count = net.Count,
                    dominant = Relations.NodeText(net.Dominant),
                    isLoose = net.IsLoose,
                })
                .ToList(),
            hidden = mesh.Hidden,
            @params = DescribeRelationParams(await _net.ParamsAsync(charId)),
            stats = new
            {
                turns = stats.Turns,
                terms = stats.DocFreq.Count,
                pairs = stats.Cooc.Count,
                backend = _net.QuantBackendText,
                links = await _net.LinkCountAsync(charId),
            },
        };
    }

    private static object DescribeRelationParams(RelationParams r) => new
    {
        k = r.SaturationK,
        fan = r.FanExponent,
        hop = r.HopDamping,
        halfLife = r.ForgetHalfLifeDays,
        permanent = r.PermanentFraction,
        floor = r.ActivationFloor,
    };

    /// <summary><c>memory.graph.json</c>：磁盘上那一份网的原样 JSON（改它等于改 TA 的脑子，所以给全文）。</summary>
    private async Task<object?> MemoryGraphJsonAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.json 需要 {charId}。");
        return new { charId, json = await _net.ToJsonAsync(charId) };
    }

    /// <summary><c>memory.graph.weave</c>：按底账把该有的线补一遍（人工定过的边不覆盖）。</summary>
    private async Task<object?> MemoryGraphWeaveAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.weave 需要 {charId}。");
        var written = await _net.WeaveAsync(charId);
        return new { charId, written };
    }

    /// <summary><c>memory.graph.link</c>：在两个点之间建一条联系（人工定下的，统计不再覆盖）。</summary>
    private async Task<object?> MemoryGraphLinkAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var fromId = OptionalText(p, "fromId");
        var toId = OptionalText(p, "toId");
        if (charId.Length == 0 || fromId.Length == 0 || toId.Length == 0 || fromId == toId)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.link 需要 {charId, fromId, toId}（两个点不能是同一个）。");
        var kindText = OptionalText(p, "kind");
        var kind = Enum.TryParse<RelationKind>(kindText, ignoreCase: true, out var parsed) ? parsed : RelationKind.Associated;
        await _net.LinkNodesAsync(charId, fromId, toId, kind);
        return new { ok = true, fromId, toId, kind = kind.ToString(), kindText = Relations.KindText(kind) };
    }

    /// <summary><c>memory.graph.unlink</c>：断开两个点之间的全部联系；本来就没有时如实说。</summary>
    private async Task<object?> MemoryGraphUnlinkAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var fromId = OptionalText(p, "fromId");
        var toId = OptionalText(p, "toId");
        if (charId.Length == 0 || fromId.Length == 0 || toId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.unlink 需要 {charId, fromId, toId}。");
        var removed = await _net.RemoveBetweenAsync(charId, fromId, toId);
        return new { ok = removed, fromId, toId, message = removed ? "断开了。" : "这条已经不在了。" };
    }

    /// <summary><c>memory.graph.weight</c>：把一条联系直接调到给定权重（人工纠错「哪有这么强」）。</summary>
    private async Task<object?> MemoryGraphWeightAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var fromId = OptionalText(p, "fromId");
        var toId = OptionalText(p, "toId");
        var weight = p.TryGetProperty("weight", out var w) && w.ValueKind == JsonValueKind.Number ? w.GetDouble() : 1.0;
        if (charId.Length == 0 || fromId.Length == 0 || toId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.weight 需要 {charId, fromId, toId, weight}。");
        var ok = await _net.SetEdgeWeightAsync(charId, fromId, toId, weight);
        if (!ok) throw new WebBridgeException("E_REJECTED", "这条联系已经不在网里了。");
        return new { ok = true, fromId, toId, weight = Math.Round(Math.Clamp(weight, 0.1, 500), 2) };
    }

    /// <summary><c>memory.graph.forget</c>：忘掉一个点（连带它的所有枝）。</summary>
    private async Task<object?> MemoryGraphForgetAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var nodeId = OptionalText(p, "nodeId");
        if (charId.Length == 0 || nodeId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.forget 需要 {charId, nodeId}。");
        await _net.RemoveNodeAsync(charId, nodeId);
        return new { ok = true, nodeId };
    }

    /// <summary><c>memory.graph.params</c>：存下这张网怎么算（「存成 TA 的联想方式」）；越界的值一律夹回范围。</summary>
    private async Task<object?> MemoryGraphParamsSetAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.params 需要 {charId}。");
        double Pick(string name, double fallback)
            => p.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetDouble() : fallback;

        var current = await _net.ParamsAsync(charId);
        var next = new RelationParams
        {
            SaturationK = Pick("k", current.SaturationK),
            FanExponent = Pick("fan", current.FanExponent),
            HopDamping = Pick("hop", current.HopDamping),
            ForgetHalfLifeDays = Pick("halfLife", current.ForgetHalfLifeDays),
            PermanentFraction = Pick("permanent", current.PermanentFraction),
            ActivationFloor = Pick("floor", current.ActivationFloor),
        }.Clamped();
        await _net.SaveParamsAsync(charId, next);
        return new { ok = true, @params = DescribeRelationParams(next) };
    }

    /// <summary><c>memory.graph.quant</c>：量化模型看「哪些说法在数值上挨得近」（共现统计或本地 embedding）。</summary>
    private async Task<object?> MemoryGraphQuantAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId");
        var text = OptionalText(p, "text").Trim();
        if (charId.Length == 0 || text.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "memory.graph.quant 需要 {charId, text}。");
        var matches = await _net.NearestForAsync(charId, text, 8);
        return new
        {
            charId,
            text,
            backend = _net.QuantBackendText,
            matches = matches
                .Select(match => new
                {
                    term = match.Term,
                    cosine = Math.Round(match.Cosine, 3),
                    npmi = Math.Round(match.Npmi, 3),
                    turns = match.Turns,
                    via = match.Via,
                })
                .ToList(),
        };
    }

    // ==================== 展示案（开发者展示模式） ====================

    /// <summary><c>showcase.get</c>：一案的全部内容（名称、主角、步骤）。</summary>
    private async Task<object?> ShowcaseGetAsync(JsonElement p)
    {
        var id = OptionalText(p, "id");
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "showcase.get 需要 {id}。");
        var script = await _showcases.GetAsync(id)
            ?? throw new WebBridgeException("E_REJECTED", "没有这一案了：可能已经被删掉。");
        return DescribeShowcase(script);
    }

    /// <summary>
    /// <c>showcase.save</c>：改名 / 改说明 / 整段替换步骤。
    /// 步骤是「整段替换」而不是逐条 patch：列表顺序与删改都在前端一次说清，宿主不会猜。
    /// </summary>
    private async Task<object?> ShowcaseSaveAsync(JsonElement p)
    {
        var id = OptionalText(p, "id");
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "showcase.save 需要 {id}。");
        var script = await _showcases.GetAsync(id)
            ?? throw new WebBridgeException("E_REJECTED", "没有这一案了：可能已经被删掉。");

        var name = OptionalText(p, "name");
        if (name.Length > 0) script.Name = name;
        if (p.TryGetProperty("description", out var desc) && desc.ValueKind == JsonValueKind.String)
            script.Description = desc.GetString() ?? script.Description;

        if (p.TryGetProperty("steps", out var stepsElement) && stepsElement.ValueKind == JsonValueKind.Array)
        {
            var steps = new List<ShowcaseStep>();
            foreach (var row in stepsElement.EnumerateArray())
            {
                var text = row.TryGetProperty("text", out var t) ? t.GetString() ?? "" : "";
                var speaker = row.TryGetProperty("speaker", out var sp) ? sp.GetString() ?? "character" : "character";
                steps.Add(new ShowcaseStep
                {
                    Type = "dialogue",
                    Speaker = speaker == "user" ? "user" : "character",
                    Text = text,
                });
            }
            script.Steps = steps;
        }

        script.UpdatedAt = DateTime.UtcNow;
        if (!await _showcases.UpsertAsync(script))
            throw new WebBridgeException("E_BACKEND", "展示案没有写进盘：盘上那一份没动。");

        Emit("data.changed", new { what = "saves" });
        return DescribeShowcase(script);
    }

    /// <summary><c>showcase.create</c>：新建一案（空步骤），返回它的 id 供编辑页接手。</summary>
    private async Task<object?> ShowcaseCreateAsync(JsonElement p)
    {
        var name = OptionalText(p, "name").Trim();
        var script = new Models.ShowcaseScript
        {
            Name = name.Length > 0 ? name : "未命名的展示案",
            UpdatedAt = DateTime.UtcNow,
        };
        if (!await _showcases.UpsertAsync(script))
            throw new WebBridgeException("E_BACKEND", "展示案没有写进盘。");
        Emit("data.changed", new { what = "saves" });
        return new { id = script.Id, name = script.Name };
    }

    /// <summary><c>showcase.delete</c>：删掉一案。</summary>
    private async Task<object?> ShowcaseDeleteAsync(JsonElement p)
    {
        var id = OptionalText(p, "id");
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "showcase.delete 需要 {id}。");
        if (!await _showcases.DeleteAsync(id))
            throw new WebBridgeException("E_REJECTED", "这一案本来就不在盘上。");
        Emit("data.changed", new { what = "saves" });
        return new { id, deleted = true };
    }

    private static object DescribeShowcase(Models.ShowcaseScript script) => new
    {
        id = script.Id,
        name = script.Name,
        description = script.Description,
        characterId = script.CharacterId,
        characterName = script.CharacterName,
        backgroundPath = script.BackgroundPath,
        updatedAt = script.UpdatedAt.ToString("o"),
        steps = script.Steps.Select(step => new
        {
            type = step.Type,
            speaker = step.Speaker,
            text = step.Text,
            cgPath = step.CgPath,
        }).ToList(),
    };

    // ==================== 地图 ====================

    /// <summary>
    /// <c>map.state</c>：整张场景图（地点 → 场景、连线、当前位置）。
    /// 前端地图页按这里的坐标画卡片与连线，不再自己编一张网格纸。
    /// </summary>
    private async Task<object?> MapStateAsync()
    {
        await _map.InitializeAsync();
        var map = _map.Map;
        return new
        {
            name = map.Name,
            currentSceneId = _map.CurrentSceneId,
            startSceneId = map.StartSceneId,
            metersPerUnit = map.MetersPerUnit,
            locations = map.Locations.Select(l => new
            {
                id = l.Id,
                name = l.Name,
                parentId = l.ParentId,
                note = l.Note,
                x = l.X,
                y = l.Y,
                scenes = l.Scenes.Select(s => new
                {
                    id = s.Id,
                    name = s.Name,
                    note = s.Note,
                    background = s.Background,
                    backgroundColor = s.BackgroundColor,
                    x = s.X,
                    y = s.Y,
                }).ToList(),
            }).ToList(),
            edges = map.Edges.Select(e => new { id = e.Id, a = e.A, b = e.B, kind = e.Kind, note = e.Note }).ToList(),
            transits = map.Transits.Select(t => new { id = t.Id, x = t.X, y = t.Y }).ToList(),
        };
    }

    /// <summary>
    /// <c>map.travel</c>：走到某个场景。找路与实际行走都交给 MapService（与主界面同一套寻路），
    /// 这里只负责把「能不能走、多远、多久」先回给前端；走完由 <c>map.changed</c> 事件通知。
    /// </summary>
    private async Task<object?> MapTravelAsync(JsonElement p)
    {
        await _map.InitializeAsync();
        var target = OptionalText(p, "id");
        if (target.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "map.travel 需要 {id}：去哪一页场景。");

        var from = _map.CurrentSceneId;
        if (from == target) return new { ok = true, route = new[] { target }, seconds = 0.0, message = "已经在这里了。" };

        var route = _map.FindShortest(from, target);
        if (route is null || route.Count == 0)
            throw new WebBridgeException("E_REJECTED", "从这里走不到那一页：先把两处用连线接起来。");

        var seconds = _map.RouteSeconds(route);
        // 走完再回话：半路走不动了，调用方要能看见那句原话，而不是收一句「ok」。
        await _map.WalkRouteAsync(route);
        return new { ok = true, route = route.Select(n => n.Id).ToList(), seconds, message = _map.RouteTimeText(route) };
    }

    /// <summary>pet.anchor 能用的悬停按钮 id（与 PetService.RunHoverAction 的分支同源）。</summary>
    private static readonly HashSet<string> PetHoverIds = new(StringComparer.Ordinal)
    {
        "talk", "think", "pet", "purr", "walk", "sleep", "settings", "home",
    };

    /// <summary>
    /// <c>pet.anchor</c>：{action: get|capture|clear}。
    /// capture 要角色真的贴在桌面上才有坐标，贴不上就回 ok=false + 原话，让设置页照实说。
    /// </summary>
    private async Task<object?> PetAnchorAsync(JsonElement p)
    {
        var action = OptionalText(p, "action").Trim();
        if (action.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "pet.anchor 需要 {action}：get / capture / clear。");

        switch (action)
        {
            case "get":
            {
                var s = _settings.Current;
                return new { ok = true, x = s.PetAnchorX, y = s.PetAnchorY, remembered = s.PetRememberPosition, message = "" };
            }
            case "capture":
            {
                var captured = PetService.CaptureAnchor();
                var s = _settings.Current;
                return new
                {
                    ok = captured,
                    x = s.PetAnchorX,
                    y = s.PetAnchorY,
                    remembered = s.PetRememberPosition,
                    message = captured ? "" : "桌宠现在没贴在桌面上：先到桌宠页把她放出来，再回来记位置。",
                };
            }
            case "clear":
            {
                var s = _settings.Current;
                _settings.Apply(s with { PetAnchorX = null, PetAnchorY = null });
                await _settings.Persist();
                Emit("settings.changed", new { values = SettingsValues() });
                return new { ok = true, x = (int?)null, y = (int?)null, remembered = s.PetRememberPosition, message = "位置记的锚点已经清掉了。" };
            }
            default:
                throw new WebBridgeException("E_BAD_PARAMS", "pet.anchor 只认 get / capture / clear：" + action);
        }
    }

    /// <summary>棋盘快照：行列、每个格子的字（空串=空位）、轮到谁、有没有结束。</summary>
    private object GameBoard()
    {
        var board = _games.Board;
        return new
        {
            rows = _games.Rows,
            cols = _games.Cols,
            cells = board.Select(row => row.ToArray()).ToList(),
            playerTurn = _games.PlayerTurn,
            over = _games.GameOver,
            winner = _games.Winner,
            moveCount = _games.MoveCount,
            log = _games.MoveLog,
        };
    }

    /// <summary>
    /// <c>game.start</c>：{kind?, charId?}。开局在 MiniGameEngine 里真开一局（棋盘、AI 问候、记谱都在引擎里）。
    /// kind 认 Gobang / AnimalChess / Ludo / Chess / ChineseChess / Snake / Go，认不出就是五子棋。
    /// </summary>
    private async Task<object?> GameStartAsync(JsonElement p)
    {
        var kindText = OptionalText(p, "kind").Trim();
        var kind = Enum.TryParse<Modules.GameModule.MiniGameEngine.GameKind>(kindText, ignoreCase: true, out var parsed)
            ? parsed
            : Modules.GameModule.MiniGameEngine.GameKind.Gobang;
        var charId = OptionalText(p, "charId").Trim();
        if (charId.Length == 0)
        {
            var chars = await _characters.ListAsync();
            charId = chars.FirstOrDefault()?.Profile.Id ?? "";
        }
        var message = _games.StartGame(kind, charId);
        return new { ok = true, kind = kind.ToString(), message, board = GameBoard() };
    }

    /// <summary><c>game.move</c>：{r, c}（0 起）落子/走子；返回引擎原话与新的棋盘快照。</summary>
    private async Task<object?> GameMoveAsync(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object
            || !p.TryGetProperty("r", out var rRow) || rRow.ValueKind != JsonValueKind.Number
            || !p.TryGetProperty("c", out var cRow) || cRow.ValueKind != JsonValueKind.Number)
            throw new WebBridgeException("E_BAD_PARAMS", "game.move 需要 {r, c}：棋盘的横纵坐标（0 起）。");
        var from = OptionalText(p, "fromR");
        var (ok, message) = await _games.PlayerMove(
            from.Length > 0 ? (int)Number(rRow, "r") : -1,
            from.Length > 0 ? (int)Number(cRow, "c") : -1,
            (int)Number(rRow, "r"),
            (int)Number(cRow, "c"));
        return new { ok, message, board = GameBoard() };
    }

    /// <summary><c>game.taunt</c>：让 TA 撩一句（引擎的 AiTaunt，没模型时回它的兜底句）。</summary>
    private async Task<object?> GameTauntAsync()
    {
        var reply = await _games.AiTaunt();
        return new { ok = true, message = reply };
    }

    /// <summary><c>game.concede</c>：认输，AI 给一句收场话。</summary>
    private async Task<object?> GameConcedeAsync()
    {
        var reply = await _games.AiConcede();
        return new { ok = true, message = reply, board = GameBoard() };
    }

    /// <summary><c>game.chat</c>：{text}。棋盘边上随口聊一句，回 TA 的话。</summary>
    private async Task<object?> GameChatAsync(JsonElement p)
    {
        var text = OptionalText(p, "text").Trim();
        if (text.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "game.chat 需要 {text}。");
        var reply = await _games.ChatCasual(text);
        return new { ok = true, message = reply.Length > 0 ? reply : "（TA 没听清）" };
    }

    /// <summary>
    /// <c>realchat.status</c>：官方通道（QQ 机器人 / 微信）现在连不连得上、配置齐不齐。
    /// 都是设置里的真值，没有一条是猜的。
    /// </summary>
    private object RealChatStatus()
    {
        var s = _settings.Current;
        var qqConfigured = !string.IsNullOrWhiteSpace(s.QqAppId) && !string.IsNullOrWhiteSpace(s.QqAppSecret);
        var wxConfigured = !string.IsNullOrWhiteSpace(s.WechatAppId)
                           && !string.IsNullOrWhiteSpace(s.WechatAppSecret)
                           && !string.IsNullOrWhiteSpace(s.WechatToken);
        return new
        {
            status = _official.Status,
            qq = new { enabled = s.QqBotEnabled, configured = qqConfigured },
            wechat = new { enabled = s.WechatEnabled, configured = wxConfigured },
            pendingOutbound = _official.PendingOutbound.Count,
            // 这套「消息客户端」在 Web 端是应用自己的会话；真 QQ / 微信要配官方通道才有。
            message = qqConfigured || wxConfigured
                ? "官方通道已经配过：改完设置要点一次「重新接入」才生效。"
                : "还没有配官方通道：这一页收发的是应用自己的会话，不是真的 QQ / 微信。",
        };
    }

    /// <summary><c>realchat.test</c>：照官方通道试连接一次，原话返回（没配也照实说）。</summary>
    private async Task<object?> RealChatTestAsync()
    {
        var message = await _official.TestAsync();
        return new { ok = true, message, status = _official.Status };
    }

    /// <summary><c>realchat.apply</c>：把当前的 QQ / 微信配置重新接一次（改完设置后调用）。</summary>
    private object? RealChatApply()
    {
        _official.Apply();
        return new { ok = true, status = _official.Status, message = "已按当前设置重新接入。" };
    }

    /// <summary>
    /// <c>characters.forceCast</c>：{ids:[…], sceneId?}。
    /// 照 ForceCastViewModel.Confirm 的路子：先给每个人定初始位置并落盘，再加进微信好友（常驻 NPC），
    /// 第一个被点名的就是这一局的主角 id（前端据此进 /newrun?character=…）。
    /// 一个人都没点名时整条应答失败，不假装点过。
    /// </summary>
    private async Task<object?> ForceCastAsync(JsonElement p)
    {
        if (!p.TryGetProperty("ids", out var idsRow) || idsRow.ValueKind != JsonValueKind.Array)
            throw new WebBridgeException("E_BAD_PARAMS", "characters.forceCast 需要 {ids:[…]}：勾了谁就点谁。");
        var ids = idsRow.EnumerateArray()
            .Select(row => row.ValueKind == JsonValueKind.String ? (row.GetString() ?? "").Trim() : "")
            .Where(id => id.Length > 0)
            .Distinct()
            .ToList();
        if (ids.Count == 0) throw new WebBridgeException("E_REJECTED", "还没有勾选任何角色。");

        var sceneId = OptionalText(p, "sceneId").Trim();
        if (sceneId.Length == 0)
        {
            await _map.InitializeAsync();
            sceneId = _map.Map.AllScenes.FirstOrDefault()?.Id ?? "";
        }

        var chars = await _characters.ListAsync();
        var placed = new List<object>();
        string firstId = "";
        foreach (var id in ids)
        {
            var ch = chars.FirstOrDefault(row => row.Profile.Id == id);
            if (ch is null) continue;
            ch.State.Location = sceneId;
            await _characters.UpdateAsync(ch);
            await _wechat.AddContactAsync(ch.Profile.Id);
            if (firstId.Length == 0) firstId = ch.Profile.Id;
            placed.Add(new { id = ch.Profile.Id, name = ch.Profile.Nickname.Length > 0 ? ch.Profile.Nickname : ch.Profile.Name });
        }

        if (firstId.Length == 0)
            throw new WebBridgeException("E_NOT_FOUND", "勾选的角色在角色库里都不在了：刷新一次再点。");

        Emit("data.changed", new { what = "characters" });
        return new
        {
            ok = true,
            firstId,
            sceneId,
            characters = placed,
            message = $"点名了 {placed.Count} 位：位置已落盘，也加进了微信好友。{((placed.Count > 1) ? "第一位进入剧情。" : "")}",
        };
    }

    /// <summary><c>model.list</c>：登记表里已经装好的模型（含失败原因），给部署向导列出来。</summary>
    private object ModelList()
    {
        return new
        {
            deploying = _deployCts is not null,
            models = _deployments.List().Select(row => new
            {
                id = row.Id,
                name = row.Name,
                kind = row.Kind.ToString(),
                source = row.Source,
                installPath = row.InstallPath,
                status = row.Status.ToString(),
                lastError = row.LastError ?? "",
                bytes = row.Bytes,
                addedAt = row.AddedAt.ToUniversalTime().ToString("o"),
            }).ToList(),
        };
    }

    /// <summary>
    /// <c>model.deploy</c>：{name, kind, source, installPath, checksum?}。
    /// 下载 → 校验 → 解压 → 登记全在 ModelDeploymentService 里；进度用 model.deploy.progress 事件推。
    /// 同一时刻只跑一次：再点一次会被告知正在装，不会起第二个下载。
    /// </summary>
    private async Task<object?> ModelDeployAsync(JsonElement p)
    {
        if (_deployCts is not null)
            throw new WebBridgeException("E_REJECTED", "已经有一次部署在跑：等它装完，或者先点「取消」。");

        var name = OptionalText(p, "name").Trim();
        var source = OptionalText(p, "source").Trim();
        var installPath = OptionalText(p, "installPath").Trim();
        if (name.Length == 0 || source.Length == 0 || installPath.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "model.deploy 需要 {name, source, installPath}：三项都得填。");

        var kindText = OptionalText(p, "kind").Trim();
        if (!Enum.TryParse<ModelKind>(kindText, ignoreCase: true, out var kind)) kind = ModelKind.Embedding;
        var checksum = OptionalText(p, "checksum").Trim();

        var spec = new DeployedModel
        {
            Name = name,
            Kind = kind,
            Source = source,
            InstallPath = installPath,
            Checksum = checksum.Length > 0 ? checksum : null,
        };

        var cts = new CancellationTokenSource();
        _deployCts = cts;
        var progress = new Progress<ModelDeployProgress>(row =>
            Emit("model.deploy.progress", new
            {
                id = row.Id,
                phase = row.Phase.ToString(),
                message = row.Message ?? "",
                percent = row.Total > 0 ? (int)Math.Clamp(row.Received * 100 / row.Total, 0, 100) : 0,
            }));
        try
        {
            var result = await _deployments.DeployAsync(spec, progress, cts.Token);
            Emit("model.deploy.progress", new { id = result.Id, phase = result.Ok ? "Done" : "Failed", message = result.Message, percent = result.Ok ? 100 : 0 });
            if (!result.Ok && result.Message != "已取消。")
                throw new WebBridgeException("E_BACKEND", "部署没成功：" + result.Message);
            return new { ok = result.Ok, id = result.Id, message = result.Message };
        }
        catch (OperationCanceledException)
        {
            return new { ok = false, id = spec.Id, message = "已取消：下载停在这里，安装目录里不会留下半份。" };
        }
        finally
        {
            _deployCts = null;
            cts.Dispose();
            Emit("data.changed", new { what = "models" });
        }
    }

    /// <summary><c>model.deploy.cancel</c>：拔掉正在跑的那一次部署。</summary>
    private object? ModelDeployCancel(JsonElement p)
    {
        var cts = _deployCts;
        if (cts is null) throw new WebBridgeException("E_REJECTED", "现在没有在跑的部署。");
        cts.Cancel();
        return new { ok = true, message = "已发出取消：这一份不会再装下去。" };
    }

    /// <summary><c>model.remove?id</c>：从登记表里移除，并删掉它的安装目录。</summary>
    private async Task<object?> ModelRemoveAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "model.remove 需要 {id}。");
        if (_deployments.List().All(row => row.Id != id))
            throw new WebBridgeException("E_NOT_FOUND", "登记表里没有这一份模型（可能已经删了）：" + id);
        await _deployments.RemoveAsync(id);
        Emit("data.changed", new { what = "models" });
        return new { ok = true, id, message = "已移除，安装目录也一起删掉了。" };
    }

    /// <summary>
    /// <c>scenelib.list</c>：场景库（SceneDirector.Library）+ 地图上能引用的场景清单。
    /// 引用与变换规则都写回这一份库（SaveAsync 落盘）。
    /// </summary>
    private async Task<object?> SceneLibListAsync()
    {
        await _scenes.LoadAsync();
        await _map.InitializeAsync();
        var scenes = _map.Map.AllScenes.Select(scene => new { id = scene.Id, name = scene.Name }).ToList();
        return new
        {
            entries = _scenes.Library.Select(entry => new
            {
                id = entry.Id,
                name = entry.Name,
                note = entry.Note,
                mapSceneRef = entry.MapSceneRef ?? "",
                mapSceneName = entry.MapSceneRef is { Length: > 0 } reference
                    ? (_map.Map.AllScenes.FirstOrDefault(scene => scene.Id == reference)?.Name ?? reference)
                    : "",
                aiRules = entry.AiRules,
                modes = entry.Modes.Select(mode => new
                {
                    id = mode.Id,
                    name = mode.Name,
                    lighting = mode.Lighting,
                    timeRanges = mode.TimeRanges,
                    backgroundUrl = string.IsNullOrWhiteSpace(mode.Background) ? "" : AssetUrl(mode.Background),
                    bgm = mode.Bgm ?? "",
                    bgmName = MaterialName(mode.Bgm),
                }).ToList(),
            }).ToList(),
            scenes,
            activeEntryId = _scenes.Active?.Id ?? "",
            activeModeId = _scenes.ActiveMode?.Id ?? "",
        };
    }

    /// <summary>素材 id → 名字；素材不在（已删）时回空串，界面就写「未知素材」。</summary>
    private string MaterialName(string? id)
    {
        if (string.IsNullOrWhiteSpace(id)) return "";
        var library = Materials;
        return library?.MusicItems.FirstOrDefault(item => item.Id == id)?.Name ?? "";
    }

    /// <summary><c>scenelib.entry.add</c>：{name} 新建一条场景库条目并落盘。</summary>
    private async Task<object?> SceneLibEntryAddAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var name = OptionalText(p, "name").Trim();
        if (name.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "scenelib.entry.add 需要 {name}：新条目叫什么。");
        var entry = _scenes.AddEntry(name);
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new { ok = true, id = entry.Id, name = entry.Name, message = $"新建了「{entry.Name}」。" };
    }

    /// <summary><c>scenelib.entry.rename</c>：{entryId, name}。</summary>
    private async Task<object?> SceneLibEntryRenameAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        var name = OptionalText(p, "name").Trim();
        if (entryId.Length == 0 || name.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "scenelib.entry.rename 需要 {entryId, name}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条：先刷新列表。");
        entry.Name = name;
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new { ok = true, id = entry.Id, name = entry.Name, message = $"改名为「{entry.Name}」。" };
    }

    /// <summary><c>scenelib.entry.remove</c>：{entryId}。连它的模式一起删；正生效的会一起退掉。</summary>
    private async Task<object?> SceneLibEntryRemoveAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        if (entryId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "scenelib.entry.remove 需要 {entryId}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条（可能已经删了）。");
        var name = entry.Name;
        _scenes.RemoveEntry(entryId);
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new { ok = true, id = entryId, message = $"删掉了「{name}」及其模式。" };
    }

    /// <summary><c>scenelib.mode.add</c>：{entryId, name} 给这一条加个模式。</summary>
    private async Task<object?> SceneLibModeAddAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        var name = OptionalText(p, "name").Trim();
        if (entryId.Length == 0 || name.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "scenelib.mode.add 需要 {entryId, name}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条：先刷新列表。");
        var mode = _scenes.AddMode(entry, name);
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new { ok = true, entryId, modeId = mode.Id, name = mode.Name, message = $"加了模式「{mode.Name}」。" };
    }

    /// <summary><c>scenelib.mode.rename</c>：{entryId, modeId, name}。</summary>
    private async Task<object?> SceneLibModeRenameAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        var modeId = OptionalText(p, "modeId").Trim();
        var name = OptionalText(p, "name").Trim();
        if (entryId.Length == 0 || modeId.Length == 0 || name.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "scenelib.mode.rename 需要 {entryId, modeId, name}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条。");
        var mode = entry.Modes.FirstOrDefault(row => row.Id == modeId)
                   ?? throw new WebBridgeException("E_NOT_FOUND", "这一条下面没有这个模式（可能已经删了）。");
        mode.Name = name;
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new { ok = true, entryId, modeId, name = mode.Name, message = $"模式改名为「{mode.Name}」。" };
    }

    /// <summary><c>scenelib.mode.remove</c>：{entryId, modeId}。</summary>
    private async Task<object?> SceneLibModeRemoveAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        var modeId = OptionalText(p, "modeId").Trim();
        if (entryId.Length == 0 || modeId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "scenelib.mode.remove 需要 {entryId, modeId}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条。");
        var mode = entry.Modes.FirstOrDefault(row => row.Id == modeId)
                   ?? throw new WebBridgeException("E_NOT_FOUND", "这一条下面没有这个模式（可能已经删了）。");
        var name = mode.Name;
        _scenes.RemoveMode(entry, mode);
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new { ok = true, entryId, modeId, message = $"删掉了模式「{name}」。" };
    }

    /// <summary>
    /// <c>scenelib.mode.set</c>：{entryId, modeId, lighting?, timeRanges?}。
    /// lighting 认 dim / normal / bright；timeRanges 是逗号分隔的区间（如 "22:00-06:00,12:00-13:00"），
    /// 空串 = 不由时间触发。背景与 BGM 要素材库的选择器，这一版先不动。
    /// </summary>
    private async Task<object?> SceneLibModeSetAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        var modeId = OptionalText(p, "modeId").Trim();
        if (entryId.Length == 0 || modeId.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "scenelib.mode.set 需要 {entryId, modeId}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条。");
        var mode = entry.Modes.FirstOrDefault(row => row.Id == modeId)
                   ?? throw new WebBridgeException("E_NOT_FOUND", "这一条下面没有这个模式。");

        if (p.TryGetProperty("lighting", out var lightingRow) && lightingRow.ValueKind == JsonValueKind.String)
        {
            var lighting = (lightingRow.GetString() ?? "").Trim().ToLowerInvariant();
            if (lighting is not ("dim" or "normal" or "bright"))
                throw new WebBridgeException("E_BAD_PARAMS", "lighting 只认 dim / normal / bright：" + lighting);
            mode.Lighting = lighting;
        }

        if (p.TryGetProperty("backgroundId", out var bgRow) && bgRow.ValueKind == JsonValueKind.String)
        {
            var materialId = (bgRow.GetString() ?? "").Trim();
            if (materialId.Length == 0)
            {
                mode.Background = "";
            }
            else
            {
                var library = Materials ?? throw new WebBridgeException("E_BACKEND", "素材库还没挂上来：先打开一次「素材库」页再试。");
                await library.EnsureLoadedAsync();
                var hit = library.BackgroundItems.FirstOrDefault(item => item.Id == materialId)
                          ?? throw new WebBridgeException("E_NOT_FOUND", "素材库里没有这张背景（可能已经删了）：" + materialId);
                mode.Background = library.ResolveAbs(hit.RelPath);
            }
        }

        if (p.TryGetProperty("bgmId", out var bgmRow) && bgmRow.ValueKind == JsonValueKind.String)
        {
            var materialId = (bgmRow.GetString() ?? "").Trim();
            if (materialId.Length == 0)
            {
                mode.Bgm = "";
            }
            else
            {
                var library = Materials ?? throw new WebBridgeException("E_BACKEND", "素材库还没挂上来：先打开一次「素材库」页再试。");
                await library.EnsureLoadedAsync();
                if (library.MusicItems.All(item => item.Id != materialId))
                    throw new WebBridgeException("E_NOT_FOUND", "素材库里没有这首曲子（可能已经删了）：" + materialId);
                mode.Bgm = materialId;
            }
        }

        if (p.TryGetProperty("timeRanges", out var rangeRow) && rangeRow.ValueKind == JsonValueKind.String)
        {
            var raw = rangeRow.GetString() ?? "";
            var ranges = raw
                .Split(new[] { ',', '，', ';', '；' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .ToList();
            foreach (var range in ranges)
            {
                var parts = range.Split('-', StringSplitOptions.TrimEntries);
                if (parts.Length != 2
                    || !TimeSpan.TryParse(parts[0], out _) || !TimeSpan.TryParse(parts[1], out _))
                    throw new WebBridgeException("E_BAD_PARAMS", $"时间区间要写成 HH:mm-HH:mm，这一条读不通：{range}");
            }
            mode.TimeRanges = ranges;
        }

        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new
        {
            ok = true,
            entryId,
            modeId,
            lighting = mode.Lighting,
            timeRanges = mode.TimeRanges,
            backgroundUrl = string.IsNullOrWhiteSpace(mode.Background) ? "" : AssetUrl(mode.Background),
            bgm = mode.Bgm ?? "",
            bgmName = MaterialName(mode.Bgm),
            message = $"「{mode.Name}」：灯光 {mode.Lighting}，时间 {(mode.TimeRanges.Count > 0 ? string.Join("、", mode.TimeRanges) : "不限")}"
                      + (string.IsNullOrWhiteSpace(mode.Background) ? "，背景沿用条目" : "，背景已换")
                      + (string.IsNullOrWhiteSpace(mode.Bgm) ? "，不改音乐。" : $"，BGM {MaterialName(mode.Bgm)}。"),
        };
    }

    /// <summary>
    /// <c>scenelib.apply</c>：{entryId, modeId?} 真的切换当前场景（画面、灯光、音乐一起走）。
    /// 宿主那边的门控只作提醒：此刻不该用也会照切，并把提醒原话带回来。
    /// </summary>
    private async Task<object?> SceneLibApplyAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        if (entryId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "scenelib.apply 需要 {entryId}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条：先刷新列表。");
        var modeId = OptionalText(p, "modeId").Trim();
        SceneMode? mode = null;
        if (modeId.Length > 0)
        {
            mode = entry.Modes.FirstOrDefault(row => row.Id == modeId)
                   ?? throw new WebBridgeException("E_NOT_FOUND", "这一条下面没有这个模式。");
        }
        var result = await _scenes.ApplyOptionAsync(entry, mode, Modules.Scene.SceneApplySource.Ai);
        Emit("data.changed", new { what = "scenes" });
        return new
        {
            ok = result.Applied,
            status = result.Status,
            message = result.Message,
            visibleChange = result.VisibleChange,
            activeEntryId = _scenes.Active?.Id ?? "",
            activeModeId = _scenes.ActiveMode?.Id ?? "",
        };
    }

    /// <summary><c>scenelib.mapScene</c>：{entryId, sceneId}。sceneId 空串 = 取消引用（纯库场景）。</summary>
    private async Task<object?> SceneLibMapSceneAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        if (entryId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "scenelib.mapScene 需要 {entryId}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条：先刷新列表。");
        var sceneId = OptionalText(p, "sceneId").Trim();
        if (sceneId.Length > 0)
        {
            await _map.InitializeAsync();
            if (_map.Map.AllScenes.All(scene => scene.Id != sceneId))
                throw new WebBridgeException("E_NOT_FOUND", "地图上没有这一页场景（可能刚导入了新图）：重新选一次。");
        }
        entry.MapSceneRef = sceneId.Length == 0 ? null : sceneId;
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        var sceneName = sceneId.Length == 0
            ? ""
            : (_map.Map.AllScenes.FirstOrDefault(scene => scene.Id == sceneId)?.Name ?? sceneId);
        return new
        {
            ok = true,
            entryId,
            mapSceneRef = sceneId,
            mapSceneName = sceneName,
            message = sceneId.Length == 0 ? $"「{entry.Name}」不再引用地图场景，改用自己的背景。" : $"「{entry.Name}」现在复用地图上的「{sceneName}」。",
        };
    }

    /// <summary><c>scenelib.rules</c>：{entryId, rules}。注入 AI 语境的「何时切换」提示。</summary>
    private async Task<object?> SceneLibRulesAsync(JsonElement p)
    {
        await _scenes.LoadAsync();
        var entryId = OptionalText(p, "entryId").Trim();
        if (entryId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "scenelib.rules 需要 {entryId}。");
        var entry = _scenes.Library.FirstOrDefault(row => row.Id == entryId)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "场景库里没有这一条：先刷新列表。");
        entry.AiRules = OptionalText(p, "rules").Trim();
        await _scenes.SaveAsync();
        Emit("data.changed", new { what = "scenes" });
        return new { ok = true, entryId, rules = entry.AiRules, message = entry.AiRules.Length == 0 ? "规则清空了：AI 不再主动提议切换。" : "规则已存下。" };
    }

    /// <summary>worldbook 的一条完整形状（列表只给计数，编辑器要整份）。</summary>
    private static object WorldbookOf(WorldbookEntry entry) => new
    {
        id = entry.Id,
        title = entry.Title,
        description = entry.Description,
        userDescription = entry.UserDescription,
        mode = entry.Mode.ToString(),
        coverImageUrl = AssetUrl(entry.CoverImagePath),
        aiPolished = entry.AiPolished,
        createdAt = entry.CreatedAt.ToUniversalTime().ToString("o"),
        characters = entry.Characters.Select(c => new
        {
            name = c.Name,
            gender = c.Gender,
            personality = c.Personality,
            description = c.Description,
            spriteUrl = AssetUrl(c.SpritePath),
        }).ToList(),
    };

    /// <summary><c>worldbook.get?id</c>：一份世界书的全文与角色表。</summary>
    private async Task<object?> WorldbookGetAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "worldbook.get 需要 {id}。");
        var entry = await _worlds.GetAsync(id)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "盘上没有这份世界书（可能已经被删了）：" + id);
        return new { world = WorldbookOf(entry) };
    }

    /// <summary>
    /// <c>worldbook.save</c>：写一份世界书（新增或整份覆盖）。id 空着就新建一份。
    /// 角色表整份替换：编辑器里删掉的角色不会留在盘上。
    /// </summary>
    private async Task<object?> WorldbookSaveAsync(JsonElement p)
    {
        var title = OptionalText(p, "title").Trim();
        if (title.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "worldbook.save 需要 {title}：世界书总得有个名字。");

        var id = OptionalText(p, "id").Trim();
        WorldbookEntry entry;
        if (id.Length > 0)
        {
            entry = await _worlds.GetAsync(id)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "盘上没有这份世界书，存不回去（可能已经被删了）：" + id);
        }
        else
        {
            entry = new WorldbookEntry();
        }

        entry.Title = title;
        entry.Description = OptionalText(p, "description");
        entry.UserDescription = OptionalText(p, "userDescription");
        entry.Mode = string.Equals(OptionalText(p, "mode"), "WithSprites", StringComparison.OrdinalIgnoreCase)
            ? WorldbookMode.WithSprites
            : WorldbookMode.TextOnly;
        entry.Characters.Clear();
        if (p.TryGetProperty("characters", out var rows) && rows.ValueKind == JsonValueKind.Array)
        {
            foreach (var row in rows.EnumerateArray())
            {
                var name = row.TryGetProperty("name", out var n) ? (n.GetString() ?? "").Trim() : "";
                if (name.Length == 0) continue;
                entry.Characters.Add(new WorldbookCharacter
                {
                    Name = name,
                    Gender = row.TryGetProperty("gender", out var g) ? (g.GetString() ?? "女") : "女",
                    Personality = row.TryGetProperty("personality", out var pf) ? (pf.GetString() ?? "") : "",
                    Description = row.TryGetProperty("description", out var d) ? (d.GetString() ?? "") : "",
                });
            }
        }

        await _worlds.SaveAsync(entry);
        Emit("data.changed", new { what = "worldbook" });
        return new { ok = true, world = WorldbookOf(entry), message = $"「{entry.Title}」已写进盘。" };
    }

    /// <summary><c>worldbook.remove?id</c>：删掉一份世界书；盘上本来就没有时如实说。</summary>
    private async Task<object?> WorldbookRemoveAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "worldbook.remove 需要 {id}。");
        if (!await _worlds.DeleteAsync(id))
            throw new WebBridgeException("E_REJECTED", "这份世界书盘上本来就没有（可能已经被删了）：" + id);
        Emit("data.changed", new { what = "worldbook" });
        return new { ok = true, id, message = "已从盘上删掉。" };
    }

    /// <summary>
    /// <c>worldbook.generate</c>：{prompt, mode}。让 WorldbookGenerator 造一份并落盘；
    /// 没配模型时这里会抛错，前端照原话上屏，不编一份假设定。
    /// </summary>
    private async Task<object?> WorldbookGenerateAsync(JsonElement p)
    {
        var prompt = OptionalText(p, "prompt").Trim();
        if (prompt.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "worldbook.generate 需要 {prompt}：一句话说明你想要什么样的世界。");
        var mode = string.Equals(OptionalText(p, "mode"), "WithSprites", StringComparison.OrdinalIgnoreCase)
            ? WorldbookMode.WithSprites
            : WorldbookMode.TextOnly;
        var entry = await _worlds.GenerateAsync(prompt, mode);
        Emit("data.changed", new { what = "worldbook" });
        return new { ok = true, world = WorldbookOf(entry), message = $"「{entry.Title}」已建好，可以直接改。" };
    }

    /// <summary><c>worldbook.polish?id</c>：让 AI 在这份已有的世界书上润色，原文没改动时把原因带回来。</summary>
    private async Task<object?> WorldbookPolishAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "worldbook.polish 需要 {id}。");
        var entry = await _worlds.GetAsync(id)
                    ?? throw new WebBridgeException("E_NOT_FOUND", "盘上没有这份世界书，润色不了：" + id);
        var (ok, message) = await _worlds.PolishAsync(entry);
        Emit("data.changed", new { what = "worldbook" });
        return new { ok, message, world = WorldbookOf(entry) };
    }

    /// <summary>
    /// <c>chatimport.preview</c>：{charId, text?, pick?}。
    /// pick=true 弹系统多选框读文件；text 是粘贴进来的那一大段；两者可以一起给。
    /// 解析成「几段来源 + 几回合 + 初始好感信任 + 提醒」并把结果暂存，等 save.new 带 importChat 开局时才真写进档。
    /// </summary>
    private async Task<object?> ChatImportPreviewAsync(JsonElement p)
    {
        var charId = OptionalText(p, "charId").Trim();
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "chatimport.preview 需要 {charId}：这批记录属于哪一局。");

        var data = (await _characters.ListAsync()).FirstOrDefault(c => c.Profile.Id == charId)
                   ?? throw new WebBridgeException("E_REJECTED", "角色库里没有这个人：先选一个角色再导聊天记录。");
        var name = data.Profile.Name;
        var nickname = data.Profile.Nickname;

        var inputs = new List<(string Name, string Text)>();
        var picked = p.TryGetProperty("pick", out var pickFlag) && pickFlag.ValueKind == JsonValueKind.True;
        if (picked)
        {
            var files = await FilePicker.Default.PickMultipleAsync(new PickOptions
            {
                PickerTitle = "选择聊天记录（可多选）",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    [DevicePlatform.WinUI] = new[] { ".txt", ".mht", ".mhtml", ".md", ".json", ".csv", ".log" },
                    [DevicePlatform.Android] = new[] { "text/plain", "text/html", "text/markdown", "application/json", "text/csv" },
                    [DevicePlatform.iOS] = new[] { "public.plain-text", "public.html", "public.json", "public.comma-separated-values-text" },
                }),
            });
            if (files is not null)
            {
                foreach (var file in files)
                {
                    try { inputs.Add((file.FileName, await ChatLogImportService.ReadTextAsync(file))); }
                    catch (Exception ex)
                    {
                        App.WriteLog("WebBridge.chatimport read -> " + ex.Message);
                        inputs.Add((file.FileName, ""));
                    }
                }
            }
            if (inputs.Count == 0 && !p.TryGetProperty("text", out _))
                return new { ok = false, cancelled = true, message = "这次没有选中文件。", sources = Array.Empty<object>() };
        }

        var pasted = OptionalText(p, "text");
        if (pasted.Trim().Length > 0) inputs.Add(("粘贴的内容", pasted));

        if (inputs.Count == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "chatimport.preview 需要 {text} 或 {pick:true}：得有一份聊天记录。");

        var preview = await Task.Run(() => _chatImport.Combine(inputs, name, nickname));
        if (!preview.Ok)
            throw new WebBridgeException("E_REJECTED",
                preview.Error.Length > 0 ? preview.Error : "这些内容里没有读出任何一句对话：格式可能不对，或者只有空白。");

        var source = inputs.Count == 1 ? inputs[0].Name : $"{inputs.Count} 份记录";
        _chatImport.Stage(new StagedChatImport { CharacterId = charId, Digest = preview.Digest, Source = source });

        var d = preview.Digest;
        return new
        {
            ok = true,
            cancelled = false,
            source,
            message = $"读出 {d.Messages} 句（跳过 {d.Skipped} 处重复/空行）· 跨度 {Math.Max(1, d.SpanDays)} 天 · 初始好感 {d.Affection}/1000、信任 {d.Trust}/1000",
            sources = preview.Sources.Select(row => new
            {
                name = row.Name,
                format = row.Format,
                messages = row.Messages,
                skipped = row.Skipped,
                note = row.Note,
                error = row.Error,
            }).ToList(),
            duplicates = preview.DuplicatesDropped,
            warnings = preview.Warnings,
            digest = new
            {
                messages = d.Messages,
                userMessages = d.UserMessages,
                characterMessages = d.CharacterMessages,
                otherMessages = d.OtherMessages,
                spanDays = d.SpanDays,
                affection = d.Affection,
                trust = d.Trust,
                characterSpeaker = d.CharacterSpeaker,
                userSpeaker = d.UserSpeaker,
                speakers = d.Speakers.Select(kv => new { name = kv.Key, messages = kv.Value }).ToList(),
            },
        };
    }

    /// <summary>
    /// <c>ai.provider.add</c>：接一家 OpenAI 兼容厂商 —— 端点必填，密钥一行一枚，可带首款模型。
    /// 只写设置，不改动正在跑的会话；下一次模型调用按新的厂商表轮换。
    /// </summary>
    private async Task<object?> AiProviderAddAsync(JsonElement p)
    {
        var name = OptionalText(p, "name").Trim();
        var url = OptionalText(p, "url").Trim();
        if (url.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "ai.provider.add 需要 {url}：OpenAI 兼容的 chat/completions 端点。");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            throw new WebBridgeException("E_BAD_PARAMS", "端点要写成 http(s) 的完整地址。");

        var keys = OptionalText(p, "keys")
            .Split(new[] { '\n', '\r', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToList();
        if (keys.Count == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "至少要给一枚密钥，否则这条端点调不通。");

        var model = OptionalText(p, "model").Trim();
        int? timeout = p.TryGetProperty("timeoutSeconds", out var t) && t.ValueKind == JsonValueKind.Number
            ? Math.Clamp(t.GetInt32(), 3, 600)
            : null;

        var settings = _settings.Current;
        if (settings.AiProviders.Any(existing => string.Equals(existing.Url.Trim(), url, StringComparison.OrdinalIgnoreCase)))
            throw new WebBridgeException("E_REJECTED", "这个端点已经在表里了：同一家厂商不重复接，改模型请在「模型管理」里加。");

        var provider = new AiProvider
        {
            Name = name.Length > 0 ? name : new Uri(url).Host,
            Url = url,
            Keys = keys,
            Enabled = true,
            TimeoutSeconds = timeout,
            Models = model.Length > 0
                ? new List<AiProviderModel> { new() { Model = model, Label = model, Enabled = true } }
                : new List<AiProviderModel>(),
        };

        await _gate.WaitAsync();
        try
        {
            _settings.Apply(settings with { AiProviders = new List<AiProvider>(settings.AiProviders) { provider } });
            await _settings.Persist();
        }
        finally
        {
            _gate.Release();
        }

        Emit("settings.changed", new { values = SettingsValues() });
        return new
        {
            ok = true,
            id = provider.Id,
            message = $"接上了「{provider.Name}」：{provider.Summary}",
        };
    }

    /// <summary><c>ai.provider.toggle</c>：{id, enabled}；关掉的厂商不参与轮换。</summary>
    private async Task<object?> AiProviderToggleAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "ai.provider.toggle 需要 {id}。");
        if (p.ValueKind != JsonValueKind.Object || !p.TryGetProperty("enabled", out var flag) || flag.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            throw new WebBridgeException("E_BAD_PARAMS", "ai.provider.toggle 需要 {enabled: true|false}。");
        var enabled = flag.GetBoolean();

        var settings = _settings.Current;
        var hit = settings.AiProviders.FirstOrDefault(row => row.Id == id)
                  ?? throw new WebBridgeException("E_NOT_FOUND", "表里没有这家厂商（可能已经从桌面端删掉了）：" + id);
        var next = settings.AiProviders
            .Select(row => row.Id == id ? row with { Enabled = enabled } : row)
            .ToList();

        await _gate.WaitAsync();
        try
        {
            _settings.Apply(settings with { AiProviders = next });
            await _settings.Persist();
        }
        finally
        {
            _gate.Release();
        }

        Emit("settings.changed", new { values = SettingsValues() });
        return new { ok = true, enabled, message = enabled ? $"已启用「{hit.Name}」。" : $"已停用「{hit.Name}」，轮换会跳过它。" };
    }

    /// <summary><c>ai.provider.remove</c>：{id}。删掉连带它的模型与密钥，不可恢复。</summary>
    private async Task<object?> AiProviderRemoveAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "ai.provider.remove 需要 {id}。");

        var settings = _settings.Current;
        var hit = settings.AiProviders.FirstOrDefault(row => row.Id == id)
                  ?? throw new WebBridgeException("E_NOT_FOUND", "表里没有这家厂商（可能已经从桌面端删掉了）：" + id);
        var next = settings.AiProviders.Where(row => row.Id != id).ToList();

        await _gate.WaitAsync();
        try
        {
            _settings.Apply(settings with { AiProviders = next });
            await _settings.Persist();
        }
        finally
        {
            _gate.Release();
        }

        Emit("settings.changed", new { values = SettingsValues() });
        return new { ok = true, message = $"删掉了「{hit.Name}」（含 {hit.Keys.Count} 枚密钥与 {hit.Models.Count} 款模型）。" };
    }

    // ==================== 通用：打开链接 / 导入资料包 / 备份存档 ====================

    /// <summary><c>app.openUrl</c>：用系统浏览器打开一条 http(s) 链接（赞助页、主页这类外链）。</summary>
    private async Task<object?> AppOpenUrlAsync(JsonElement p)
    {
        var url = OptionalText(p, "url").Trim();
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)
            || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            throw new WebBridgeException("E_BAD_PARAMS", "app.openUrl 只接受 http(s) 地址。");
        var opened = await Microsoft.Maui.ApplicationModel.Launcher.Default.OpenAsync(uri);
        return new { opened };
    }

    /// <summary>
    /// <c>import.zip</c>：选一个资料包（角色 / 存档 / 插件 / 素材），交给 SmartImporter 按内容判断种类。
    /// 取消选择不是失败：cancelled=true，页面不必弹错误。
    /// </summary>
    private async Task<object?> ImportZipAsync()
    {
        var picked = await Microsoft.Maui.Storage.FilePicker.Default.PickAsync(
            new Microsoft.Maui.Storage.PickOptions { PickerTitle = "选一个 .zip 资料包" });
        if (picked is null) return new { ok = false, cancelled = true, kind = "", message = "" };
        if (!picked.FileName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            throw new WebBridgeException("E_BAD_PARAMS", "资料包必须是 .zip 文件。");

        var result = await _import.ImportAsync(picked.FullPath);
        Emit("data.changed", new { what = "saves" });
        return new { ok = result.Ok, cancelled = false, kind = result.KindName, message = result.Message };
    }

    /// <summary><c>save.backup</c>：选一个目录，把这一台机器上的存档整份备份过去。</summary>
    /// <summary>
    /// <c>save.branch</c>：从这一档分出一个新档（<see cref="SaveManager.BranchAsync"/>）。
    /// 原档不动、当前进度也不打断 —— 分叉是「把这一刻留下来，然后走另一条路」。
    /// </summary>
    private async Task<object?> SaveBranchAsync(JsonElement p)
    {
        var id = ReadId(p, "save.branch");
        var label = OptionalText(p, "label").Trim();
        var (ok, message, newId) = await _saves.BranchAsync(id, label);
        if (!ok) throw new WebBridgeException("E_BACKEND", message.Length > 0 ? message : "这一档没能分出分支。");
        Emit("data.changed", new { what = "saves" });
        return new { ok, id = newId, label = label.Length > 0 ? label : "分支存档", message };
    }

    /// <summary>
    /// <c>save.export</c>：把这一档打包成 .wbsave（存档 JSON + 它用到的插件代码）交给系统保存对话框。
    /// 用户取消就如实返回 cancelled，不假装导出成功。
    /// </summary>
    private async Task<object?> SaveExportAsync(JsonElement p)
    {
        var id = ReadId(p, "save.export");
        var stream = await _saves.ExportStream(id, includePlugins: true);
        if (stream is null) throw new WebBridgeException("E_REJECTED", "这一档的内容读不出来了，没有可导出的东西。");
        var fileName = stream.Value.name;
        try
        {
            using var ms = new MemoryStream(stream.Value.bytes);
            var saved = await CommunityToolkit.Maui.Storage.FileSaver.Default.SaveAsync(fileName, ms, CancellationToken.None);
            if (!saved.IsSuccessful)
                return new { ok = false, cancelled = true, fileName, sizeLabel = "", message = "没有选保存位置，这一档没导出。" };
            return new
            {
                ok = true,
                cancelled = false,
                fileName,
                path = saved.FilePath,
                sizeLabel = DataPackageService.FormatSize(stream.Value.bytes.LongLength),
                message = $"已导出 {fileName}（{DataPackageService.FormatSize(stream.Value.bytes.LongLength)}）。",
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.SaveExport -> " + ex);
            throw new WebBridgeException("E_BACKEND", "系统保存对话框没打开：" + ex.Message);
        }
    }

    private async Task<object?> SaveBackupAsync()
    {
        var picked = await CommunityToolkit.Maui.Storage.FolderPicker.Default.PickAsync(CancellationToken.None);
        if (!picked.IsSuccessful || picked.Folder is null) return new { ok = false, cancelled = true, count = 0, message = "" };
        var count = await _saves.Backup(picked.Folder.Path);
        return new
        {
            ok = count > 0,
            cancelled = false,
            count,
            message = count > 0 ? $"已备份 {count} 份到 {picked.Folder.Path}" : "没有可备份的存档。",
        };
    }

    /// <summary><c>cloud.sync</c>：立刻做一次双向同步（设置 → 数据 → 云存档那颗「立即同步」）。</summary>
    private async Task<object?> CloudSyncNowAsync()
    {
        var message = await _cloud.SyncNowAsync();
        return new { ok = true, message };
    }

    // ==================== 商店（美了么） ====================

    /// <summary>
    /// <c>shop.catalog</c>：整张货架 + 钱包 + 战绩 + 已同步仓库。
    /// 目录由服务自己补货（种子先上，1000+ 后台合并），这里只把当前这一份发出去。
    /// </summary>
    private async Task<object?> ShopCatalogAsync()
    {
        await _shop.InitializeAsync();
        var items = _shop.Catalog.Take(600).Select(i => new
        {
            id = i.Id,
            name = i.Name,
            category = i.Category,
            desc = i.Desc,
            price = i.Price,
            ticket = i.IsTicket,
            owned = i.Owned,
            merchant = i.Merchant,
            emoji = i.Emoji,
        }).ToList();
        return new
        {
            coins = _shop.Coins,
            wallet = _shop.WalletLabel,
            record = _shop.RecordLabel,
            syncRepo = _shop.SyncRepo,
            items,
        };
    }

    /// <summary><c>shop.buy / gift / use</c>：三件事都在 ShopService 里，成功与否用它回的原话。</summary>
    private async Task<object?> ShopActionAsync(JsonElement p, string action)
    {
        await _shop.InitializeAsync();
        var id = OptionalText(p, "id");
        var item = _shop.Catalog.FirstOrDefault(x => x.Id == id)
            ?? throw new WebBridgeException("E_BAD_PARAMS", "商店里没有这件商品：" + id);

        var (ok, msg) = action switch
        {
            "buy" => await _shop.BuyAsync(item),
            "gift" => await _shop.GiftAsync(item),
            "use" => await _shop.UseAsync(item),
            _ => (false, "不认识的商店动作：" + action),
        };
        Emit("data.changed", new { what = "shop" });
        return new { ok, message = msg, coins = _shop.Coins, owned = item.Owned };
    }

    /// <summary><c>shop.generate</c>：按一句需求让 AI 上新一件商品（失败时把那句话原样回给前端）。</summary>
    private async Task<object?> ShopGenerateAsync(JsonElement p)
    {
        var prompt = OptionalText(p, "prompt").Trim();
        if (prompt.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "shop.generate 需要 {prompt}：想要什么商品。");
        var (ok, msg) = await _shop.GenerateItemAsync(prompt);
        return new { ok, message = msg, coins = _shop.Coins };
    }

    /// <summary><c>shop.sync</c>：从 GitHub 仓库同步商品目录（仓库内 shop/catalog.json）。</summary>
    private async Task<object?> ShopSyncAsync(JsonElement p)
    {
        var repo = OptionalText(p, "repo").Trim();
        if (repo.Length == 0) repo = _shop.SyncRepo;
        if (repo.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "还没有配置商店仓库：先填 owner/repo。");
        var (ok, msg) = await _shop.SyncFromGitHubAsync(repo);
        return new { ok, message = msg, repo };
    }

    // ==================== 云存档 ====================

    /// <summary><c>cloud.list</c>：远端所有设备写过的存档 + 状态说明（没开/没配也照实回）。</summary>
    private async Task<object?> CloudListAsync()
    {
        var snapshot = await _cloud.ListRemoteSavesAsync();
        return new
        {
            ok = snapshot.Ok,
            message = snapshot.Message,
            deviceName = snapshot.DeviceName,
            lastSyncUtc = snapshot.LastSyncUtc?.ToString("o") ?? "",
            saves = snapshot.Saves.Select(e => new
            {
                key = e.Key,
                saveId = e.SaveId,
                name = e.SaveName,
                device = e.DeviceName,
                savedAtUtc = e.SavedAtUtc.ToString("o"),
                sizeBytes = e.SizeBytes,
                currentDevice = e.IsCurrentDevice,
                existsLocally = e.ExistsLocally,
            }).ToList(),
        };
    }

    /// <summary><c>cloud.pull</c>：把远端某一份取回本机（覆盖前由服务自己留底）。</summary>
    private async Task<object?> CloudPullAsync(JsonElement p)
    {
        var key = OptionalText(p, "key");
        if (key.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "cloud.pull 需要 {key}：要取回哪一份。");
        var snapshot = await _cloud.ListRemoteSavesAsync();
        var entry = snapshot.Saves.FirstOrDefault(e => e.Key == key)
            ?? throw new WebBridgeException("E_REJECTED", "远端没有这一份了，先刷新列表。");
        var result = await _cloud.DownloadSaveAsync(entry);
        Emit("data.changed", new { what = "saves" });
        return new { ok = result.Ok, message = result.Message };
    }

    // ==================== 本局设定 ====================

    /// <summary><c>run.settings.get</c>：这一局绑的世界与用户人设（没进局时 active=false）。</summary>
    private object RunSettingsGet() => new
    {
        active = !string.IsNullOrEmpty(_engine.CurrentSaveId),
        saveId = _engine.CurrentSaveId,
        character = _engine.ActiveCharacter?.Profile.Name ?? "",
        worldId = _engine.State.WorldId ?? "",
        worldName = _engine.State.WorldName ?? "",
        persona = _engine.State.UserPersona ?? "",
    };

    /// <summary>
    /// <c>run.settings.update</c>：改本局的世界绑定与人设 —— 与 <c>save.new</c> 写的是同一组字段，
    /// 改完重新整理一次人设记忆并落盘；没写进盘就如实失败，不宣布已保存。
    /// </summary>
    private async Task<object?> RunSettingsUpdateAsync(JsonElement p)
    {
        if (string.IsNullOrEmpty(_engine.CurrentSaveId))
            throw new WebBridgeException("E_REJECTED", "还没有进入任何一局，改不了本局设定。");

        var worldId = OptionalText(p, "worldId");
        var worldName = OptionalText(p, "worldName");
        var persona = OptionalText(p, "persona");
        var charId = _engine.State.CharacterId;

        _engine.State.WorldId = worldId;
        _engine.State.WorldName = worldName;
        _engine.State.UserPersona = persona;

        try { await _persona.InitializeAsync(_engine.State, charId); }
        catch (Exception ex) { App.WriteLog("WebBridge.run.settings persona -> " + ex.Message); }

        if (!await _saves.Commit("本局设定"))
            throw new WebBridgeException("E_BACKEND", "本局设定没能写进磁盘：" + SaveErrorText());

        Emit("data.changed", new { what = "saves" });
        return new { worldId, worldName, persona };
    }

    // ==================== 真实数据：存档 / 角色 ====================

    /// <summary><c>saves.list</c>：真的存档表（按保存时间倒序），前端存档页与标题页都用这一份。</summary>
    private async Task<object?> SavesListAsync()
    {
        try
        {
            var slots = await _saves.List();
            return new
            {
                slots = slots
                    .OrderByDescending(s => s.SavedAt)
                    .Select(s => new
                    {
                        id = s.Id,
                        label = s.Label,
                        character = s.Character,
                        scene = s.Scene,
                        savedAt = s.SavedAt.ToUniversalTime().ToString("o"),
                        minutes = s.PlayMinutes,
                        world = s.WorldName.Length > 0 ? s.WorldName : s.World,
                        parentId = s.ParentId,
                        branch = s.BranchName,
                        historyNote = s.HistoryNote,
                    })
                    .ToList(),
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.SavesList -> " + ex.Message);
            throw new WebBridgeException("E_BACKEND", "存档列表读不出来：" + ex.Message);
        }
    }

    // ==================== 存档：读取 / 新建 / 改名 / 删除 / 权限 ====================

    /// <summary>
    /// <c>save.load</c>：真的把这一档载入当前局 —— <see cref="SaveManager.Load"/>，与存档页那颗「读取」
    /// 走同一条路（先确保角色库读进来，读档时角色状态才恢复得了）。
    ///
    /// 三种结局分开回：载入成功 / 能进但核心状态重建过（要用户确认）/ 读不出来（抛，带原话）。
    /// 这里只报告结果，导航由前端自己跳 —— 桥不改前端的路由。
    /// </summary>
    private async Task<object?> SaveLoadAsync(JsonElement p)
    {
        var id = ReadId(p, "save.load");
        await _characters.ListAsync();
        var ok = await _saves.Load(id);
        var note = _saves.LastLoadNote ?? "";
        var report = _saves.LastRepairReport;

        if (!ok)
            throw new WebBridgeException("E_REJECTED",
                string.IsNullOrWhiteSpace(note) ? "这份存档读不出来：文件不存在、为空或格式不兼容。" : note);

        Emit("data.changed", new { what = "saves" });

        // 高损确认：核心状态段（state）整段重建，先停在存档页让用户确认，不静默进游戏。
        if (report is not null && report.NeedsConfirm)
            return new { id, loaded = false, needsConfirm = true, note = report.ReceiptSummary };

        return new
        {
            id,
            loaded = true,
            needsConfirm = false,
            note = report is { NeedsReceipt: true } ? report.ReceiptSummary : note,
        };
    }

    /// <summary>
    /// <c>save.new</c>：开新的一局 —— 与 <c>NewRunViewModel.Begin</c> 的核心同一串：
    /// 重置局面 → 定主角 → 摇一套初始立绘 → 分新档号 → 把这一档的人设/世界整理成记忆 → 落盘。
    /// Commit 返回 false 就是没写进盘，不许宣布「开始了」。
    /// </summary>
    private async Task<object?> SaveNewAsync(JsonElement p)
    {
        var charId = OptionalText(p, "characterId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "save.new 需要 {characterId}：这一局要跟谁开始。");
        var worldId = OptionalText(p, "worldId");
        var worldName = OptionalText(p, "worldName");
        var persona = OptionalText(p, "persona");

        var all = await _characters.ListAsync();
        var ch = all.FirstOrDefault(c => c.Profile.Id == charId);
        if (ch is null) throw new WebBridgeException("E_REJECTED", "角色库里没有这个人，这一局开不起来。");

        // 顺序不能反：Boot 会重置整份状态，角色必须在它之后写进去。
        _engine.Boot();
        _engine.SetCharacter(charId);
        if (_engine.ActiveCharacter is { } fresh) CharacterLibrary.RandomizeSpriteState(fresh);
        _engine.State.WorldId = worldId;
        _engine.State.WorldName = worldName;
        _engine.State.UserPersona = persona;
        var id = _saves.NewRun();

        // 这一局如果带着导进来的聊天记录，就在 Commit 之前写进记忆与关系网：
        // 写失败整局不落盘（apply 抛错时下面那句 Commit 不会跑到），不留下半成品。
        string importText = "";
        if (p.TryGetProperty("importChat", out var importFlag) && importFlag.ValueKind == JsonValueKind.True)
        {
            var staged = _chatImport.Take(charId);
            if (staged is null)
                throw new WebBridgeException("E_REJECTED", "导进来的那份聊天记录已经不在暂存里了（可能换过角色或重启过）：重新解析一次再开局。");
            var outcome = await _chatImport.ApplyAsync(staged, _engine.State, ch);
            importText = outcome.Summary;
        }

        try { await _persona.InitializeAsync(_engine.State, charId); }
        catch (Exception ex) { App.WriteLog("WebBridge.save.new persona -> " + ex.Message); }

        var label = OptionalText(p, "label");
        if (label.Length == 0) label = ch.Profile.Name;
        if (!await _saves.Commit(label))
            throw new WebBridgeException("E_REJECTED", "新存档没能写进磁盘：" + SaveErrorText());

        Emit("data.changed", new { what = "saves" });
        return new { id, characterId = charId, character = ch.Profile.Name, label, importText };
    }

    /// <summary><c>save.rename</c>：改写这一档的 meta.Label 并原子回写（<see cref="SaveManager.Rename"/>）。</summary>
    private async Task<object?> SaveRenameAsync(JsonElement p)
    {
        var id = ReadId(p, "save.rename");
        var label = OptionalText(p, "label").Trim();
        if (label.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "save.rename 需要 {label}：新的存档名。");
        if (!await _saves.Rename(id, label))
            throw new WebBridgeException("E_BACKEND", "没能改名：这份存档文件读不出来，盘上那一份没动。");
        Emit("data.changed", new { what = "saves" });
        return new { id, label };
    }

    /// <summary><c>save.delete</c>：删掉这一档（含它自己的文件名）；文件本来就不在时如实说。</summary>
    private async Task<object?> SaveDeleteAsync(JsonElement p)
    {
        var id = ReadId(p, "save.delete");
        if (!await _saves.Delete(id))
            throw new WebBridgeException("E_REJECTED", "这份存档不在盘上（可能已经被删了），没有可删的东西。");
        Emit("data.changed", new { what = "saves" });
        return new { id, deleted = true };
    }

    /// <summary>
    /// <c>save.rules.get?id</c>：这一档的插件/工具/角色白名单（<see cref="SaveManager.LoadRulesAsync"/>，
    /// 与「存档高级设置」同一份读法）。id 不给就用当前这一档；两者都没有时 E_BAD_PARAMS。
    /// </summary>
    private async Task<object?> SaveRulesGetAsync(JsonElement p)
    {
        var id = OptionalText(p, "id");
        if (id.Length == 0) id = _saves.CurrentSaveId;
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "save.rules.get 需要 {id}：还没有当前存档可以读。");

        var rules = await _saves.LoadRulesAsync(id)
            ?? throw new WebBridgeException("E_REJECTED", "这份存档的文件读不出来，白名单无从读取。");
        var perm = rules.Permissions;
        var allowedChars = rules.AllowedCharacters;

        var slot = (await _saves.List()).FirstOrDefault(s => s.Id == id);
        var people = (await _characters.ListAsync())
            .Select(c => new { id = c.Profile.Id, name = c.Profile.Name, main = string.Equals(c.Profile.Id, slot?.Character, StringComparison.Ordinal) })
            .ToList();
        var plugins = (await _plugins.AllAsync())
            .Select(e => new { id = e.Manifest.Id, name = e.Manifest.Name, version = e.Manifest.Version, enabled = e.Enabled })
            .ToList();
        var tools = _tools.AllTools().Select(t => new { name = t.Name, description = t.Description }).ToList();

        return new
        {
            id,
            label = slot?.Label ?? "",
            character = slot?.Character ?? "",
            rules = new
            {
                allowAllPlugins = perm.AllowAllPlugins,
                allowAllTools = perm.AllowAllTools,
                allowAiInstallPlugins = perm.AllowAiInstallPlugins,
                allowedPlugins = perm.AllowedPlugins,
                allowedTools = perm.AllowedTools,
                allowAllCharacters = allowedChars.Count == 0,
                allowedCharacters = allowedChars,
            },
            characters = people,
            plugins,
            tools,
        };
    }

    /// <summary>
    /// <c>save.rules.set</c>：把白名单写进这一档（<see cref="SaveManager.SaveRulesAsync"/>）。
    /// 写回 false 就是没写进去 —— 抛，不报「已保存」。这一档正好开着时内存里的状态一起换，
    /// 否则要重进存档才生效（与 <c>SaveRulesViewModel.Save</c> 同一段）。
    /// </summary>
    private async Task<object?> SaveRulesSetAsync(JsonElement p)
    {
        var id = OptionalText(p, "id");
        if (id.Length == 0) id = _saves.CurrentSaveId;
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "save.rules.set 需要 {id}：还没有当前存档可以写。");
        if (!p.TryGetProperty("rules", out var r) || r.ValueKind != JsonValueKind.Object)
            throw new WebBridgeException("E_BAD_PARAMS", "save.rules.set 需要 {rules:{…}}。");

        var previous = await _saves.LoadRulesAsync(id)
            ?? throw new WebBridgeException("E_REJECTED", "这份存档的文件读不出来，规则无从写起。");

        var allowAllPlugins = OptionalBool(r, "allowAllPlugins") ?? previous.Permissions.AllowAllPlugins;
        var allowAllTools = OptionalBool(r, "allowAllTools") ?? previous.Permissions.AllowAllTools;
        var allowAiInstall = OptionalBool(r, "allowAiInstallPlugins") ?? previous.Permissions.AllowAiInstallPlugins;
        var allowAllCharacters = OptionalBool(r, "allowAllCharacters") ?? (previous.AllowedCharacters.Count == 0);
        var allowedPlugins = StringList(r, "allowedPlugins") ?? previous.Permissions.AllowedPlugins;
        var allowedTools = StringList(r, "allowedTools") ?? previous.Permissions.AllowedTools;
        var allowedCharacters = allowAllCharacters ? new List<string>() : StringList(r, "allowedCharacters") ?? previous.AllowedCharacters;

        var permissions = new SavePermissions
        {
            AllowAllPlugins = allowAllPlugins,
            AllowAllTools = allowAllTools,
            AllowAiInstallPlugins = allowAiInstall,
            AllowedPlugins = allowedPlugins,
            AllowedTools = allowedTools,
            AllowedCharacters = allowedCharacters,
        };

        if (!await _saves.SaveRulesAsync(id, permissions, allowedCharacters))
            throw new WebBridgeException("E_BACKEND", "规则没能写进存档：盘上那一份读不出来或写不进去，原有规则没变。");

        if (string.Equals(_engine.CurrentSaveId, id, StringComparison.Ordinal))
        {
            _engine.State.Permissions = permissions;
            _engine.State.AllowedCharacters.Clear();
            foreach (var c in allowedCharacters) _engine.State.AllowedCharacters.Add(c);
        }

        return new
        {
            id,
            saved = true,
            rules = new
            {
                allowAllPlugins,
                allowAllTools,
                allowAiInstallPlugins = allowAiInstall,
                allowedPlugins,
                allowedTools,
                allowAllCharacters,
                allowedCharacters,
            },
        };
    }

    private static List<string>? StringList(JsonElement obj, string key)
    {
        if (!obj.TryGetProperty(key, out var el) || el.ValueKind == JsonValueKind.Null) return null;
        if (el.ValueKind != JsonValueKind.Array)
            throw new WebBridgeException("E_BAD_PARAMS", key + " 需要一串字符串。");
        return el.EnumerateArray()
            .Where(x => x.ValueKind == JsonValueKind.String)
            .Select(x => (x.GetString() ?? "").Trim())
            .Where(x => x.Length > 0)
            .ToList();
    }

    private string SaveErrorText()
        => string.IsNullOrWhiteSpace(_saves.LastCommitError) ? "磁盘没有回执。" : _saves.LastCommitError;

    // ==================== 会话：联系人 / 历史 / 发送 ====================

    /// <summary>
    /// <c>chat.contacts</c>：微信 / QQ 的会话名册。组成照 <c>WeChatViewModel.LoadContactsAsync</c>：
    /// 显式加过好友的在前，这一档其余角色补在后面；名字、头像与「最后一条」都取盘上的真数据。
    /// 一条都没有时返回空表 —— 前端照源码说「这一档还没有角色」，不编会话。
    ///
    /// 进档之后「最后一条 / 时间 / 未读」只认这一档自己的那一池（<see cref="SaveManager.WeChatLog"/>）：
    /// 好友表是全局的一份，里面攒着别的档和存盘前的最后一条，照抄过来就成了「在这一档里看见另一局的会话」。
    /// 这一档没有一条消息的人，行上照源码的空态说「还没有聊过」，角标一个都不画。
    /// 这里全是读：不 Boot 引擎、不 NewRun、不写盘 —— 看一眼名册不改变当前存档的状态。
    /// </summary>
    private async Task<object?> ChatContactsAsync(JsonElement p)
    {
        var shell = ChatShellOf(p);
        var friends = await _wechat.ListAsync();
        var all = await _characters.ListAsync();
        var inSave = !string.IsNullOrEmpty(_saves.CurrentSaveId);

        var ids = new List<string>();
        foreach (var c in friends)
            if (!ids.Contains(c.CharacterId)) ids.Add(c.CharacterId);
        foreach (var id in _engine.Roster.Keys)
            if (!ids.Contains(id)) ids.Add(id);

        var rows = new List<object>();
        string partnerId = "", partnerName = "";
        foreach (var id in ids)
        {
            var ch = all.FirstOrDefault(x => x.Profile.Id == id);
            if (ch is null) continue;   // 好友表里指着一个角色库里没有的人：不摆一行空壳
            var c = friends.FirstOrDefault(x => x.CharacterId == id);
            // 这一档的那一池（只读）。没进档时退回全局好友表那一条，与源码页外一致。
            var tail = inSave && _saves.WeChatLog.TryGetValue(id, out var pool) && pool.Count > 0
                ? pool[^1]
                : null;
            var talked = !inSave || tail is not null;
            var last = inSave
                ? (tail is null || string.IsNullOrWhiteSpace(tail.Text)
                    ? PhoneMessageService.PreviewOf(tail?.EffectiveKind ?? PhoneMessage.KindText, tail?.FileName)
                    : tail.Text)
                : c?.LastMessage ?? "";
            if (string.IsNullOrWhiteSpace(last)) last = "还没有聊过";
            rows.Add(new
            {
                id,
                name = ch.Profile.Name,
                avatarUrl = AssetUrl(ch.Avatar),
                last,
                time = !talked ? "" : TimeLabelOf(inSave ? tail!.At : c?.LastMessageAt ?? default),
                unread = talked && (c?.Unread ?? false),
                // 角标上的真数字（> 99 由前端收成「99+」）；unread 留着，老前端只认布尔也不破。
                unreadCount = talked ? c?.UnreadCount ?? 0 : 0,
                // 加好友时写的备注（可空）：联系人行显示，删了就没有。
                note = c?.Note ?? "",
                // friend = 在好友表里（能删）；roster = 只是这一档的角色（补在名册后面，删不掉）。
                source = c is null ? "roster" : "friend",
                removable = c is not null,
            });
            if (partnerId.Length == 0) { partnerId = id; partnerName = ch.Profile.Name; }
        }

        return new
        {
            contacts = rows,
            partner = partnerId.Length == 0 ? null : new { id = partnerId, name = partnerName },
            modeLabel = ChatModeLabel(shell),
        };
    }

    /// <summary>
    /// <c>chat.contact.add</c>：给 <see cref="WeChatService.AddContactAsync(string, string?)"/> 加一张网页的脸。
    /// 名字照角色库解析（Id / 名字 / 昵称都认）；已经加过的人只回源码那句
    /// 「「X」已经是你的微信好友了」，不覆盖、不静默成功；名字在角色库里找不到也照原话回。
    /// 备注随联系人一起落盘。加完推 <c>data.changed</c>，前端就地重读 <c>chat.contacts</c>。
    /// 没有当前档就没有微信：这时候整条应答失败，不假装加上了。
    /// </summary>
    private async Task<object?> ChatContactAddAsync(JsonElement p)
    {
        var name = OptionalText(p, "name").Trim();
        if (name.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "chat.contact.add 需要 {name}（角色名或角色 Id）。");
        if (string.IsNullOrEmpty(_saves.CurrentSaveId))
            throw new WebBridgeException("E_REJECTED", "还没有进入存档：微信只在存档内成立，先读档或加一个角色。");

        var note = OptionalText(p, "note").Trim();
        var (ok, message, added, characterId) = await _wechat.AddContactAsync(name, note.Length > 0 ? note : null);
        if (!ok) throw new WebBridgeException("E_REJECTED", message);

        Emit("data.changed", new { what = "contacts" });
        if (added) Controls.Toast.Success(message);
        else Controls.Toast.Info(message);

        var profile = (await _characters.ListAsync()).FirstOrDefault(c => c.Profile.Id == characterId)?.Profile;
        return new
        {
            id = characterId,
            name = profile?.Name ?? name,
            added,
            message,
        };
    }

    /// <summary>
    /// <c>chat.contact.remove</c>：删掉好友表里的一行（<see cref="WeChatService.RemoveAsync"/>）。
    /// 删的是「加过好友」这件事，不是这一档的角色：她还在名册里，就照 roster 那一档留着。
    /// 删不了（本来就不在好友表里）时整条应答失败，原因照原文给。
    /// </summary>
    private async Task<object?> ChatContactRemoveAsync(JsonElement p)
    {
        var id = ReadId(p, "chat.contact.remove");
        if (string.IsNullOrEmpty(_saves.CurrentSaveId))
            throw new WebBridgeException("E_REJECTED", "还没有进入存档：微信只在存档内成立，先读档或加一个角色。");

        var (ok, message) = await _wechat.RemoveAsync(id);
        if (!ok) throw new WebBridgeException("E_REJECTED", message);

        Emit("data.changed", new { what = "contacts" });
        Controls.Toast.Success(message);
        return new { id, message };
    }

    /// <summary>
    /// <c>chat.unread.summary</c>：未读的轻量总数，手机桌面 / Dock 上的 QV 角标与主界面顶栏「手机」上的小点用它。
    /// byContact 只列有未读的人，total 就是它们的和 —— 两个数同一份联系人表算出来，不会一个对一个不对。
    /// 读数仍然来自 <see cref="WeChatService.ListAsync"/>，不在这里另存一份计数：未读只有一处真相。
    /// 进档之后只算这一档有消息的人：别的档攒下的未读不该挂在当前档的角标上。
    /// 这里也是纯读：不 Boot、不 NewRun、不写盘。
    /// </summary>
    private async Task<object?> ChatUnreadSummaryAsync()
    {
        var list = await _wechat.ListAsync();
        var inSave = !string.IsNullOrEmpty(_saves.CurrentSaveId);
        var byContact = list
            .Where(c => c.UnreadCount > 0 && !string.IsNullOrEmpty(c.CharacterId))
            .Where(c => !inSave
                || _saves.WeChatLog.TryGetValue(c.CharacterId, out var pool) && pool.Count > 0)
            .Select(c => new { id = c.CharacterId, count = c.UnreadCount })
            .ToList();
        return new { total = byContact.Sum(c => c.count), byContact };
    }

    /// <summary>
    /// <c>chat.history</c>：一段会话的历史，倒着分页（<c>before</c> = 已拿到的最后一条的时间，
    /// 空 = 最新一页）。微信 / QQ 读盘上的手机消息（<see cref="PhoneMessageService.ForAsync"/>），
    /// 主界面读存档里的会话记录（<see cref="SaveManager.ChatLog"/>）。
    /// 打开会话顺手标已读 —— 与微信页进会话时同一段。
    /// </summary>
    private async Task<object?> ChatHistoryAsync(JsonElement p)
    {
        var shell = ChatShellOf(p);
        var charId = await ChatTargetOfAsync(p);
        if (charId.Length == 0)
            return new { characterId = "", messages = Array.Empty<object>(), hasMore = false, nextBefore = (string?)null };

        var limit = p.TryGetProperty("limit", out var l) && l.ValueKind == JsonValueKind.Number
            ? Math.Clamp((int)Number(l, "limit"), 1, 200)
            : 30;

        if (shell == "main")
        {
            // 主界面的会话记录本来就只有最近 80 条（AddMessage 的截断），一页给完。
            var log = _saves.ChatLog.TakeLast(80).ToList();
            var page = log.TakeLast(limit).ToList();
            var partner = await PartnerNameOfAsync(charId);
            var messages = page.Select((r, i) => (object)new
            {
                id = $"main-{log.Count - page.Count + i}",
                text = r.Text,
                mine = r.Role == "user",
                sender = r.Role == "user" ? "我" : partner,
                at = r.At.ToUniversalTime().ToString("o"),
                // 主界面会话只有文字：字段与手机那面同形，前端一套气泡渲染两边都能吃。
                kind = PhoneMessage.KindText,
                mediaUrl = "",
                thumbUrl = "",
                fileName = "",
                size = 0L,
            }).ToList();
            return new { characterId = charId, messages, hasMore = log.Count > page.Count, nextBefore = (string?)null };
        }

        await _wechat.MarkReadAsync(charId);
        // 打开会话就算读过：所有窗（主窗、手机窗）的未读角标都要跟着重读，不能只通知这一扇。
        EmitAll("chat.unread.changed", new { what = "read" });
        var all = await _phone.ForAsync(charId);
        var cursor = BeforeCursor(p);
        var pool = cursor is null ? all.ToList() : all.Where(m => m.At < cursor.Value).ToList();
        var pageRows = pool.TakeLast(limit).ToList();
        var chatPartner = await PartnerNameOfAsync(charId);
        var rows = pageRows.Select(m => (object)new
        {
            id = m.Id,
            text = m.Text,
            mine = m.IsUser,
            sender = m.IsUser
                ? (string.IsNullOrWhiteSpace(m.SenderName) ? "我" : m.SenderName)
                : (string.IsNullOrWhiteSpace(m.SenderName) ? chatPartner : m.SenderName),
            at = m.At.ToUniversalTime().ToString("o"),
            kind = m.EffectiveKind,
            mediaUrl = AssetUrl(m.MediaPath),
            thumbUrl = AssetUrl(string.IsNullOrWhiteSpace(m.ThumbPath) ? m.MediaPath : m.ThumbPath),
            fileName = m.FileName,
            size = _phone.MediaSizeOf(m.MediaPath),
        }).ToList();

        return new
        {
            characterId = charId,
            messages = rows,
            hasMore = pool.Count > pageRows.Count,
            nextBefore = pageRows.Count > 0 ? pageRows[0].At.ToUniversalTime().ToString("o") : null,
        };
    }

    /// <summary>分页游标：上一次最后一条的时间（ISO-8601）；给了却不是时间就明说，不悄悄当「最新一页」。</summary>
    private static DateTime? BeforeCursor(JsonElement p)
    {
        var text = OptionalText(p, "before");
        if (text.Length == 0) return null;
        if (DateTime.TryParse(text, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind, out var at))
            return at.ToUniversalTime();
        throw new WebBridgeException("E_BAD_PARAMS", "chat.history 的 before 要给上一次最后一条的时间（ISO-8601）。");
    }

    /// <summary>
    /// <c>chat.send</c>：真的把这句话送进聊天引擎（<see cref="Modules.AiChat.ChatEngine.Send"/>），
    /// 拿到回复再落盘。三条路各落各的盘：
    ///  · main    —— 主界面会话：写存档的 chat 段（<see cref="SaveManager.ChatLog"/>）+ Commit；
    ///  · wechat / qq —— 手机消息：<see cref="PhoneMessageService.PublishAsync"/> + 更新「最后一条」+ Commit，
    ///    并顺手同步给游戏里的女仆（与 WeChatViewModel.Send 同一段）。
    /// 引擎把「API 错误 / 超时」编码成 <c>[API错误…]</c> 这类字符串回显，那是失败不是台词：原样抛给前端。
    /// </summary>
    private async Task<object?> ChatSendAsync(JsonElement p)
    {
        var text = OptionalText(p, "text").Trim();
        if (text.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "chat.send 需要一段不为空的 {text}。");
        var shell = ChatShellOf(p);
        var charId = await ChatTargetOfAsync(p);
        if (charId.Length == 0)
            throw new WebBridgeException("E_REJECTED",
                shell == "main"
                    ? "还没有进入存档：读一份存档之后，主界面才有可以说话的人。"
                    : "这一档里没有能聊的角色：微信只在存档内成立，先读档或加一个角色。");
        // 会话要随存档落盘：没有当前档就没有地方写，这时候「发出去」只能是假的。
        if (string.IsNullOrEmpty(_saves.CurrentSaveId))
            throw new WebBridgeException("E_REJECTED", "还没有进入存档：这一轮对话没有地方落盘，先读一份存档再说话。");

        // 会话上下文照两个 ViewModel 的发送路径准备：名册（这档里还有谁）+ 表情库清单。
        try
        {
            _chat.SetRoster(_characters.RosterContext(charId, _engine.State.AllowedCharacters));
            await _stickers.EnsureLoadedAsync();
            _chat.SetStickerContext(_stickers.BuildContextForAi());
        }
        catch (Exception ex) { App.WriteLog("WebBridge.chat.send context -> " + ex.Message); }

        if (shell == "main")
        {
            var at0 = DateTime.Now;
            AddChatRecord("user", text);
            var reply = await SendToEngineAsync(charId, text);
            var (clean, _) = Services.StickerLibrary.SplitMarkers(reply);
            clean = clean.Trim();
            AddChatRecord("assistant", clean);
            await CommitChatAsync("自动存档");
            return new
            {
                characterId = charId,
                user = new { id = Guid.NewGuid().ToString("N")[..12], text, mine = true, sender = "我", at = at0.ToUniversalTime().ToString("o") },
                reply = new { id = Guid.NewGuid().ToString("N")[..12], text = clean, mine = false, sender = await PartnerNameOfAsync(charId), at = DateTime.Now.ToUniversalTime().ToString("o") },
            };
        }

        var user = await _phone.PublishAsync(charId, text, "我", isUser: true);
        var raw = await SendToEngineAsync(charId, text);
        var (shown, _) = Services.StickerLibrary.SplitMarkers(raw);
        shown = shown.Trim();
        var partner = await PartnerNameOfAsync(charId);
        var ai = await _phone.PublishAsync(charId, shown, partner, isUser: false);
        await _wechat.TouchLastMessageAsync(charId, text.Length > 20 ? text[..20] : text);
        _ = _maid.NotifyWabDialogAsync(charId, text, shown);
        await CommitChatAsync(shell == "qq" ? "QQ" : "微信");

        return new { characterId = charId, user = MessageRow(user, partner), reply = MessageRow(ai, partner) };
    }

    private object MessageRow(PhoneMessage m, string partner) => new
    {
        id = m.Id,
        text = m.Text,
        mine = m.IsUser,
        sender = m.IsUser ? (string.IsNullOrWhiteSpace(m.SenderName) ? "我" : m.SenderName) : (string.IsNullOrWhiteSpace(m.SenderName) ? partner : m.SenderName),
        at = m.At.ToUniversalTime().ToString("o"),
        kind = m.EffectiveKind,
        mediaUrl = AssetUrl(m.MediaPath),
        thumbUrl = AssetUrl(string.IsNullOrWhiteSpace(m.ThumbPath) ? m.MediaPath : m.ThumbPath),
        fileName = m.FileName,
        size = _phone.MediaSizeOf(m.MediaPath),
    };

    // ==================== 会话里的媒体（图片 / 表情 / 文件） ====================

    /// <summary>
    /// <c>game.touch</c>：主界面那三下（摸头 / 拥抱 / 亲吻）。
    /// 落的是 <see cref="Models.CharacterState.Affection"/> 的点数轨道 + 一条「值得记住」的记忆 ——
    /// 亲吻的门槛仍是旧刻度的 40（好感 40%），换算一次保持原意，不把 40 直接当 40 点。
    /// 返回的那句话给界面接在对话里；数值变化靠 <c>data.changed</c> 让读数自己刷新。
    /// </summary>
    private async Task<object?> GameTouchAsync(JsonElement p)
    {
        var kind = OptionalText(p, "kind").Trim().ToLowerInvariant();
        var (delta, reason, line, gate) = kind switch
        {
            "headpat" => (2, "摸头", "TA 被摸了摸头，害羞地笑了。", 0),
            "hug" => (3, "拥抱", "TA 轻轻抱住了你，很温暖。", 0),
            "kiss" => (5, "亲吻", "TA 踮起脚尖，在你脸颊上轻轻一吻。", 40),
            _ => throw new WebBridgeException("E_BAD_PARAMS", "game.touch 的 kind 只认 headpat / hug / kiss。"),
        };

        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) charId = _engine.State.CharacterId ?? "";
        if (charId.Length == 0) throw new WebBridgeException("E_REJECTED", "还没有进入存档：现在没有可以摸的那个人。");
        if (!_engine.Roster.TryGetValue(charId, out var ch))
            throw new WebBridgeException("E_REJECTED", "这一档里的角色不在名册上，摸不到。");

        if (gate > 0 && Helpers.AffectionScale.ToLegacy(ch.State.Affection) < gate)
        {
            var refused = "TA 脸红了，躲开了…… 好感还不够呢。";
            return new
            {
                ok = false,
                refused = true,
                kind,
                line = refused,
                affection = ch.State.Affection,
                gained = 0,
            };
        }

        var before = ch.State.Affection;
        ch.State.Affection = Helpers.AffectionScale.Clamp(before + Helpers.AffectionScale.FromLegacy(delta));
        var actual = ch.State.Affection - before;
        ch.State.LastSeen = DateTime.UtcNow;
        await _characters.UpdateAsync(ch);
        if (actual != 0)
            await _human.StoreAsync(charId, line, HumanMemoryKind.Important, Math.Clamp(0.5 + actual / 40.0, 0.5, 0.95));

        Emit("data.changed", new { what = "characters" });
        return new
        {
            ok = true,
            refused = false,
            kind,
            line,
            reason,
            affection = ch.State.Affection,
            gained = actual,
        };
    }

    /// <summary>
    /// <c>chat.attach</c>：弹系统的选图/选文件框，把选中的文件拷进 <c>assets/chat/{角色}/{yyyyMM}/</c>，
    /// 再当作一条媒体消息落盘（与 <c>chat.send</c> 同一条 <see cref="PhoneMessageService"/> 路径）。
    /// 不喂给模型：附件不是一句话，这里只负责「把它送进会话」，要不要接话由用户自己决定。
    /// 用户点掉选图框返回 <c>canceled=true</c>（那不是失败）；拷不进去、写不进去一律抛。
    /// </summary>
    private async Task<object?> ChatAttachAsync(JsonElement p)
    {
        var kind = OptionalText(p, "kind").Trim().ToLowerInvariant();
        if (kind.Length == 0) kind = PhoneMessage.KindFile;
        if (kind is not (PhoneMessage.KindImage or PhoneMessage.KindSticker or PhoneMessage.KindFile))
            throw new WebBridgeException("E_BAD_PARAMS", "chat.attach 的 kind 只认 image / sticker / file。");

        var shell = ChatShellOf(p);
        var charId = await ChatTargetOfAsync(p);
        if (charId.Length == 0)
            throw new WebBridgeException("E_REJECTED", "这一档里没有能聊的角色：微信只在存档内成立，先读档或加一个角色。");
        if (string.IsNullOrEmpty(_saves.CurrentSaveId))
            throw new WebBridgeException("E_REJECTED", "还没有进入存档：这个附件没有地方落盘，先读一份存档再发。");

        // 选图框要拿真窗口句柄，只能在 UI 线程上开；FileTypes 只给图片，文件消息不挑类型。
        var pick = await MainThread.InvokeOnMainThreadAsync(async () => await FilePicker.Default.PickAsync(
            new PickOptions
            {
                FileTypes = kind == PhoneMessage.KindFile ? null : FilePickerFileType.Images,
            }));
        if (pick is null) return new { canceled = true, id = "", kind, url = "", fileName = "", size = 0L };

        var rel = await _phone.ImportMediaAsync(charId, pick.FullPath, kind);
        if (rel is null)
            throw new WebBridgeException("E_BACKEND",
                kind == PhoneMessage.KindFile
                    ? "这个文件没能存进聊天素材夹：文件读不出来，或者已经不在原处了。"
                    : "这张图没能存进聊天素材夹：它不是图片，或者已经不在原处了。");

        var fileName = string.IsNullOrWhiteSpace(pick.FileName) ? Path.GetFileName(pick.FullPath) : pick.FileName;
        var msg = await _phone.PublishMediaAsync(charId, kind, rel, fileName, "我", isUser: true);
        await _wechat.TouchLastMessageAsync(charId, msg.Text);
        await CommitChatAsync(shell == "qq" ? "QQ" : "微信");

        return new
        {
            canceled = false,
            id = msg.Id,
            kind = msg.EffectiveKind,
            url = AssetUrl(rel),
            fileName,
            size = _phone.MediaSizeOf(rel),
        };
    }

    /// <summary>
    /// <c>chat.openMedia</c>：点文件卡片时用系统默认程序打开。只认这条会话里真有的消息 id，
    /// 路径从消息自己的 MediaPath 解析、且必须落在存储根内 —— 桥不做「按任意路径打开文件」的入口。
    /// 系统没接住（这台机器上没有默认程序）就抛，不假装打开了。
    /// </summary>
    private async Task<object?> ChatOpenMediaAsync(JsonElement p)
    {
        var id = OptionalText(p, "id").Trim();
        if (id.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "chat.openMedia 需要 {id}：要打开哪一条消息。");
        var charId = await ChatTargetOfAsync(p);
        var msg = (await _phone.ForAsync(charId)).FirstOrDefault(m => m.Id == id)
            ?? throw new WebBridgeException("E_REJECTED", "这条消息不在会话里，没有可以打开的文件。");
        var full = _phone.ResolveMediaPath(msg.MediaPath)
            ?? throw new WebBridgeException("E_REJECTED", "这条消息的文件已经不在素材夹里了（可能被清理过）。");

        var name = string.IsNullOrWhiteSpace(msg.FileName) ? Path.GetFileName(full) : msg.FileName;
        var opened = await Launcher.Default.OpenAsync(new OpenFileRequest(name, new ReadOnlyFile(full)));
        if (!opened)
            throw new WebBridgeException("E_BACKEND", "系统没有接住这个文件：这台机器上没有能打开它的默认程序。");
        return new { opened = true, path = msg.MediaPath };
    }

    // ==================== 表情包（QV 的表情面板） ====================

    /// <summary>
    /// 「我的表情包」这一个组的 Id。<c>stickers.list</c> 给的分组与 <c>stickers.import</c> 回填的 groupId 都是它。
    /// 表情库本身没有分组这个概念（一份扁平索引），这一层不凭空造组：库长什么样，面板就只有一个组。
    /// </summary>
    private const string StickerGroupId = "library";

    /// <summary>一次导入最多收几张（文件夹 / 压缩包可能整包几百张）：超出部分算 skipped，不静默吞掉。</summary>
    private const int MaxStickerImport = 500;

    /// <summary>
    /// <c>stickers.list</c>：面板要的分组 + 「最近使用」。
    /// 数据全部来自 <see cref="StickerLibrary"/> 现有那份索引（存储键 <c>stickers</c>，图片在 <c>stickers/</c>），
    /// 不另建存储；素材主机只挂存储根，所以路径落在根外或文件已经不在的表情直接跳过，不给打不开的裂图。
    /// 空库给空分组数组（不是「一个空组」），面板据此画空态。
    /// </summary>
    private async Task<object?> StickersListAsync()
    {
        await _stickers.EnsureLoadedAsync();
        await _stickers.EnsureRecentLoadedAsync();

        var items = _stickers.Items
            .Select(s => new { item = s, url = AssetUrl(_stickers.RelativePathOf(s)) })
            .Where(pair => pair.url.Length > 0 && File.Exists(pair.item.Path))
            .OrderByDescending(pair => pair.item.ImportedAt)
            .Select(pair => new { id = pair.item.Id, url = pair.url, name = pair.item.Name })
            .ToList();

        var groups = items.Count == 0
            ? Array.Empty<object>()
            : new object[] { new { id = StickerGroupId, name = "我的表情包", items } };

        return new { groups, recent = _stickers.Recent.ToArray() };
    }

    /// <summary>
    /// <c>stickers.import</c>：宿主弹选择框（kind 决定弹哪一种），图片照 <see cref="StickerLibrary.ImportAsync"/>
    /// 原来那条路入库（复制进 <c>stickers/</c>、登记、落盘），不在桥里另写一份导入逻辑。
    /// 认不出格式的、拷不进去的算 skipped；用户点掉选择框回 <c>canceled=true</c>，那不是失败。
    /// </summary>
    private async Task<object?> StickersImportAsync(JsonElement p)
    {
        var kind = OptionalText(p, "kind").Trim().ToLowerInvariant();
        if (kind.Length == 0) kind = "file";
        if (kind is not ("folder" or "file" or "zip"))
            throw new WebBridgeException("E_BAD_PARAMS", "stickers.import 的 kind 只认 folder / file / zip。");

        (List<string> Files, string? Temp)? picked;
        try
        {
            // 选择框要真窗口句柄，只能在 UI 线程上开（与 chat.attach 同理）。
            picked = await MainThread.InvokeOnMainThreadAsync(() => PickStickerSourcesAsync(kind));
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.stickers.import pick -> " + ex);
            throw new WebBridgeException("E_BACKEND", "选择框没能打开：" + ex.Message);
        }
        if (picked is null) return new { canceled = true, added = 0, skipped = 0, groupId = StickerGroupId };

        var added = 0;
        var skipped = 0;
        try
        {
            foreach (var file in picked.Value.Files)
            {
                if (!Services.StickerLibrary.IsImageFile(file)) { skipped++; continue; }
                var item = await _stickers.ImportAsync(file);
                if (item is null) skipped++;
                else added++;
            }
        }
        finally
        {
            if (picked.Value.Temp is { } temp) TryDeleteStickerTemp(temp);
        }

        return new { canceled = false, added, skipped, groupId = StickerGroupId };
    }

    /// <summary>
    /// 选择框那一半：三种 kind 收敛成「一批图片文件的路径」。压缩包解到缓存临时目录，
    /// 临时目录随结果一起交回去（导入完调用方删掉）；取消返回 null。
    /// </summary>
    private static async Task<(List<string> Files, string? Temp)?> PickStickerSourcesAsync(string kind)
    {
        if (kind == "folder")
        {
            var folder = await CommunityToolkit.Maui.Storage.FolderPicker.Default.PickAsync(CancellationToken.None);
            if (!folder.IsSuccessful || folder.Folder is null) return null;
            var files = Directory.EnumerateFiles(folder.Folder.Path, "*", SearchOption.AllDirectories)
                .Where(Services.StickerLibrary.IsImageFile)
                .Take(MaxStickerImport)
                .ToList();
            return (files, null);
        }

        if (kind == "zip")
        {
            var zip = await FilePicker.Default.PickAsync(new PickOptions
            {
                PickerTitle = "导入表情压缩包",
                FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
                {
                    { DevicePlatform.WinUI, new[] { ".zip" } },
                    { DevicePlatform.Android, new[] { "application/zip", "application/x-zip-compressed" } },
                    { DevicePlatform.iOS, new[] { "public.zip-archive" } }
                })
            });
            if (zip is null) return null;

            var temp = Path.Combine(FileSystem.CacheDirectory, "sticker-import-" + Guid.NewGuid().ToString("N")[..8]);
            try
            {
                System.IO.Compression.ZipFile.ExtractToDirectory(zip.FullPath, temp, overwriteFiles: true);
            }
            catch (Exception ex)
            {
                TryDeleteStickerTemp(temp);
                App.WriteLog("WebBridge.stickers.import unzip -> " + ex.Message);
                throw new WebBridgeException("E_BACKEND", "这个压缩包解不开：" + ex.Message);
            }
            var files = Directory.EnumerateFiles(temp, "*", SearchOption.AllDirectories)
                .Where(Services.StickerLibrary.IsImageFile)
                .Take(MaxStickerImport)
                .ToList();
            return (files, temp);
        }

        var picks = await FilePicker.Default.PickMultipleAsync(new PickOptions
        {
            PickerTitle = "导入表情包图片",
            FileTypes = new FilePickerFileType(new Dictionary<DevicePlatform, IEnumerable<string>>
            {
                { DevicePlatform.WinUI, new[] { ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp" } },
                { DevicePlatform.Android, new[] { "image/*" } },
                { DevicePlatform.iOS, new[] { "public.image" } }
            })
        });
        var list = picks?.Select(x => x.FullPath).ToList() ?? new List<string>();
        return list.Count == 0 ? null : (list, null);
    }

    /// <summary>删掉解压出来的那个临时目录；删不掉只是残留，不往上抛。</summary>
    private static void TryDeleteStickerTemp(string dir)
    {
        try { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
        catch (Exception ex) { App.WriteLog("WebBridge.stickers.import cleanup -> " + ex.Message); }
    }

    /// <summary>
    /// <c>chat.sendSticker</c>：把表情库里那一张发进这一格会话，落盘走 <c>chat.attach</c> 同一条路 ——
    /// 先按内容哈希拷进聊天素材夹（<see cref="PhoneMessageService.ImportMediaAsync"/>），再按 sticker 落一条消息
    /// （<see cref="PhoneMessageService.PublishMediaAsync"/>；Text 仍是 <c>[表情]</c> 这个标记，只认文字的老读法照旧读得懂）。
    /// 表情库只认已有的那张图，这里不复制索引、不改库。
    /// </summary>
    private async Task<object?> ChatSendStickerAsync(JsonElement p)
    {
        var id = OptionalText(p, "stickerId").Trim();
        if (id.Length == 0)
            throw new WebBridgeException("E_BAD_PARAMS", "chat.sendSticker 需要 {stickerId}：要发哪一个表情。");

        var shell = ChatShellOf(p);
        var charId = await ChatTargetOfAsync(p);
        if (charId.Length == 0)
            throw new WebBridgeException("E_REJECTED", "这一档里没有能聊的角色：微信只在存档内成立，先读档或加一个角色。");
        if (string.IsNullOrEmpty(_saves.CurrentSaveId))
            throw new WebBridgeException("E_REJECTED", "还没有进入存档：这条表情没有地方落盘，先读一份存档再发。");

        await _stickers.EnsureLoadedAsync();
        var item = _stickers.Find(id);
        if (item is null || !File.Exists(item.Path))
            throw new WebBridgeException("E_REJECTED", "表情库里没有这张表情了（可能已经删掉、或者文件搬走了）。");

        var rel = await _phone.ImportMediaAsync(charId, item.Path, PhoneMessage.KindSticker);
        if (rel is null)
            throw new WebBridgeException("E_BACKEND", "这张表情没能存进聊天素材夹：文件读不出来，或者已经不是图片了。");

        var fileName = item.Name + Path.GetExtension(item.Path);
        var msg = await _phone.PublishMediaAsync(charId, PhoneMessage.KindSticker, rel, fileName, "我", isUser: true);
        await _stickers.TouchRecentAsync(item.Id);
        await _wechat.TouchLastMessageAsync(charId, msg.Text);
        await CommitChatAsync(shell == "qq" ? "QQ" : "微信");

        return new { stickerId = item.Id, message = MessageRow(msg, await PartnerNameOfAsync(charId)) };
    }

    /// <summary>一轮模型回复；网关的失败回显（[API错误…] 等）按失败抛，不当台词回给前端。</summary>
    private async Task<string> SendToEngineAsync(string charId, string text)
    {
        string reply;
        try { reply = await _chat.Send(charId, text); }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.chat.send -> " + ex);
            throw new WebBridgeException("E_BACKEND", "这一轮没能送到她那边：" + ex.Message);
        }
        if (IsFailedReply(reply))
            throw new WebBridgeException("E_BACKEND", reply.Trim());
        return reply;
    }

    /// <summary>网关对失败的编码（与 MainGameViewModel.IsApiErrorText 同一组前缀）：这不是 AI 的台词。</summary>
    private static bool IsFailedReply(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return false;
        var t = text.TrimStart();
        return t.StartsWith("[API错误", StringComparison.Ordinal)
            || t.StartsWith("[网络连接失败", StringComparison.Ordinal)
            || t.StartsWith("[请求超时", StringComparison.Ordinal)
            || t.StartsWith("[请求排队超时", StringComparison.Ordinal);
    }

    /// <summary>把一轮对话写进存档；写不进去就抛 —— 前端不能看到一个「已发送」但盘上什么都没有。</summary>
    private async Task CommitChatAsync(string label)
    {
        if (string.IsNullOrEmpty(_saves.CurrentSaveId)) return;
        if (!await _saves.Commit(label))
            throw new WebBridgeException("E_REJECTED", "这一段对话没能写进存档：" + SaveErrorText() + "（退出后可能看不到它）");
    }

    /// <summary>主界面会话记录的落盘那一半（与 <c>MainGameViewModel.AddMessage</c> 的 chat 段同一规则：只留最近 80 条）。</summary>
    private void AddChatRecord(string role, string text)
    {
        _saves.ChatLog.Add(new ChatRecord { Role = role, Text = text, At = DateTime.Now });
        if (_saves.ChatLog.Count > 80) _saves.ChatLog.RemoveRange(0, _saves.ChatLog.Count - 80);
    }

    /// <summary>这一次要跟谁聊：请求点名的 → 存档主角 → 电话簿第一位。</summary>
    private async Task<string> ChatTargetOfAsync(JsonElement p)
    {
        var asked = OptionalText(p, "characterId");
        if (asked.Length > 0) return asked;
        if (!string.IsNullOrWhiteSpace(_engine.State.CharacterId)) return _engine.State.CharacterId;
        var contacts = await _wechat.ListAsync();
        return contacts.FirstOrDefault()?.CharacterId ?? "";
    }

    // ==================== 语音 ====================

    /// <summary>
    /// <c>voice.status</c>：这台设备现在能不能听、能不能说。
    /// 前端据此把麦克风按钮画成可点或禁用，并把「为什么不能点」原样摆出来 —— 灰着不说原因，等于假装没这功能。
    /// </summary>
    private object VoiceStatusOf()
    {
        var availability = _speech.ListenAvailability();
        return new
        {
            sttEnabled = _speech.SttEnabled,
            sttEngine = _speech.SttEngine,
            ttsEnabled = _speech.TtsEnabled,
            ttsEngine = _speech.TtsEngine,
            canListen = availability.CanListen,
            note = availability.Reason,
        };
    }

    /// <summary>
    /// <c>voice.listen</c>：开一次麦，等一句话，把识别出的文字交回来。
    /// 引擎与时限全用 <see cref="SpeechService.ListenOnceAsync"/> 那一条（与主界面语音按钮同一个 SAPI/WinRT/API 链路），
    /// 桥只负责「把结果原样回给前端」这一层，不重写识别。没听出字时 text 为空、note 说原因。
    /// </summary>
    private async Task<object?> VoiceListenAsync(JsonElement p)
    {
        var availability = _speech.ListenAvailability();
        if (!availability.CanListen)
            throw new WebBridgeException("E_UNAVAILABLE", availability.Reason);
        if (_voiceCts is not null)
            throw new WebBridgeException("E_BUSY", "上一句还在听：先说完，或者按停止。");

        var charId = await ChatTargetOfAsync(p);
        var lang = LocaleOf(_settings.Current.Lang) == "en-US" ? "en-US" : "zh-CN";
        _voiceCts = new CancellationTokenSource();
        try
        {
            var heard = await _speech.ListenOnceAsync(lang, _voiceCts.Token);
            return new { characterId = charId, text = heard.Text, note = heard.Note };
        }
        finally
        {
            _voiceCts.Dispose();
            _voiceCts = null;
        }
    }

    /// <summary><c>voice.cancel</c>：停掉正在进行的这一句。走引擎自己的 StopListening，与界面上「停止」是同一条路。</summary>
    private object VoiceCancel()
    {
        try { _voiceCts?.Cancel(); }
        catch (ObjectDisposedException) { /* 故意忽略：这一句刚好自己结束了，没什么可停的 */ }
        _speech.StopListening();
        return new { stopped = true };
    }

    /// <summary>
    /// <c>voice.speak</c>：用配置好的朗读引擎念出这段文字（TTS 只接这一处：朗读最后一条回复）。
    /// Speak 自己吞异常只为不崩界面，所以这里看 LastSpeakNote 判断是不是真读出来了；没读出来就抛，不谎报成功。
    /// </summary>
    private async Task<object?> VoiceSpeakAsync(JsonElement p)
    {
        var text = OptionalText(p, "text").Trim();
        if (text.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "voice.speak 需要一段不为空的 {text}。");
        if (!_speech.TtsEnabled) throw new WebBridgeException("E_UNAVAILABLE", "朗读已在设置里关闭（设置 → 声音与语音）。");
        var charId = OptionalText(p, "characterId");
        var lang = LocaleOf(_settings.Current.Lang) == "en-US" ? "en-US" : "zh-CN";
        await _speech.Speak(text, lang, charId.Length > 0 ? charId : null);
        if (!string.IsNullOrWhiteSpace(_speech.LastSpeakNote))
            throw new WebBridgeException("E_BACKEND", _speech.LastSpeakNote);
        return new { ok = true };
    }

    /// <summary>壳：main（主界面会话）/ wechat / qq。认不出的壳一律按微信（默认那一面）。</summary>
    private static string ChatShellOf(JsonElement p) => OptionalText(p, "shell") switch
    {
        "main" => "main",
        "qq" => "qq",
        _ => "wechat",
    };

    /// <summary>顶栏那句模式：与 <c>WeChatViewModel.RefreshMode</c> 同一条判断（真接入 / 本地陪聊）。</summary>
    private string ChatModeLabel(string shell)
    {
        var s = _settings.Current;
        var channels = _official.Channels;
        if (shell == "qq")
            return s.QqBotEnabled && channels.Length > 0 && channels[0].IsRunning
                ? "QQ 官方机器人 · 已接入" : "本地 QQ · TA 还在";
        return s.WechatEnabled && channels.Length > 1 && channels[1].IsRunning
            ? "真微信 · 已接入" : "本地微信 · TA 还在";
    }

    private async Task<string> PartnerNameOfAsync(string charId)
    {
        var all = await _characters.ListAsync();
        return all.FirstOrDefault(c => c.Profile.Id == charId)?.Profile.Name ?? "TA";
    }

    /// <summary>列表行右上角的时间（与 WeChatViewModel.RelativeTime 同一套口径）：今天给时分，昨天给「昨天」。</summary>
    private static string TimeLabelOf(DateTime at)
    {
        if (at == default) return "";
        var local = at.ToLocalTime();
        var today = DateTime.Today;
        if (local.Date == today) return local.ToString("HH:mm");
        if (local.Date == today.AddDays(-1)) return "昨天";
        return local.Year == today.Year ? local.ToString("M月d日") : local.ToString("yyyy/M/d");
    }

    /// <summary>
    /// <c>characters.subProfile</c>：主设定 × 副设定对比（<see cref="CharacterSubProfileService.Compare"/>）。
    /// 没有这个角色时如实返回 exists=false，而不是给一屏「（空）」装作读到了。
    /// </summary>
    private object? CharactersSubProfile(JsonElement p)
    {
        var service = Application.Current?.Handler?.MauiContext?.Services?
            .GetService(typeof(CharacterSubProfileService)) as CharacterSubProfileService;
        if (service is null) throw new WebBridgeException("E_BACKEND", "副设定服务没有注册到 DI，读不了对比。");
        var charId = OptionalText(p, "charId");
        var c = service.Compare(charId);
        if (c is null) return new { exists = false, charId };
        return new
        {
            exists = true,
            charId,
            name = c.MainName,
            mainPersonality = c.MainPersonality,
            mainDescription = c.MainDescription,
            subPersonality = c.SubPersonality,
            subDescription = c.SubDescription,
            tone = c.Tone,
            notes = c.Notes,
            driftCount = c.DriftCount,
            lastReason = c.LastReason,
            updatedAt = c.UpdatedAt.ToString("o"),
            history = c.History
                .OrderByDescending(h => h.At)
                .Select(h => new
                {
                    at = h.At.ToString("o"),
                    reason = h.Reason,
                    tone = h.Tone,
                    notes = h.Notes,
                })
                .ToList(),
        };
    }

    /// <summary><c>characters.subProfile.reset</c>：副设定回正到主设定的副本（副设定自己的心境、心事、留影一起清空）。</summary>
    private async Task<object?> CharactersSubProfileResetAsync(JsonElement p)
    {
        var service = Application.Current?.Handler?.MauiContext?.Services?
            .GetService(typeof(CharacterSubProfileService)) as CharacterSubProfileService;
        if (service is null) throw new WebBridgeException("E_BACKEND", "副设定服务没有注册到 DI，回正不了。");
        var charId = OptionalText(p, "charId");
        if (charId.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "characters.subProfile.reset 需要 {charId}。");
        if (!await service.ResetAsync(charId))
            throw new WebBridgeException("E_REJECTED", "没有这个角色了：副设定没有回正。");
        Emit("data.changed", new { what = "characters" });
        return new { ok = true, charId };
    }

    /// <summary><c>characters.list</c>：角色库真表。桥不搬密钥与文件路径以外的私密字段。</summary>
    private async Task<object?> CharactersListAsync()
    {
        try
        {
            var all = await _characters.ListAsync();
            return new
            {
                characters = all.Select(c => new
                {
                    id = c.Profile.Id,
                    name = c.Profile.Name,
                    nickname = c.Profile.Nickname,
                    gender = c.Profile.Gender,
                    age = c.Profile.Age,
                    catchphrase = c.Profile.Catchphrase,
                    avatar = c.Avatar,
                    avatarUrl = AssetUrl(c.Avatar),
                    spriteCount = c.SpriteMap.Count,
                    outfits = c.SpriteMap.Keys.Select(k => k.Split('/')[0]).Distinct().ToList(),
                    currentSpriteUrl = AssetUrl(CurrentSprite(c)),
                    outfit = ResolveLook(c).outfit,
                    emotion = ResolveLook(c).emotion,
                    affection = c.State.Affection,
                    trust = c.State.Trust,
                    energy = c.State.Energy,
                    security = SecurityOf(c),
                    mood = c.State.CurrentEmotion,
                }).ToList(),
            };
        }
        catch (Exception ex)
        {
            App.WriteLog("WebBridge.CharactersList -> " + ex.Message);
            return new { characters = Array.Empty<object>() };
        }
    }

    /// <summary>
    /// <c>palette.swatches</c>：两组色块，一次拿全。
    ///
    /// <c>presets</c> —— 五套预设配色（<see cref="PalettePresets"/>）。每套给 <c>id/name/note</c>
    /// 与两颗**算出来的**颜色：主色（accent）与卡面（surface）。前端不写死任何十六进制，
    /// 预览色块就用这两颗；它们与切过去之后界面上的色是同一个计算的结果
    /// （<see cref="WarmAsBefore.DesignSystem.Worlds.StyleWorldTokens.Swatches"/>）。
    ///
    /// <c>swatches</c> —— 纯色底那十颗底色，直接取 <c>DesignSystem/Theme/ColorPaletteEndfield.xaml</c>
    /// 里已经有的色阶（Cream/OffWhite/Beige/BeigeAccent…），色板只有一处定义。
    /// </summary>
    private static object PaletteSwatches()
    {
        var presets = WarmAsBefore.DesignSystem.Worlds.StyleWorldTokens
            .Swatches(WarmAsBefore.DesignSystem.Worlds.StyleWorldTokens.World)
            .Select(s => new { id = s.Id, name = s.Name, note = s.Note, accent = s.Accent, surface = s.Surface })
            .ToList();

        var picks = new (string Key, string Name)[]
        {
            ("Cream50", "奶油纸"), ("OffWhite100", "素灰"), ("BlueSoft", "晨雾蓝"), ("GreenSoft", "青瓷"),
            ("Beige100", "暖砂"), ("RedSoft", "樱雾"), ("WarmDark", "石墨"), ("ShadowLight", "幽蓝"),
            ("Beige250", "赭石"), ("BeigeAccent300", "墨绿"),
        };

        var list = new List<object>(picks.Length);
        foreach (var (key, name) in picks)
        {
            var hex = ResourceHex(key);
            if (hex is not null) list.Add(new { hex, name });
        }
        return new { presets, swatches = list };
    }

    /// <summary>把资源里的颜色读成 #RRGGBB（Color / SolidColorBrush / 字符串三种都认）。</summary>
    private static string? ResourceHex(string key)
    {
        try
        {
            if (Application.Current?.Resources.TryGetValue(key, out var value) != true) return null;
            var color = value switch
            {
                Color c => c,
                SolidColorBrush b => b.Color,
                string s when s.StartsWith('#') => Color.FromArgb(s),
                _ => Colors.Transparent,
            };
            if (color == Colors.Transparent && value is not string) return null;
            return $"#{color.Red * 255:0}{color.Green * 255:0}{color.Blue * 255:0}";
        }
        catch { return null; }
    }

    // ==================== appearance（整屏材质 + 背景）====================

    /// <summary>
    /// <c>appearance.get</c>：前端那份 <c>Appearance</c>（见 web/src/bridge/protocol.ts）。
    /// 一个字段都不新造 —— 每一项都是 <see cref="UserSettings"/> 里已经很有的东西，
    /// 所以「网页里调外观」与「原生设置页里调外观」改的是同一份存档，不会两套观感。
    /// </summary>
    // 前端要的是 { appearance }；直接给裸对象会让它以为后端没下发（走「没有可调的外观」空态）。
    private object AppearanceGet() => new { appearance = AppearanceOf(_settings.Current) };

    /// <summary>
    /// 天气场景从 <see cref="BackgroundService.CurrentScene"/> 现取，不从设置里翻旧字段：
    /// 场景是实时天气轮询解析出来的（<see cref="BackgroundService.ApplyWeatherDescription"/>），
    /// 只有这份运行时值才和原生背景层画的是同一档。
    /// </summary>
    private object AppearanceOf(UserSettings s)
    {
        var scene = _background.CurrentScene;
        return new
        {
            alpha = Math.Clamp(s.GlassTranslucency, 0, 1),
            frost = Math.Clamp(s.GlassFrost, 0, 1),
            liquid = Math.Clamp(s.GlassHeight, 0, 1),
            lightweight = s.PerformanceMode,
            reducedTransparency = s.GlassReducedTransparency,
            background = new
            {
                mode = BackgroundModeOf(s.BackgroundMode),
                solidHex = s.BackgroundSolidHex,
                pageTintHex = s.PageTintHex,
                imageLabel = string.IsNullOrWhiteSpace(s.BackgroundImagePath)
                    ? "尚未选择图片"
                    : System.IO.Path.GetFileName(s.BackgroundImagePath),
            },
            scene = new
            {
                experimental = s.ExperimentalSceneFxEnabled,
                weather = s.WeatherSceneOverlayEnabled,
                light = s.SceneLightEnabled,
                audio = s.WeatherSceneAudioEnabled,
                audioLevel = Math.Clamp(s.WeatherSceneAudioLevel, 0, 1),
                // 名字就是 WeatherSceneKind 的枚举名：前端那份 WeatherKind 与它逐字对齐。
                weatherKind = scene.Kind.ToString(),
                weatherIntensity = Math.Round(Math.Clamp(scene.Intensity, 0, 1), 3),
            },
        };
    }

    /// <summary>存档里存的是 none/image/clear（纯色/图片/透视），前端叫 solid/image/clear。</summary>
    private static string BackgroundModeOf(string? mode) => mode switch
    {
        "image" => "image",
        "clear" => "clear",
        _ => "solid",
    };

    private static string StoredBackgroundMode(string? mode) => mode switch
    {
        "image" => "image",
        "clear" => "clear",
        _ => "none",
    };

    /// <summary>params 是 <c>{ appearance }</c>；写回走与 settings.set 同一条「下发 → 落盘」。</summary>
    private async Task<object?> AppearanceSetAsync(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object
            || !p.TryGetProperty("appearance", out var a) || a.ValueKind != JsonValueKind.Object)
            throw new WebBridgeException("E_BAD_PARAMS", "appearance.set 需要 {appearance}。");

        var s = _settings.Current;

        if (a.TryGetProperty("alpha", out var alpha)) s = s with { GlassTranslucency = Math.Clamp(Number(alpha, "alpha"), 0, 1) };
        if (a.TryGetProperty("frost", out var frost)) s = s with { GlassFrost = Math.Clamp(Number(frost, "frost"), 0, 1) };
        if (a.TryGetProperty("liquid", out var liquid)) s = s with { GlassHeight = Math.Clamp(Number(liquid, "liquid"), 0, 1) };
        if (a.TryGetProperty("lightweight", out var lightweight)) s = s with { PerformanceMode = Boolean(lightweight, "lightweight") };
        if (a.TryGetProperty("reducedTransparency", out var reduced))
            s = s with { GlassReducedTransparency = Boolean(reduced, "reducedTransparency") };

        if (a.TryGetProperty("background", out var bg) && bg.ValueKind == JsonValueKind.Object)
        {
            if (bg.TryGetProperty("mode", out var mode) && mode.ValueKind == JsonValueKind.String)
                s = s with { BackgroundMode = StoredBackgroundMode(mode.GetString()) };
            if (bg.TryGetProperty("solidHex", out var solid) && solid.ValueKind == JsonValueKind.String)
                s = s with { BackgroundSolidHex = Hex(solid.GetString()) };
            if (bg.TryGetProperty("pageTintHex", out var tint) && tint.ValueKind == JsonValueKind.String)
                s = s with { PageTintHex = Hex(tint.GetString()) };
        }

        if (a.TryGetProperty("scene", out var scene) && scene.ValueKind == JsonValueKind.Object)
        {
            if (scene.TryGetProperty("experimental", out var experimental))
                s = s with { ExperimentalSceneFxEnabled = Boolean(experimental, "scene.experimental") };
            if (scene.TryGetProperty("weather", out var weather))
                s = s with { WeatherSceneOverlayEnabled = Boolean(weather, "scene.weather") };
            if (scene.TryGetProperty("light", out var light))
                s = s with { SceneLightEnabled = Boolean(light, "scene.light") };
            if (scene.TryGetProperty("audio", out var audio))
                s = s with { WeatherSceneAudioEnabled = Boolean(audio, "scene.audio") };
            if (scene.TryGetProperty("audioLevel", out var level))
                s = s with { WeatherSceneAudioLevel = Math.Clamp(Number(level, "scene.audioLevel"), 0, 1) };
        }

        await _gate.WaitAsync();
        try
        {
            _settings.Apply(s);
            await _settings.Persist();
        }
        finally
        {
            _gate.Release();
        }

        var appearance = AppearanceOf(_settings.Current);
        Emit("appearance.changed", new { appearance });
        return new { appearance };
    }

    /// <summary>颜色只收 #RRGGBB / #AARRGGBB，别的原样退回空串（不让任意字符串进存档）。</summary>
    private static string Hex(string? value)
    {
        var text = (value ?? "").Trim();
        if (text.Length is 7 or 9 && text[0] == '#' && text.Skip(1).All(Uri.IsHexDigit)) return text.ToUpperInvariant();
        return "";
    }

    /// <summary>
    /// <c>settings.patch</c>：一次改多组设置（{patch:{ "sound.bgm":0.6, "ui.chatStyle":"bubble" }}）。
    ///
    /// 设置页有很多行是就地改的；每行各开一个方法会让桥表长到没法读，
    /// 所以这里是**同一条路**：路径白名单 → 改写 UserSettings → Apply + Persist → 广播 settings.changed。
    /// 白名单之外的键一律 E_BAD_PARAMS，不猜、不写。
    /// </summary>
    private async Task<object?> SettingsPatchAsync(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object
            || !p.TryGetProperty("patch", out var patch) || patch.ValueKind != JsonValueKind.Object)
            throw new WebBridgeException("E_BAD_PARAMS", "settings.patch 需要 {patch:{...}}。");

        var s = _settings.Current;
        var langChanged = false;

        foreach (var kv in patch.EnumerateObject())
        {
            var path = kv.Name;
            var value = kv.Value;
            switch (path)
            {
                case "sound.bgm": s = s with { BgmLevel = Math.Clamp(Number(value, path), 0, 1) }; break;
                case "sound.sfx": s = s with { SfxLevel = Math.Clamp(Number(value, path), 0, 1) }; break;
                case "text.scale": s = s with { TextSpeed = Math.Clamp(Number(value, path), 0.5, 2) }; break;
                case "story.autoSave": s = s with { AutoSaveEnabled = Boolean(value, path) }; break;
                case "ui.orientation": s = s with { ScreenOrientation = Text(value, path) }; break;
                case "ui.chatStyle": s = s with { ChatStyle = Text(value, path) }; break;
                case "ui.difficulty": s = s with { GameDifficulty = Text(value, path) }; break;
                case "platform.petIdleMinutes": s = s with { PetIdleMinutes = Math.Clamp((int)Number(value, path), 0, 240) }; break;
                case "platform.preferDiscreteGpu": s = s with { PreferDiscreteGpu = Boolean(value, path) }; break;
                case "integrations.qq": s = s with { QqBotEnabled = Boolean(value, path) }; break;
                case "integrations.wechat": s = s with { WechatEnabled = Boolean(value, path) }; break;
                case "integrations.mcp": s = s with { McpEnabled = Boolean(value, path) }; break;
                case "life.notifications": s = s with { NotificationsEnabled = Boolean(value, path) }; break;
                case "life.weatherCity": s = s with { WeatherCity = Text(value, path) }; break;
                case "memory.windowDays": s = s with { MemoryWindowDays = Math.Clamp(Number(value, path), 0, 3650) }; break;
                case "ai.smartSaving": s = s with { SmartSavingEnabled = Boolean(value, path) }; break;
                case "ai.timeoutSeconds": s = s with { AiTimeoutSeconds = Math.Clamp((int)Number(value, path), 3, 600) }; break;
                case "ai.thinkMode": s = s with { ThinkMode = Services.Core.ThinkTierRuntime.NormalizeMode(Text(value, path)) }; break;
                case "ai.thinkBar": s = s with { ThinkBarEnabled = Boolean(value, path) }; break;
                case "ai.quickButtons": s = s with { QuickButtonsEnabled = Boolean(value, path) }; break;
                case "ai.thinkTierCount": s = s with { ThinkTierCount = Math.Clamp((int)Number(value, path), 1, 5) }; break;
                case "ai.thinkTierLabels": s = s with { ThinkTierLabels = Text(value, path).Trim() }; break;
                case "ai.thinkParamKey": s = s with { ThinkParamKey = Text(value, path).Trim() }; break;
                case "ai.thinkParamValues": s = s with { ThinkParamValues = Text(value, path).Trim() }; break;
                case "appearance.liquid": s = s with { LiquidEnabled = Boolean(value, path) }; break;
                case "appearance.glass": s = s with { GlassEnabled = Boolean(value, path) }; break;
                case "appearance.frost": s = s with { FrostEnabled = Boolean(value, path) }; break;
                case "pet.scale": s = s with { PetScale = Math.Clamp(Number(value, path), 0.4, 2.6) }; break;
                case "pet.fontSize": s = s with { PetFontSize = Math.Clamp((int)Number(value, path), 10, 22) }; break;
                case "pet.glow": s = s with { PetGlow = Math.Clamp(Number(value, path), 0, 1) }; break;
                case "pet.fps": s = s with { PetFps = Math.Clamp((int)Number(value, path), 10, 60) }; break;
                case "pet.fpsLock": s = s with { PetFpsLock = Boolean(value, path) }; break;
                case "pet.bubbleSpeed": s = s with { PetBubbleSpeed = Math.Clamp(Number(value, path), 0.2, 6) }; break;
                case "pet.statusBubble": s = s with { PetStatusBubble = Boolean(value, path) }; break;
                case "pet.inputBubble": s = s with { PetInputBubble = Boolean(value, path) }; break;
                case "pet.typingSound": s = s with { PetTypingSound = Boolean(value, path) }; break;
                case "pet.hoverButtons":
                {
                    // 逗号分隔的 id 列表；认不出的 id 直接丢掉，最多 6 个（源码同位限制）。
                    var wanted = Text(value, path)
                        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .Where(id => PetHoverIds.Contains(id))
                        .Distinct()
                        .Take(6)
                        .ToList();
                    s = s with { PetHoverButtons = wanted };
                    break;
                }
                case "pet.characterId": s = s with { PetCharacterId = Text(value, path).Trim() }; break;
                case "pet.doubleClick": s = s with { PetDoubleClick = Text(value, path).Trim() }; break;
                case "pet.walking": s = s with { PetWalking = Text(value, path).Trim() }; break;
                case "pet.sfx.tap":
                case "pet.sfx.typing":
                case "pet.sfx.purr":
                case "pet.sfx.speak":
                {
                    var level = Math.Clamp(Number(value, path), 0, 1);
                    var levels = new Dictionary<string, double>(s.PetSfxLevels) { [path["pet.sfx.".Length..]] = level };
                    s = s with { PetSfxLevels = levels };
                    break;
                }
                case "pet.purrSeconds": s = s with { PetPurrSeconds = Math.Clamp((int)Number(value, path), 2, 20) }; break;
                case "pet.rememberPosition": s = s with { PetRememberPosition = Boolean(value, path) }; break;
                case "pet.hideOnFullscreen": s = s with { PetHideOnFullscreen = Boolean(value, path) }; break;
                case "pet.crossScreen": s = s with { PetChromeCrossScreen = Boolean(value, path) }; break;
                case "pet.idleMinutes": s = s with { PetIdleMinutes = Math.Clamp((int)Number(value, path), 0, 240) }; break;
                case "pet.thinkMode": s = s with { PetThinkMode = Text(value, path).Trim() }; break;
                case "pet.thinkInterval": s = s with { PetThinkIntervalMinutes = Math.Clamp((int)Number(value, path), 1, 240) }; break;
                case "pet.speakReplies": s = s with { PetSpeakReplies = Boolean(value, path) }; break;
                case "pet.voice": s = s with { PetVoiceName = Text(value, path).Trim() }; break;
                case "pet.pitch": s = s with { PetVoicePitch = Math.Clamp(Number(value, path), 0.5, 2) }; break;
                case "pet.rate": s = s with { PetVoiceRate = Math.Clamp(Number(value, path), 0.5, 2) }; break;
                case "pet.respond": s = s with { PetRespondMode = Text(value, path).Trim() }; break;
                case "pet.selfConfig": s = s with { PetSelfConfig = Boolean(value, path) }; break;
                case "pet.language": s = s with { PetLanguage = Text(value, path).Trim() }; break;
                case "language.locale":
                {
                    var locale = Text(value, path);
                    if (locale is not ("zh-CN" or "en-US"))
                        throw new WebBridgeException("E_BAD_PARAMS", "language.locale 只支持 zh-CN / en-US。");
                    langChanged = !string.Equals(locale, s.Lang, StringComparison.Ordinal);
                    s = s with { Lang = locale };
                    break;
                }
                default:
                    throw new WebBridgeException("E_BAD_PARAMS", "unknown setting path: " + path);
            }
        }

        await _gate.WaitAsync();
        try
        {
            _settings.Apply(s);
            if (langChanged) LocalizationService.Current.SetCulture(s.Lang);
            await _settings.Persist();
        }
        finally
        {
            _gate.Release();
        }

        var values = SettingsValues();
        Emit("settings.changed", new { values });
        return new { values };
    }

    private static string Text(JsonElement value, string path)
        => value.ValueKind == JsonValueKind.String
            ? value.GetString() ?? ""
            : throw new WebBridgeException("E_BAD_PARAMS", path + " 需要一个字符串。");

    // ==================== palette（玻璃三档 + 轻量）====================

    /// <summary>前端那份 <c>GlassPalette</c>：三个 0..1 的滑杆值 + 轻量开关，全部来自当前设置。</summary>
    private object GlassPalette()
    {
        var s = _settings.Current;
        return new
        {
            alpha = s.GlassTranslucency,
            frost = s.GlassFrost,
            liquid = s.GlassHeight,
            lightweight = s.PerformanceMode,
        };
    }

    private static (double Alpha, double Frost, double Liquid, bool Lightweight) ReadGlass(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object)
            throw new WebBridgeException("E_BAD_PARAMS", "glass 的值必须是 {alpha, frost, liquid, lightweight}。");
        var alpha = value.TryGetProperty("alpha", out var a) ? Number(a, "glass.alpha") : 0.85;
        var frost = value.TryGetProperty("frost", out var f) ? Number(f, "glass.frost") : 0.5;
        var liquid = value.TryGetProperty("liquid", out var l) ? Number(l, "glass.liquid") : 0.4;
        var lightweight = value.TryGetProperty("lightweight", out var g) && Boolean(g, "glass.lightweight");
        return (Math.Clamp(alpha, 0, 1), Math.Clamp(frost, 0, 1), Math.Clamp(liquid, 0, 1), lightweight);
    }

    /// <summary>
    /// <c>palette.get</c>：现在用着的是哪一套预设配色（另附玻璃那一份，载入时可一次对齐）。
    /// 玻璃的写入走 <c>appearance.set</c> —— 它和「外观与主题」页其余几项本来就是同一份存档。
    /// </summary>
    private object PaletteGet() => new
    {
        palette = GlassPalette(),
        preset = PalettePresets.Resolve(_settings.Current.PalettePresetId).Id,
    };

    /// <summary>
    /// <c>palette.set { id }</c>：换一套预设配色（id 见 <c>palette.swatches</c>）。
    ///
    /// 顺序是「先换界面，再确认盘上真的写住了」：写不进去就把设置与界面一起退回原来那套，
    /// 再把原因交给前端（它回滚令牌并把这句话显示出来）—— 界面停在一套没存住的配色上，
    /// 下次启动又变回原样，那是假成功。
    ///
    /// 应答里带 <c>tokens</c>：前端拿它当场刷 <c>:root</c>，不必等下一帧的 <c>theme.tokens</c>。
    /// </summary>
    private async Task<object?> PaletteSetAsync(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object
            || !p.TryGetProperty("id", out var idEl) || idEl.ValueKind != JsonValueKind.String)
            throw new WebBridgeException("E_BAD_PARAMS", "palette.set 需要 {id}：要换的那套配色的 id。");

        var wanted = (idEl.GetString() ?? "").Trim();
        var preset = PalettePresets.All
            .FirstOrDefault(x => string.Equals(x.Id, wanted, StringComparison.OrdinalIgnoreCase))
            ?? throw new WebBridgeException("E_BAD_PARAMS", $"没有这套配色：{wanted}。");

        var before = _settings.Current;
        var changed = !string.Equals(PalettePresets.Resolve(before.PalettePresetId).Id, preset.Id, StringComparison.Ordinal);
        if (changed)
        {
            // Apply 会把整条主题链路跑一遍（种子 → Publish → 令牌）；之后 ApplyNow 立刻重发。
            // 防抖窗口是留给连续拖动滑杆的，这里必须同步拿到「重发之后」的令牌当应答。
            _settings.Apply(before with { PalettePresetId = preset.Id });
            try { await _settings.Persist(); }
            catch (Exception ex)
            {
                _settings.Apply(before);
                ThemeManager.Current?.ApplyNow();
                throw new WebBridgeException("E_BACKEND", $"这套配色没写进存档，已退回原来那套：{ex.Message}");
            }
        }
        ThemeManager.Current?.ApplyNow();

        return new
        {
            id = preset.Id,
            name = preset.Name,
            note = preset.Note,
            palette = GlassPalette(),
            tokens = Tokens(),
        };
    }

    // ==================== nav ====================

    /// <summary>
    /// <c>nav.open</c>：前端每次路由变化都会报一次，像是「我到了这个路由」。
    /// 宿主据此对齐自己的返回栈/任务栏（见 <see cref="CurrentRoute"/>），并回答 <c>{accepted:true, mode}</c>：
    ///  · <c>web</c>      —— 前端正挂在宿主上（<see cref="WebFrontendReady"/>）：路由归前端，宿主照单记下；
    ///  · <c>shell</c>    —— 宿主窗口是 Shell（原生界面形态）：真去 GoToAsync；
    ///  · <c>deferred</c> —— 两种都没有：记进 <see cref="PendingRoute"/>，路由暂时没人接。
    /// </summary>
    private object? NavOpen(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object || !p.TryGetProperty("route", out var routeEl) || routeEl.ValueKind != JsonValueKind.String)
            throw new WebBridgeException("E_BAD_PARAMS", "nav.open 需要 params.route。");

        var route = (routeEl.GetString() ?? "").Trim();
        if (route.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "nav.open 的 route 不能为空。");

        CurrentRoute = route;
        if (WebFrontendReady)
        {
            PendingRoute = null;
            return new { accepted = true, route, mode = "web" };
        }

        var shell = Shell.Current;
        if (shell is null)
        {
            PendingRoute = route;
            App.WriteLog("WebBridge.nav.open -> 无宿主导航，记下待接手路由 " + route);
            return new { accepted = false, route, mode = "deferred" };
        }

        // Shell 形态下由宿主真的带路（前端此时不在屏上，不需要再发 nav.request）。
        _ = GoToAsync(shell, route);
        return new { accepted = true, route, mode = "shell" };
    }

    private static async Task GoToAsync(Shell shell, string route)
    {
        try { await shell.GoToAsync(route); }
        catch (Exception ex) { App.WriteLog("WebBridge.GoToAsync " + route + " -> " + ex.Message); }
    }

    /// <summary>
    /// <c>nav.openMain { route }</c>：把一条路由交给**主窗口**打开 —— 手机那扇窄窗里点「QV」「角色库」
    /// 这些格子，该翻的是主窗，不是把手机自己翻走。
    ///
    /// 为什么不能用 <see cref="Emit"/>：桥是单例，一扇窗挂一条 sink，广播出去手机窗也会收到
    /// <c>nav.request</c> 并跟着跳。这里只发主窗那一条 sink，事件名与载荷仍是既有的
    /// <c>nav.request</c>，前端那条监听一行都不用改。
    ///
    /// 主窗不在，或它的前端还没上屏就回 <c>{ok:false, reason}</c>：手机页据此退回页内导航，
    /// 并在页脚说明原因 —— 点了没反应是最差的一种。
    /// </summary>
    private async Task<object?> NavOpenMainAsync(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object || !p.TryGetProperty("route", out var routeEl) || routeEl.ValueKind != JsonValueKind.String)
            throw new WebBridgeException("E_BAD_PARAMS", "nav.openMain 需要 params.route。");

        var route = (routeEl.GetString() ?? "").Trim();
        if (route.Length == 0) throw new WebBridgeException("E_BAD_PARAMS", "nav.openMain 的 route 不能为空。");

        if (_windows.MainWindow is not { Page: Views.Web.WebShellPage main } window)
        {
            // 独立进程里没有主窗：问父进程（管道），由它那一侧的主窗接手。
            if (PageWindowService.ParentPipeName() is { Length: > 0 } pipe
                && await PageWindowService.AskParentAsync(pipe, "open " + route))
            {
                App.WriteLogNow($"WebBridge.nav.openMain -> 父进程主窗接手 {route}");
                return new { ok = true, route };
            }
            App.WriteLog("WebBridge.nav.openMain -> 没有主窗口，路由退回页内导航 " + route);
            return new { ok = false, route, reason = "没有找到主窗口" };
        }
        if (!main.FrontendReady)
        {
            App.WriteLog("WebBridge.nav.openMain -> 主窗口前端还没就绪 " + route);
            return new { ok = false, route, reason = "主窗口的前端还没加载完" };
        }

        await EmitToAsync(main.Sink, "nav.request", new { route });
        PageWindowService.BringToFront(window);
        App.WriteLogNow($"WebBridge.nav.openMain -> 主窗口接手 {route}");
        return new { ok = true, route };
    }

    /// <summary>只发给一扇窗（它自己的 sink），不广播 —— 只用于「这一页归主窗」这种定向指路。</summary>
    private static async Task EmitToAsync(Func<string, Task> sink, string name, object? payload)
    {
        var envelope = new JsonObject
        {
            ["event"] = name,
            ["payload"] = payload is null ? new JsonObject() : JsonSerializer.SerializeToNode(payload),
        };
        await sink(envelope.ToJsonString());
    }

    /// <summary>最近一次没地方可跳的路由（宿主既不是 Shell、也没有前端在跑）。留给正式接线时消费。</summary>
    public string? PendingRoute { get; private set; }

    /// <summary>
    /// <c>nav.back</c>：前端自己退完页之后报一声（它已经调过 back()）。
    /// 宿主只回答 <c>{accepted:true, mode}</c>；Shell 形态下顺带退一层栈。
    /// </summary>
    private object? NavBack(JsonElement p)
    {
        var from = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("from", out var f) && f.ValueKind == JsonValueKind.String
            ? f.GetString()
            : null;

        if (WebFrontendReady)
        {
            CurrentRoute = from;
            return new { accepted = true, mode = "web" };
        }

        var shell = Shell.Current;
        if (shell is null) return new { accepted = false, mode = "deferred" };
        if (shell.Navigation.NavigationStack.Count > 1) _ = GoToAsync(shell, "..");
        return new { accepted = true, mode = "shell" };
    }

    // ==================== ui ====================

    /// <summary><c>ui.tokens</c> 的返回：<c>{ tokens, theme }</c>，与前端 <c>Requests['ui.tokens']</c> 对齐。</summary>
    private object TokensPayload() => new { tokens = Tokens(), theme = IsDark() ? "dark" : "light" };

    /// <summary><c>ui.tokens</c> 的同一份令牌。页面在主题变化时直接推给前端，省一次往返。</summary>
    public object TokensSnapshot() => Tokens();

    /// <summary>
    /// 把<strong>正在生效</strong>的设计令牌翻成前端那份词汇表（<c>--w-*</c>）。
    ///
    /// 全部取自 <see cref="Application.Current"/>.Resources 与 <see cref="MotionTokens"/>；
    /// 需要透明度的档位由同一个颜色算 alpha（rgba），不引入第二种色值。
    /// 前端自己从这几块推墨阶与玻璃（<c>lib/ink.ts</c>）：<c>--w-surface-tint</c>、<c>--w-signal</c>、
    /// <c>--w-ink-seed</c>、<c>--w-ink-signal-seed</c> 是它真正要的四个种子，其余是字阶/间距/时长。
    /// 另外三族是视觉语言的骨架：<c>--w-accent*</c>（印墨/赭）、<c>--w-status*</c>（信号/铜绿，只给读数）、
    /// <c>--w-ramp-1..6</c>（六级中性阶：1 标题 → 6 发丝线）。
    /// </summary>
    private JsonObject Tokens()
    {
        var res = Application.Current?.Resources;
        var tokens = new JsonObject();

        void Set(string name, string? value)
        {
            if (!string.IsNullOrEmpty(value)) tokens[name] = value;
        }

        string? Color(string key) => res?.TryGetValue(key, out var v) == true && v is Color c ? CssColor(c) : null;
        string? WithAlpha(string key, double alpha)
            => res?.TryGetValue(key, out var v) == true && v is Color c ? Rgba(c, alpha) : null;
        string? Length(string key) => res?.TryGetValue(key, out var v) == true ? CssLength(v) : null;
        string? FirstOfThickness(string key)
            => res?.TryGetValue(key, out var v) == true && v is Thickness t ? Px(t.Left) : null;

        // 字体：MAUI 用系统 UI 字体，这里给同一条系统栈（不是配色，也不是第二份字阶）
        const string fontStack =
            "'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', 'Noto Sans SC', system-ui, sans-serif";
        Set("--w-font-ui", fontStack);
        Set("--w-font-num", fontStack);

        // 字阶 / 间距 / 圆角 / 行高
        Set("--w-size-display", Length("WSizeDisplay"));
        Set("--w-size-title", Length("WSizeTitle"));
        Set("--w-size-subhead", Length("WSizeSubhead"));
        Set("--w-size-body", Length("WSizeBody"));
        Set("--w-size-small", Length("WSizeSmall"));
        Set("--w-size-caption", Length("WSizeCaption"));
        Set("--w-space-1", Length("WSpaceTight"));
        Set("--w-space-2", Length("WSpaceRegular"));
        Set("--w-space-3", Length("WSpaceLoose"));
        Set("--w-space-4", Length("WSpaceSection"));
        Set("--w-pad-card", FirstOfThickness("WPadCard"));
        Set("--w-pad-page", FirstOfThickness("WPageMargin"));
        Set("--w-row-h", Length("WRowHeight"));
        Set("--w-header-h", Length("WHeaderHeight"));
        Set("--w-radius-well", Length("WRadiusWell"));
        Set("--w-radius-card", Length("WRadiusCard"));
        Set("--w-radius-button", Length("WRadiusButton"));

        // 动效：时长与曲线都取 MotionTokens；设计系统只有一条曲线（Spring），两个槽位都用它
        Set("--w-dur-press", MotionTokens.TapMs + "ms");
        Set("--w-dur-state", MotionTokens.SettleMs + "ms");
        Set("--w-dur-page", MotionTokens.PageSweepMs + "ms");
        var spring = string.Create(System.Globalization.CultureInfo.InvariantCulture,
            $"cubic-bezier({MotionTokens.SpringX1}, {MotionTokens.SpringY1}, {MotionTokens.SpringX2}, {MotionTokens.SpringY2})");
        Set("--w-ease-out", spring);
        Set("--w-ease-settle", spring);

        // 色：地面 / 面 / 墨 / 印墨 / 信号 / 边界
        Set("--w-bg", Color("PageBg"));
        Set("--w-surface-tint", Color("SurfaceBg"));
        // 墨阶起点取中间档（InkMid）：前端从它往两极混出五档，起点太高会把五档压成一级。
        Set("--w-ink-seed", Color("InkMid"));
        Set("--w-ink-signal-seed", Color("AccentWarmFg"));

        // 印墨（赭）：主行动、当前项、图形笔画。它同时当填充和当墨，所以对卡面已经过 4.5。
        Set("--w-accent", Color("AccentWarm"));
        Set("--w-accent-hi", Color("PrimaryHover"));
        Set("--w-accent-lo", Color("BeigeAccent200"));
        Set("--w-accent-ink", Color("AccentWarmFg"));
        Set("--w-accent-edge", WithAlpha("AccentWarm", 0.5));
        Set("--w-accent-glow", WithAlpha("AccentWarm", 0.24));

        // 信号（铜绿）：只给状态与读数。
        Set("--w-status", Color("Signal"));
        Set("--w-status-fg", Color("SignalFg"));
        Set("--w-status-ink", Color("SignalInk"));
        Set("--w-status-edge", WithAlpha("Signal", 0.42));
        Set("--w-status-glow", WithAlpha("Signal", 0.18));
        Set("--w-status-tint", WithAlpha("Signal", 0.12));

        // 旧名 --w-signal* 一直指的是印墨（不是信号色）：页面里六十处装饰用它，改名会把它们
        // 一起染成铜绿。保留成印墨的别名，语义正确的名字是 --w-accent* 与 --w-status*。
        Set("--w-signal", Color("AccentWarm"));
        Set("--w-signal-hi", Color("PrimaryHover"));
        Set("--w-signal-lo", Color("BeigeAccent200"));
        Set("--w-signal-edge", WithAlpha("AccentWarm", 0.5));
        Set("--w-signal-glow", WithAlpha("AccentWarm", 0.24));

        // 六级中性阶：1 标题 → 6 发丝线。1–5 由 StyleWorld 的 Lock() 钉死层数，第 6 级只做结构。
        Set("--w-ramp-1", Color("WarmDark"));
        Set("--w-ramp-2", Color("SurfaceFg"));
        Set("--w-ramp-3", Color("WarmBody"));
        Set("--w-ramp-4", Color("MutedFg"));
        Set("--w-ramp-5", Color("WarmFaint"));
        Set("--w-ramp-6", Color("BorderLine"));

        Set("--w-hairline", Color("BorderLine"));
        Set("--w-edge", Color("EdgeStrong"));
        Set("--w-focus-ring", Color("Signal"));

        //  tints：都从玻璃色标 / 墨阶推透明度，不另选色
        Set("--w-tint-card", WithAlpha("GTintMid", 0.05));
        Set("--w-tint-bar", WithAlpha("GTintTop", 0.04));
        Set("--w-tint-button", WithAlpha("GTintMid", 0.08));
        Set("--w-tint-signal", WithAlpha("AccentWarm", 0.90));
        Set("--w-tint-track", WithAlpha("MutedFg", 0.16));
        Set("--w-tint-knob", WithAlpha("SurfaceFg", 0.12));
        Set("--w-tint-thumb", WithAlpha("SurfaceFg", 0.06));

        // 地面渐变的三档：面 → 页 → 井（同一套令牌的明度台阶）
        Set("--w-ground-a", Color("SurfaceBg"));
        Set("--w-ground-b", Color("PageBg"));
        Set("--w-ground-c", Color("WellBg"));
        Set("--w-ground-warm", WithAlpha("AccentWarm", 0.20));
        Set("--w-ground-warm-mid", WithAlpha("AccentWarm", 0.10));
        Set("--w-ground-warm-end", WithAlpha("AccentWarm", 0));
        Set("--w-ground-cool", WithAlpha("Signal", 0.26));
        Set("--w-ground-cool-mid", WithAlpha("Signal", 0.09));
        Set("--w-ground-cool-end", WithAlpha("Signal", 0));
        Set("--w-ground-light", WithAlpha("GEdgeHi", 0.18));
        Set("--w-ground-light-end", WithAlpha("GEdgeHi", 0));
        Set("--w-vignette", Color("OverlayDim"));

        if (!_tokensLogged)
        {
            _tokensLogged = true;
            App.WriteLogNow($"WebBridge.ui.tokens -> {tokens.Count} 个 --w-* 键: {string.Join(" ", tokens.Select(kv => kv.Key))}");
        }
        return tokens;
    }

    /// <summary>键集合只记一次日志：每次换主题都写一整行会把启动日志淹掉。</summary>
    private bool _tokensLogged;

    private static bool IsDark()
        => ThemeManager.Current?.Dark ?? Application.Current?.RequestedTheme == AppTheme.Dark;

    /// <summary>MAUI 的尺寸令牌有四种壳（double/int/Thickness/RoundRectangle），统一折成 CSS 的 px。</summary>
    private static string? CssLength(object? v) => v switch
    {
        double d when double.IsFinite(d) => Px(d),
        float f when float.IsFinite(f) => Px(f),
        int i => Px(i),
        Thickness t => $"{Px(t.Top)} {Px(t.Right)} {Px(t.Bottom)} {Px(t.Left)}",
        CornerRadius cr => Px(cr.TopLeft),
        Microsoft.Maui.Controls.Shapes.RoundRectangle rr => Px(rr.CornerRadius.TopLeft),
        _ => null,
    };

    private static string Px(double d)
        => Math.Round(d, 2).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture) + "px";

    /// <summary>Color → <c>#rrggbb</c> / <c>rgba(r, g, b, a)</c>。带 alpha 的用 rgba，否则十六进制更好读。</summary>
    private static string CssColor(Color c)
    {
        if (c.Alpha >= 0.999f)
            return $"#{ToByte(c.Red):x2}{ToByte(c.Green):x2}{ToByte(c.Blue):x2}";
        return Rgba(c, c.Alpha);
    }

    /// <summary>同一个颜色换一个 alpha：令牌里那些「同一颗色的半透明档」都这么做，不另选色值。</summary>
    private static string Rgba(Color c, double alpha)
    {
        var a = Math.Round(Math.Clamp(alpha, 0, 1), 3).ToString("0.###", System.Globalization.CultureInfo.InvariantCulture);
        return $"rgba({ToByte(c.Red)}, {ToByte(c.Green)}, {ToByte(c.Blue)}, {a})";
    }

    private static int ToByte(float channel) => (int)Math.Round(Math.Clamp(channel, 0f, 1f) * 255);

    // ==================== app ====================

    /// <summary>
    /// <c>app.info</c>（前端协议之外的补充）：它在启动时问「我在哪、我是什么版本、内核是什么」。
    /// WebView2 版本走既有的注册表探测（不启动进程、不联网）；其余平台为空串。
    /// </summary>
    /// <summary>
    /// <c>app.info</c>：应用与宿主信息，外加「现在有没有进过存档」。
    /// 后面这条决定系在存档上的东西（QQ、监测、角色状态）该不该出现在界面上 ——
    /// 没有存档就没有角色、没有状态，那些入口只是空壳。
    /// </summary>
    private object AppInfoJson()
    {
        var saveId = _engine.CurrentSaveId ?? "";
        return new
        {
            name = AppInfo.Current.Name,
            version = AppInfo.Current.VersionString,
            build = AppInfo.Current.BuildString,
            platform = DeviceInfo.Current.Platform.ToString(),
            kind = DeviceInfo.Current.Idiom.ToString(),
            webView = new
            {
                engine = OperatingSystem.IsWindows() ? "webview2"
                    : OperatingSystem.IsAndroid() ? "android-webview"
                    : "unknown",
                version = RuntimeProbe.WebView2Present() ?? "",
            },
            dev = string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WARM_WEB_URL")?.Trim())
                ? DevUrl
                : Environment.GetEnvironmentVariable("WARM_WEB_URL")!.Trim(),
            debug = IsDebugBuild,
            // 这一扇窗是什么角色：「启动自检」「她发来一条」这类提醒是给用户看的全局消息，
            // 每扇窗都弹一遍就成了同一个消息刷屏好几次（手机窗一开又弹一条「还没配置模型」）。
            // 独立进程带 --wab-standalone=<route>，那扇就是 sub，key 是它当初要打开的路由名（phone 这类）。
            window = new
            {
                role = PageWindowService.IsStandalone ? "sub" : "main",
                key = PageWindowService.StandaloneRoute() ?? "",
            },
            run = new
            {
                active = !string.IsNullOrWhiteSpace(saveId),
                saveId,
                character = "",
            },
        };
    }


    private static bool IsDebugBuild
    {
        get
        {
#if DEBUG
            return true;
#else
            return false;
#endif
        }
    }

    // ==================== 参数读取 ====================

    private static double Number(JsonElement v, string what)
        => v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out var d) && double.IsFinite(d)
            ? d
            : throw new WebBridgeException("E_BAD_PARAMS", $"{what} 必须是数字。");

    private static bool Boolean(JsonElement v, string what) => v.ValueKind switch
    {
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => throw new WebBridgeException("E_BAD_PARAMS", $"{what} 必须是布尔值。"),
    };

    /// <summary>参数里的 <c>id</c>：写盘/导出都按它找人，缺了就是 E_BAD_PARAMS（不猜最近一个）。</summary>
    private static string ReadId(JsonElement p, string method)
    {
        if (p.ValueKind != JsonValueKind.Object || !p.TryGetProperty("id", out var el)
            || el.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(el.GetString()))
            throw new WebBridgeException("E_BAD_PARAMS", method + " 需要 {id}。");
        return (el.GetString() ?? "").Trim();
    }

    /// <summary>必填字符串字段。</summary>
    private static string RequiredText(JsonElement obj, string key)
        => obj.TryGetProperty(key, out var el) ? Text(el, key) : throw new WebBridgeException("E_BAD_PARAMS", "缺少 " + key + "。");

    /// <summary>可选字符串字段：没有这个键、或给了 null，都当空串。</summary>
    private static string OptionalText(JsonElement obj, string key)
        => !obj.TryGetProperty(key, out var el) || el.ValueKind == JsonValueKind.Null ? "" : Text(el, key);

    /// <summary>可选布尔：没有这个键就是「没传」，不等于 false。</summary>
    private static bool? OptionalBool(JsonElement obj, string key)
        => !obj.TryGetProperty(key, out var el) || el.ValueKind == JsonValueKind.Null ? null : Boolean(el, key);

    /// <summary>
    /// 可空整数（工作室的「留空 = 跟随全局」就靠它）：空串 / null 是清除，
    /// 写了不是数字的东西就明说，不悄悄当成空把用户填的值抹掉。
    /// </summary>
    private static int? NullableInt(JsonElement v, string what)
    {
        var text = v.ValueKind switch
        {
            JsonValueKind.Null => "",
            JsonValueKind.Number => v.GetRawText(),
            JsonValueKind.String => (v.GetString() ?? "").Trim(),
            _ => throw new WebBridgeException("E_BAD_PARAMS", what + " 需要数字或空值。"),
        };
        if (text.Length == 0) return null;
        if (int.TryParse(text, System.Globalization.NumberStyles.Integer,
                System.Globalization.CultureInfo.InvariantCulture, out var i)) return i;
        throw new WebBridgeException("E_REJECTED", what + " 要填一个整数，留空才是「跟随全局」。");
    }

    private static double? NullableDouble(JsonElement v, string what)
    {
        var text = v.ValueKind switch
        {
            JsonValueKind.Null => "",
            JsonValueKind.Number => v.GetRawText(),
            JsonValueKind.String => (v.GetString() ?? "").Trim(),
            _ => throw new WebBridgeException("E_BAD_PARAMS", what + " 需要数字或空值。"),
        };
        if (text.Length == 0) return null;
        if (double.TryParse(text, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var d) && double.IsFinite(d)) return d;
        throw new WebBridgeException("E_REJECTED", what + " 要填一个数字，留空才是「跟随全局」。");
    }

    /// <summary>0..100 的滑杆读数折成整数并夹住（信任/精力/性欲走这条）。</summary>
    private static int Percent(JsonElement v, string what)
        => Math.Clamp((int)Math.Round(Number(v, what)), 0, 100);

    /// <summary>空白即沿用旧值：改一处别处不该被空串冲掉。</summary>
    private static string Fallback(string value, string previous) => value.Length > 0 ? value : previous;
}

/// <summary>桥方法里「这条路走不通」的专用异常：<see cref="Code"/> 原样回给前端，不打完整堆栈。</summary>
public sealed class WebBridgeException : Exception
{
    public string Code { get; }

    public WebBridgeException(string code, string message) : base(message) => Code = code;
}
