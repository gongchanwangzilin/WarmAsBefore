# 踩坑台账（Web 迁移 + 宿主）

这份文件只记账：每一条都对应历史里一次真实的「修 / 回退 / 假 / 坏 / 挂」，并注明现在还在不在。
状态含义：**已修**（确认修好且未退化）、**又退回去了**（修过又被后面某次重写抹掉）、**仍在**（从来没修完）、
**潜伏**（现在没爆，但触发条件已经写在代码里）、**未验证**（没证据，不敢下结论）。

「证据」一列是可复现的检查，或者当前代码里的那一行。

| # | 坑 | 出处 | 当初的修法 | 现状 | 证据 |
| --- | --- | --- | --- | --- | --- |
| 1 | 原生 `<select>` 弹出层是系统窗口，不受页面布局约束，116 条选项会甩到应用窗口外 | 2d2b967 | `kit.Select` 改自绘 `button` + `role=listbox`，下方放不下就上翻 | **又退回去了 → 本轮已修** | 修前 `grep -rn "<select" src --include=*.tsx` 命中 4 处（`pages/AppearancePage.tsx:220`、`screens/section/settingssection.tsx:601`、`screens/save-chat/qqsettings.tsx:126/153`）；修后 0 处 |
| 2 | 类名写了但 CSS 里没有规则 → 元素按原始尺寸渲染，1500px 立绘撑爆界面 | 38a1422 · 44f97d1 · 5585759 | `.mg__sprite` 用 `position:absolute; inset:0; width/height:100%; object-fit:contain`，禁用百分比高度 | 已修 | `screens/main/main.css:1539` 起；`main.tsx:438` 使用该类。脚本比对 634 个 className / 685 个 CSS 选择器 |
| 3 | 同类坑再犯：**选角色整页**的 `.mc__*` 样式被一次 main.css 重写整段删掉 | 7de2100 | —（当时没发现） | **又退回去了 → 本轮已修** | `git show 7de2100 -- web/src/screens/main/main.css \| grep -c "^-.*\.mc__"` = 27，`+` = 0；修前 `grep -n "\.mc" main.css` = 0，而 `select.tsx` 仍在用 25 个 `mc__*` 类。本轮新建 `screens/main/select.css` 并在页面里 import |
| 4 | 用了**从未存在**的按钮修饰类，主行动按钮于是没有主色 | 5d6c3dc（同类：WBorderBrush/WWelBrush 从未存在） | 改成真存在的令牌/类 | **仍在 → 本轮已修** | `m-btn--primary`（`main/setup.tsx` ×3）、`m-btn--soft`（`main/select.tsx` ×2）在 main.css 无定义 → 改为 `--accent` / 去掉修饰 |
| 5 | 用了**未定义**的间距令牌，整条 padding 静默变 0 | 5d6c3dc 同类 | — | **仍在 → 本轮已修** | `character/viewer.css:59` 写 `var(--w-space-5)`，全仓只有 `--w-step-5`（`styles/kit.css:35`）。已换 |
| 6 | 回退键两个（页头一颗 + 补位一颗）或一个都没有 | e7e70e4 · 5585759 · b70f3dc · bef8443 | `BackChip` 占位不压字；`MutationObserver` 全程重判（页面懒加载）；自绘返回加 `data-back` | 已修 | `components/BackChip.tsx:35-64`；`games/pet.tsx:27,78`、`games/map.tsx:391` 有 `data-back`；`kit.tsx:51` 的 `hd__back` 也带 |
| 7 | 全站假成功：没调用后端就说「已保存」 | 7de2100「全站假成功清理」 | 成功文案只在 `await` 真返回后写；失败把宿主那句上屏 | 已修 | 「已保存」全仓 4 处，都在 `bridge.request(...)` 之后；`settings-ai/saveRules.tsx:131-137` 有 catch 分支 |
| 8 | 宿主回裸对象、前端按 `{ appearance }` 取 → 永远判成「没下发」走空态 | e7e70e4 | C# 侧包一层 `new { appearance = ... }` | 已修 | `Services/Web/WebBridge.cs` `AppearanceGet`；`lib/useAppearance.ts:63`；`bridge/protocol.ts:182` |
| 9 | 前端事件通道还没挂好时，宿主发的事件直接丢（启动提示就是这么丢的） | 2d2b967 | 未就绪入 `Pending`，`ui.ready` 时 `FlushPending` | 已修 | `WebBridge.cs:341-347`、`:859`；前端 `main.tsx:104` 发 `ui.ready` |
| 10 | 构建产物入库（`binVerifyBuild 2/`，497 个文件） | 7de2100 | — | **本轮已修** | 497 个文件已 `git rm --cached`（工作区里的文件保留），`.gitignore` 加 `binVerifyBuild*/`；`git ls-files \| grep -c "^binVerifyBuild"` = 0 |
| 11 | 复刻期的临时脚本/冒烟产物入库 | e7e70e4 加 `.audit.js/.audit2.js`；9cbbfad 清 `web/tmp` | 从树里删掉 | **已修**（`routes_tmp.txt` 本轮删除） | `git ls-files web \| grep -v src` 现在只剩 `web/.gitignore` |
| 12 | 胶囊按钮回潮（圆角 22px / 999px 胶囊 vs 全站切角合同） | 4a1cad2「恢复原圆角（胶囊收掉）」+ DESIGN-ENTRY §5 | 按钮一律 `border-radius:0` + 右上 7px 切角 | 潜伏 | 历史 `.mc__foot .m-btn` 是 `border-radius:22px`。本轮恢复该页样式时按切角重写，没有复刻胶囊；`main.css:5-25` 现为 `clip-path` 切角 |
| 13 | 硬编码颜色（`#hex` / `rgb()`）绕过令牌 | CONVENTIONS 硬规则 1 | 只写 `var(--w-*)` 与墨阶 | 已守 | `grep -rnE "'#[0-9a-fA-F]{3,8}'" src --include=*.tsx` = 0；页面 css 里 0 处 `rgba(`，唯一一处在 `select.css` 的 `var(--w-shadow-float, …)` 兜底值里（与 `kit.css:768` 同一写法） |
| 14 | 六档字号必须与行高成对，不许出现字面行高 | kit.css 文件头合同（2c801d3 立） | 每条 `font-size` 旁边配 `--w-lh-*` | **基本已修** | 可成对的 24 处已换成 `var(--w-lh-*)`（值完全相等，无视觉变化）；剩下 18 处是 `1`（字形单行）、`0`（隐藏层）、`1.65/1.7`（长阅读段）这类刻意值，不属于六档 |
| 15 | 实现改了、注释和旧选择器没跟着改 | 2d2b967 | — | **本轮已修** | `kit.tsx` 注释已是「自绘列表，不用原生 select」；`.k-select select` 与 `.k-select i` 两条死规则已删 |
| 16 | `.picker` 在本轮之后成为死 CSS | 本轮（改掉最后两个调用方） | — | **本轮已修** | `className="picker"` 0 处；`app.css` 里 `.picker` / `.picker option` 两条规则已删 |
| 17 | `BackChip` 用 `[class*="back" i]` 判「页面自己画了回退」→ 任何含 `back` 的类名都会让它永远消失，整页没有退出口 | e7e70e4 | — | **已爆发 → 本轮已修** | 老写法确实被 `mg__backend`（超级监测页的「后端」面板，名字里的 back 是 backend）命中：那一页既没页头回退、补位键也被判成「自己有」。现收窄成白名单 `[data-back] .ph__back .bar__back .hd__back .mc__back .qw-top__act--back`（`components/BackChip.tsx:47`） |
| 18 | QV 跨档串会话、读档时顺手写盘 | 2c801d3 | 只读当前档 | 未验证 | `screens/save-chat/qvclient.tsx` 正在被别人改，不动 |
| 19 | 相机预览起停竞态、窗口隐身不停 | 38a03e9 | 显式开关 + 隐身即停 | 未验证 | 属于 C# 相机服务，本轮未读 |
| 20 | 3D 层建链原生崩溃（DXGI_ERROR_INVALID_CALL / stowed exception） | 8d4445e · 059f20d · 31f731e · 4f3cfcf | 不在尺寸事件里重入建链，改「一次机会制」；后来又停用整层 | 未验证 | 同上。要确认得跑起应用看监测页 |
| 21 | 元素级 `DragOver/Drop` 收不到资源管理器拖入，必须走 HWND 级消息 | 7ca72ec · 7df9352 | 换 `WM_DROPFILES` | 已修 | `grep -rl WM_DROPFILES --include=*.cs` → `App.xaml.cs` |
| 22 | XAML 里写了从未存在的画笔令牌（WBorderBrush / WWelBrush） | 5d6c3dc | 换成真令牌 | 已修 | 全仓 `grep WBorderBrush\|WWelBrush` = 0 命中 |
| 23 | 宣传片/媒体文件被提交进仓库 | 340d011 · eaedd2f · e5a3766 · ee0c0d1 | 移出仓库 + `.gitignore` | 已修 | `git ls-files \| grep -iE "\.(mp4\|mov\|webm\|wav\|mp3)$"` = 0；`.gitignore:409` 有 `*.mp4` |
| 24 | `web/dist` 被打进仓库 | aa08bc0 前后 | `.gitignore` 排除 | 已修 | `git ls-files web/dist` = 0；`.gitignore:370,400` |
| 25 | 空 `catch` 把异常吞掉、`console.log` 残留 | c09ad38（263 处空 catch 归类，13 处补日志，插件钩子改 fail-closed） | 分类 + 补日志 + fail-closed | 已修 | `grep -rn "catch {}\|catch (..) {}"` = 0；`console.(log\|debug)` = 0 |

| 26 | 每页两层 `.page` 嵌套滚动容器（`PageDeck` 包一层、`PageShell` 又包一层） | 复刻期 | — | **本轮已修** | 修前 `scrollprobe` 在 `/shop` 量到 `chain: [page 807/807, page 4139/807]`，两层都是 `overflow-y:auto`；`PageShell` 改为只交出 children 后是 `chain: [page 4139/807]` |
| 27 | `/appearance` 是死路由：`App.tsx` 有渲染分支，`routes.ts` 没这条路由；同时「外观与主题」有两份实现（`pages/AppearancePage.tsx` 502 行 vs `screens/section/settingssection.tsx`） | 复刻期 | — | **本轮已修** | 修前 `#/appearance` 落到标题页（title=温暖如初）。现在 `LEGACY` 把它接到 `/settingssection?key=appearance`；配色预设抽成 `components/PresetCard.tsx` 挂到分类页（修前分类页没有「配色」卡，修后 `.preset` 五颗）；重复页删除，tsc 0 错误 |
| 28 | 认不出的地址被 `matchRoute` 静默换成标题页：写错链接 / 宿主推来旧路由名，看起来像「自己点错了」 | 复刻期 | — | **本轮已修** | `routes.ts` 返回 `NOT_FOUND`，`pages/NotFoundPage.tsx` 明说找不到 + 回标题。`#/nope` 实测 title=「这一页不存在」 |
| 29 | 60+ 颗钮没有 `onClick` 却照样有悬停/按下反馈，点了什么都不发生（购买、导入存档、导出数据包、试听…） | 复刻期 | — | **本轮已修（呈现层）** | `GlassButton`/`SignalButton` 无处理器时自动 `disabled` + `aria-disabled` + `title="这一项还没接到后端，先不可用"`，视觉 0.45。实测存档页「导入存档」`{disabled:true, opacity:"0.45"}`。**仍欠**：逐个接后端方法（见交付说明） |
| 30 | `AppShell.xaml.cs` 把 `newcharacter` 注册了两次 | 复刻期 | — | **本轮已修** | `grep -oE 'RegisterRoute\("…' \| uniq -d` 修前 1 条，修后 0 条。MAUI 同名注册会抛「already registered」，启动即挂 |
| 31 | 标题页页脚「桌宠设置」「退出游戏」两颗钮没有处理器 | 复刻期 | — | **本轮已修** | 桌宠设置 → `/petsettings`（实测 hash 到位）；退出游戏 → 新桥方法 `app.quit`（`WebBridge.AppQuit`，退不掉时页面留原话，不假装退过） |
| 32 | 桌宠整页：点角色就退出（源码里单击是「嘀咕一句」），且页面上有两个回退目标 | 复刻期 | — | **本轮已修** | `screens/games/pet.tsx`：立绘区不再是按钮、不带 `data-back`，退出口只剩左下那颗；`data-back` 从 2 处降到 1 处 |
| 33 | 结构问题只靠人眼，三张表（routes / manifest / 组入口）漏一行就白屏，且 tsc 永远 0 错误 | 本轮 | 新增 `scripts/check-structure.mjs` + `npm run check` | **新增守卫** | 检查：路由↔清单↔组入口对齐、`navigate('/x')` 目标存在、同名路由注册、`PageShell` 不得再包 `.page`。负例验证：临时加一条没有清单的路由 → 退出码 1 并指出 `manifest.ts` 那一行 |

| 34 | 商店整页是静态复刻：商品硬编码、买卖只在本地 `Inert`，钱包永远是 0 | 复刻期 | — | **本轮已接真后端** | 新增 `shop.catalog / buy / gift / use / generate / sync`，页面改为读 ShopService；实测货架 5 条（mock）、钱包有数、送礼/使用在没买过时禁用。顺手修了 ShopService 读盘后没把已购数量补进种子货架（重开应用后每件都显示没买过） |
| 35 | 云存档页只有门禁卡，没有列表、没有取回 | 复刻期 | — | **本轮已接真后端** | 新增 `cloud.list / pull / sync`；页面列出「本机 / 其他设备」两段，取回失败把宿主原话上屏；`立即同步`、`测试连接` 也接上了 |
| 36 | 存档页「导入存档 / 备份全部」是禁用的摆设 | 复刻期 | — | **本轮已接真后端** | 新增 `import.zip`（SmartImporter 按内容判断角色/存档/插件/素材）与 `save.backup`（目录选择 + SaveManager.Backup）；取消选择不算失败 |
| 37 | 游戏内菜单「本局设定」是禁用行，Web 端根本没有这一页 | 复刻期 | — | **本轮已实现** | 新增 `run.settings.get / update`（改世界绑定与人设，重整理人设记忆并落盘）；`/newrun?edit=1` 走 `EditRun`，菜单那一行指向它。没进局时明说「还没有进入任何一局」 |
| 38 | 桌宠设置三颗「试听」全是死钮 | 复刻期 | — | **本轮已接真后端** | 新增 `pet.sfx` → `PetService.PlayPetSfx`，三个试听分别播 tap / typing；走的是桌宠自己的音量与素材解析 |
| 39 | 赞助页与 B 站主页打不开（外链没有通道） | 复刻期 | — | **本轮已接真后端** | 新增 `app.openUrl`（只收 http/https），两处外链接到系统浏览器，打不开就把原因留在页上 |
| 40 | 手机上开关 46×27、返回 41×25，低于 44 落点 | 复刻期 | — | **本轮已修** | `app.css` 增加 `@media (pointer: coarse)`：开关用 `::after` 向外扩 9px（视觉尺寸不变）、返回/文字钮最小高度 44。实测 coarse=true、开关上方 7px 的取点命中开关、返回高 44 |
| 41 | 记忆 / 展示案 / 关系网 / 素材库 / 用量这些整页都是「静态复刻」：数字与列表是照源码抄死的占位，后端就在旁边却没人接 | 复刻期 | — | **本轮已接真后端** | 记忆：`memory.list/add/core/forget/heal/search/chain` + `memory.tag.add|remove`；展示案：`showcases.*`；关系网：`memory.graph*`（节点、边、分片坐标由 `RelationLayout.BuildMesh` 摊好）；素材库：`materials.*`；用量：`usage.stats|price.set|export`。逐页在无头 Edge 里看过渲染（记忆 3 条、展示案 1 案 2 步、关系网 7 点 6 边 2 片、用量 64 次 282.9k tok） |
| 42 | 假后端（mock）缺方法时，页面拿到的是一句「没有这个方法」，看起来和「后端还没做」一样 | 复刻期 | — | **本轮已补齐** | 补了 `characters.list` / `showcases.list` / `memory.tags` / `characters.subProfile` / `materials.*` / `usage.*` / `novels.*`。**规矩**：新增桥方法必须同时改 `WebBridge.cs` 白名单、`protocol.ts` 的 `Requests`、`mock.ts` —— 少一处，浏览器里就是空页或一句报错 |
| 43 | 一页里 `Promise.all` 并发读两条互不依赖的表，其中一条失败就把另一条也吞掉（记忆页的标签读不出来，条目跟着空白） | 本轮 | — | **本轮已修** | 记忆管理改成 `Promise.allSettled`，标签与条目各上各的屏 |
| 44 | C# 匿名对象里写 `params = …` 直接编译不过：`params` 是关键字 | 本轮 | — | **本轮已修** | 关系网响应里改用 `@params = …`（JSON 里仍是 `params`）。这类错只有 `dotnet build` 拦得住，tsc 一片绿 |
| 45 | 主界面聊天里「文件 / 表情」两颗钮点不动，而 Web 端主聊天是纯文本的，附件根本没有渲染位 | 复刻期 | — | **本轮已修** | 摘掉这两颗（手机端已有真附件通道 `chat.attach`）；摸头 / 抱抱 / 亲吻接上 `game.touch`，好感点数与一条「值得记住」都真落盘 |
| 46 | 形象包整页是静态复刻：包列表、合成图、绑定都是画出来的，zip 导入与动作导入没有入口 | 复刻期 | — | **本轮已接真后端** | `figures.list|preview|import|delete|bind|unbind|motion.importFrames|motion.importVideo|generate`；渲染缓存在包目录 `.cache/`，转成 `assets/figures/…` 相对路径挂到 `wab.assets`。浏览器实测：选择角色显示「绑着 figure_maid」、包卡片与帧数都在 |
| 47 | 创建地图十颗钮全是 Inert：检索、取片、导入、背景、Key、JSON 一条都没接 | 复刻期 | — | **本轮已接真后端** | `map.search|build|adopt|importJson|exportJson|background.fill|amapKey.set`；取片数完才允许导入，导入走 `AdoptAsync`（会覆盖当前图，界面上写明） |
| 48 | 取景页三颗钮（导入照片 / 打开取景包 / 导出取景包）与「记上这组绑定」全点不动 | 复刻期 | — | **本轮已接真后端** | `map.photos.list|import|bind|remove` + `map.captures.export|import`；街道绑定用 `MapEdge.RoadName`（不是 `Road`，那是路种），跨层错绑由 `ValidatePhotoBinding` 拦下并原话上屏 |
| 49 | 流程图整页规则是本地数组：新建/改名/启停/删除都只在这个页面，试跑没有方法 | 复刻期 | — | **本轮已接真后端** | `flows.list|run|save|delete`；试跑走 `FlowService.RunRuleAsync`（与游戏内触发同一条路）。心理状况 `mental.list|set|remove`、桌宠 `pet.studio.state|generate|cancel` 也一起接上 |
| 50 | 读接口失败被当成「没有数据」：`catch` 里回空表或 `return null`，界面于是显示「你还没有存档 / 还没有厂商 / 附近没别的地方」，用户分不清是空还是坏 | 复刻期 | — | **本轮已修** | C# 侧 8 处（`plugins.list`、`worldbook.list`、`memory.tags`、`showcases.list`、`novels.list`、`saves.list`、`save.summary`、`memory.graph` 的空表分支）改成抛 `E_BACKEND` + 宿主原话；web 侧 10 处静默 `catch(() => undefined)` 改成把原因上屏（配色、模型列表、记忆页、心理状况、世界书、平行宇宙、桌宠试听、地图页现状、名册、存档列表） |
| 51 | 主界面读失败时回落到源码出厂值（好感 300 / 信任 30 / 精力 100 / 余额 ¤ 1000），看起来像真数据 | 复刻期 | — | **本轮已修** | `useLive` 的数值改成 `number \| null`，读不出来这一栏显示「—」，舞台下写明是哪一条读不出来；余额改读 `shop.catalog`。`map.travel` 也改成走完再回话，半路失败不再只写日志 |
| 52 | 存档里 `SaveSlot.Character` 存的是 `State.CharacterId`（不是名字），列表却直接印这个字段，页面上出现 `demo · 书房` | 复刻期 | — | **本轮已修** | 存档页与主界面都改成 id → 名册里取真名/头像（老档落名字的也认）；名册的「在 N 份存档里」也按 id 数，存档表读不到时显示「—」并说明，不再算成 0 |
| 53 | 桌宠设置整页只改本地 state：顶上写着「改了立刻生效」，实际一个字节都没写进设置；`settings.patch` 白名单里没有任何 `pet.*` | 复刻期 | — | **本轮已修** | `settings.get` 增加 `pet` 整段，白名单补 22 条 `pet.*`（体型 / 字号 / 发光 / 帧率 / 气泡 / 悬停键 / 绑角色 / 音效 / 呼救时长 / 语言 / 主动思考…），新增 `pet.anchor`（get/capture/clear，坐标取自分层窗口，贴不上桌面回原话）。页面改为先读回真值再逐行写回，写失败的原话上屏 |
| 54 | AI 厂商管理只能看不能动：「＋ 添加厂商」提示「还没有接通写入」，启停开关全是 `disabled`，而宿主 `UserSettings.AiProviders` 里厂商、密钥、模型都在 | 复刻期 | — | **本轮已接真后端** | 新增 `ai.provider.add / toggle / remove`（写设置并落盘，同端点不重复接，密钥只报枚数）；`ai.providers` 补 `id`。页面能真接一家、停一家、删一家（删前确认） |
| 55 | 立绘标定页摆着一句永远转不完的「素材尺寸：读取中…」，看起来像在加载，其实这一页根本没有后端 | 复刻期 | — | **本轮已修** | 改成「宿主还没有给（这一页还没接素材与标定接口）」，并在三颗写按钮下写明标定还没桥方法 |
| 56 | 导入聊天记录整页写着「解析还没接通」，可宿主里 `ChatLogImportService` 的解析、暂存、写进新档三步都在 | 复刻期 | — | **本轮已接真后端** | 新增 `chatimport.preview`（选文件 pick:true 或粘贴 text，解析后暂存）与 `save.new` 的 `importChat`（开局那一刻才写记忆/关系网/初始好感信任，因为新档号要等开局分配）；页面能列出每份记录的格式与句数、发言者与初始读数。浏览器实测：粘三行读出「3 句 · 晚晚 2 / 我 1」 |
| 57 | 世界书整页的「新建 / 编辑 / 删除」只改页内数组：提示自己写着「宿主还没有保存世界书的方法」，刷新就回到盘上那一版 | 复刻期 | — | **本轮已接真后端** | `worldbook.get / save / remove`（整份写回盘、角色表整份替换）+ `worldbook.generate / polish`（AI 造与润色都落盘）。浏览器实测：改名保存后列表立刻是「雨夜旧城·改」，刷新仍从 `worldbook.list` 读回 |
| 58 | 场景工坊整页是本地数组：条目的增删改名、模式、引用地图、变换规则、切换场景全在页内 | 复刻期 | — | **本轮已接真后端** | `scenelib.list` 读 `SceneDirector.Library`；`entry.add/rename/remove`、`mode.add/rename/remove`、`mode.set`（灯光三档 + 时间区间）、`mapScene`、`rules`、`apply`（真的切画面/灯光/音乐，门控只作提醒）全部 `SaveAsync` 落盘。浏览器实测：新建「测试场景」列表多一条、点应用回「切到了「测试场景」」。模式背景与 BGM 也从素材库挑（`scenelib.mode.set` 收 `backgroundId / bgmId`，背景按素材相对路径解析成绝对路径，BGM 存素材 id），空串分别是「沿用条目背景」「不改音乐」 |
| 59 | 模型部署向导的「开始部署」只提示「这一层没有接上下载与解压服务」，「取消」是禁用态 | 复刻期 | — | **本轮已接真后端** | `model.list / deploy / deploy.cancel / remove`；下载 → 校验 → 解压 → 登记全在 `ModelDeploymentService`，进度按 `model.deploy.progress` 事件上屏，「取消」拔的是那一次的 CancellationToken。**未验证**：真下载一次（要有模型地址与网） |
| 60 | 点名页只把名册摆出来，没有勾选、没有位置、没有「确定点名」 | 复刻期 | — | **本轮已接真后端** | `characters.forceCast`：按勾选给每个人定初始位置并落盘、加进微信好友，第一位跳 `/newrun?character=`。浏览器实测勾一个点确定后落到新开一局页 |
| 61 | QV 客户端右上那颗电源键写着「退出账号要接登录桥」且禁用：这一页其实没有账号概念 | 复刻期 | — | **本轮已接真后端** | `realchat.status / test / apply`；电源键改成「退出官方通道」（停 `integrations.qq|wechat` 并 `realchat.apply`），没接通道时禁用并在悬停里说明「这一页收发的是应用自己的会话，不是真的 QQ / 微信」 |
| 62 | 小游戏整盘棋是本地画的：石头、胜负、AI 全在前端，「嘲讽 / 投降」禁用，聊天回一句「这里还没有接上 AI」 | 复刻期 | — | **本轮已接真后端** | `game.start / move / taunt / concede / chat` 直连 `MiniGameEngine`：棋盘、落子、AI 应手、胜负与记谱都在宿主。浏览器实测点 (8,8) 后棋盘多一颗子。**未验证**：真模型的嘲讽与聊天（要配模型） |

| 63 | 角色工作室的两块「好感积分」输入框绑在**不存在的属性**上（`AffectionPoints` / `InitAffectionPoints`）：敲进去的字既不回填也不保存，而共享角色的好感滑杆量程还是 0–100，读进来的 `State.Affection` 却是 0–1000 点数 —— 存档里 500 点一开这一页就被滑杆夹成 100，按「保存」就真写回 100，是**静默掉数据** | 复刻期 | — | **本轮已修** | XamlC `XC0045` 是唯一线索（`AffectionPoints` not found on `CharacterStudioViewModel`）。滑杆改成 0–1000 并把右侧读数换成已有的 `AffectionPointsText`（`Lv.n · p/1000`），两处死输入框删掉（同一个数不再有两个控件）。注意：`Init*` 那一组仍是 0–100 旧刻度，`SaveManager` 建档时走 `AffectionScale.Migrate` 换算，别把它也改成点数 |

| 64 | 平行宇宙（小说转 Gala）导进来只能看：分支、关键事件、角色名都落盘了，却没有任何地方能走进去 —— 页面上打字发出去「宿主那边没有人接」，所谓可选的分支一次都没被读过 | 复刻期 | — | **本轮已补** | 新增宿主机本地演出 `Modules/NovelImport/NovelPlaybook.cs`（纯函数，不碰模型）+ 三条桥方法 `novels.play / novels.answer / novels.character`：把 `PlotBranch` 排成一节节剧本，回答可以点选项也可以自己打字（二元组相似度 ≥0.34 才算命中，不命中就列可选的路，不编剧情）；导入时把原文复制到 `novels/<id>.txt`，`novels.character` 按句子扫原文抽「出场句子 / 同场关系 / 相关事件与分支」。自测 `dotnet run --project tools/novelplay_selftest` 25/25；无头 Edge 实测：点选项进第 2 节、打字「这六年你过得怎么样」本地命中「问她这六年过得怎么样」、末节再点回「已经走到最后一节」 |

## 统计

- 共 **64** 条。已修/已守 **58** 条，其中本轮修掉 **42** 条（#10 #11 #14 #15 #16 #17 #26–#62 里除 #30 以外的全部）。
- **仍未完成 0** 条机械项；**潜伏 1** 条（#12 胶囊回潮），**未验证 3** 条（#18 #19 #20，要跑应用才敢下结论）。
- 可复现的机械检查：`npm run check`（结构守卫，见 #33）已覆盖 #26 #28 #29 的成因与 #30；
  其余三条仍靠手跑：
  `grep -rn "<select" web/src --include=*.tsx`、`grep -rnE "#[0-9a-fA-F]{3,8}(')" web/src --include=*.tsx`、
  `git ls-files | grep -c "^binVerifyBuild"`、以及「className 有、CSS 无」的集合比对（#2/#3 的成因）。

## 最危险的三条

1. **#2/#3 类丢样式。** 它无声：页面照样渲染、tsc 照样 0 错误，只是元素全裸。7de2100 一次重写就删掉了整页 25 个类而没人发现，说明「重写 css」是这类坑的高发动作。守门办法只有集合比对，不是人眼。
2. **#1 原生控件。** 只要有人新写一行 `<select>`，默认体验就退到系统弹出层；心理状况那 116 条已经证明它在 WebView2 里会跑到窗口外。本轮清到 0，但没有机制阻止下一次。
3. **#10 构建产物入库。** 497 个文件已经在树里，此后每次 `git status` 都被淹，且 `.gitignore` 现在挡不住它。它还会持续污染 diff 与仓库体积，越晚越好清理。
