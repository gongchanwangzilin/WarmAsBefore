# Web 端复刻约定

这份文件写给「把一页 XAML 搬成 React」的人。目标只有一句话：**结构、文案、行序、尺寸逐条对齐源码，不发明任何东西。**

已经搬完、可以直接当样板的 1:1 案例：`src/pages/AppearancePage.tsx`（对应 `Views/Settings/SettingsSectionPage.xaml` 的 appearance 段）与 `src/pages/SettingsPage.tsx`。

## 一、文件与注册

- 一个路由一页，一页一个文件：`src/screens/<组>/<路由名>.tsx`，导出同名大驼峰组件，例如 `src/screens/save-chat/save.tsx` 导出 `Save`。
- 组目录下有 `index.tsx`，在里面加一行即可（键必须是路由名）：

```tsx
import { Save } from './save';

export const screens: Record<string, Screen> = {
  save: Save,
};
```

- 只改自己组里的文件。`routes.ts`、`App.tsx`、`components/kit.tsx`、`styles/kit.css` 与别的组都别碰。
- 不要 commit、不要 push、不要 `npm run build`、不要起 dev server（会踩到别人的端口）。

## 二、页面入参

```tsx
import type { ScreenProps } from '../types';

export function Save({ bridge, query, navigate, back }: ScreenProps) { ... }
```

- `bridge.request(method, params)` 只在后端已有该 method 时用；没有就用本地 `useState` 装源码里的**默认值**，并在页面上按源码的空态写。不要发明接口，也不要等后端。
- `navigate('/path')` 跳页，`back()` 返回。查询串从 `query.get('key')` 取。

## 三、通用件（`src/components/kit.tsx`）

| 件 | 对应源码 | 用途 |
| --- | --- | --- |
| `PageHeader` | `Controls/PageHeader.xaml` | 页头：返回 · 眉标/标题/副标题 · 右侧动作。`variant="bar"` 玻璃条，`variant="ground"` 无底 |
| `Card` | `Border Style=CardSolid` | 小标题 + 说明 + 内容的一张卡 |
| `Row` | 列表一行 | 标题 / 说明 / 右侧值 / `›`，`onClick` 整行可点 |
| `Sep` | `HSep` / `HSepBleed` | 发丝线，`bleed` 通到卡边 |
| `GroupLabel` | 分组小标题 | 「常驻」「全部设置」那一档 |
| `TextBtn` | `BtnText` | 只有文字的钮 |
| `Chip` | 小标签 | 「已启用」「终末地」 |
| `Stat` | 读数 | 上面一个数、下面一行名 |
| `Bar` | 占比条 | 0..1 |
| `Empty` | `Controls/EmptyState.xaml` | 两句空态：为什么空 + 怎么才不空 |
| `Grid2` | 双栏 | 宽屏两列、窄屏一列 |
| `Field` | `Entry` | 输入框；`multiline` 变多行 |
| `Select` | `Picker` | 原生下拉 |

材质与控件：`Glass`（六层玻璃）、`GlassSwitch`、`GlassSlider`、`SignalButton`（一屏一次的实心钮）、`PageShell`（滚动容器）。

## 四、硬规则

1. **不写死颜色。** 只用 `var(--w-*)` 令牌与墨阶 `var(--w-ink-display|body|label|muted|faint|on-signal)`。没有令牌可取时用 `var(--w-hairline)`、`var(--w-signal)`，不要出现 `#hex`、`rgb()`、`hsl()`。
2. **不用图标、不用 emoji、不装依赖。** 源码没有图标的地方不要加图标；有 `›`、`<`、`✦` 这类字符的就照抄字符。
3. **文案逐字照抄**，包括标点、空格、「·」分隔符与括号。切词、改写、补解释都算错。
4. **行序与层级照抄**：卡片顺序、组内行序、哪两行之间有线，源码怎么写就怎么写。
5. **空态两句**：原因 + 出路。源码里有原话就用原话。
6. **静态数据可以**，但只能用源码里的占位值（如「沈砚」「第三章 · 灯下补书」），不要编造看起来真实的假数据。
7. 数字与尺寸优先用令牌（`--w-row-h`、`--w-pad-card`、`--w-size-*`、`--w-radius-*`）；源码里明确写死的像素值（如 262px 侧栏、34px 色块、120px 滑杆）可以直接写。

## 五、版式适配（允许自己判断）

- 内容列：`<div className="screen">`（最宽 1120）或 `screen screen--narrow`（720）；铺满整窗用 `screen screen--full`。
- 源码里 `Width > 900` 的双栏、`Width <= 720` 的单列，直接用 `Grid2` 与 CSS 断点表达，不必复刻测量代码。
- 手机端（窄屏）可以重排成单列、按钮全宽，但**不得删内容**。

## 六、按钮只有两种状态

一滴「能点」的钮只有两种写法，没有第三种：

1. **有真动作**：`onClick` 走到 `bridge.request(...)` 或 `navigate(...)`，成功与否都用宿主回的原话上屏；
   不许出现「点了什么都不发生」的钮。
2. **没有后端**：不写 `onClick`（`GlassButton` / `SignalButton` 会自动画成禁用态并给说明），
   或者显式 `disabled` + 一句为什么。**不许**用本地假状态演一遍成功。

配套的一条：**加一只桥方法要一次改动三处** —— `Services/Web/WebBridge.cs` 的分发表、`web/src/bridge/protocol.ts` 的
`Requests`（有推事件就连 `ServerEvents` 一起）、`web/src/bridge/mock.ts` 的假实现。少改 mock，浏览器里那一页就是
「没有这个方法」；少改 protocol，tsc 会拦；少改 C# 分发表，宿主回 `E_UNKNOWN_METHOD`。

新增能力时，桥方法先加在 `Services/Web/WebBridge.cs` 的白名单与 `bridge/protocol.ts` 里，
再接到页面；三处（C# / protocol / mock）缺一处，`npm run check` 与 tsc 都会拦住。

## 七、读失败不许装成「没有数据」

这是全项目最硬的一条：**不许编假成功，也不许隐藏错误**。

- 桥这边读盘/读表失败，一律抛 `WebBridgeException("E_BACKEND", "……读不出来：" + ex.Message)`，
  不要 `catch` 之后回 `Array.Empty<object>()` 或 `null` —— 空表和读故障在界面上长得一模一样。
- 页面这边 `catch` 必须把 `cause.message` 摆到页面上（或用 `Note warn`），不要 `catch(() => undefined)`。
  只有「下一次点击还会重试」的预取、`nav.open`/`ui.ready` 这类宿主通知，可以静默。
- 数值没有来源就给 `null` 并显示「—」，不要拿源码出厂值（300 / 30 / 100）顶上去；
  那一栏读不出来时在旁边写明是哪一条读不出来。
- 本地假后端（`bridge/mock.ts`）也是同理：缺方法就让它报 `E_UNKNOWN_METHOD`，需要演示数据的补真形状的假数据，
  不要为了「页面好看」在组件里硬编码。

## 八、自检

```bash
cd web && npm run check
```

`check` = 结构守卫（路由 ↔ 懒加载清单 ↔ 组入口、`navigate('/x')` 目标、同名路由注册、PageShell 不许再包 `.page`）
+ `tsc --noEmit`，两项都必须 0 错误。页面写完后在 `index.tsx` 里注册，缺注册等于没写。
