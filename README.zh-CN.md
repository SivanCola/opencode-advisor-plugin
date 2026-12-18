# OpenCode Advisor 插件

[English](README.md) | [简体中文](README.zh-CN.md)

参考 [MiniMax Code 的 Advisor 机制](https://code.minimax.io/docs/code/agents/advisor) 实现的 OpenCode V2 插件：
主模型在关键节点把整段对话交给第二个模型（顾问）审阅，再根据顾问意见继续。最终结果仍由主模型交付。

包含服务端部分（工具、钩子、命令、RPC）、桌面端 GUI 设置页（实验性）、以及二者共用的 RPC 契约。

## 安装

从 npm 安装：

```sh
opencode plugin add opencode-advisor-plugin
```

从 GitHub 安装：

```sh
opencode plugin add github:SivanCola/opencode-advisor-plugin
```

本地目录安装（在 `opencode.jsonc` 中配置）：

```jsonc
{
  "plugins": [
    {
      "package": "./advisor-plugin",
      "options": {
        "model": "providerID/modelID",
        "enabled": true,
        "timeoutMs": 300000
      }
    }
  ]
}
```

`model` 也可以留空，安装后在 **Settings → Advisor** 的顾问模型选择器里选择。

## 文件位置

- 服务端插件：`index.ts`
- RPC 契约：`rpc.ts`
- 桌面端 GUI 部分：`plugin.toml` + `init.ts`
- 界面文案：`locales/en.json`、`locales/zh.json`
- 配置：`~/.config/opencode/opencode.jsonc` 的 `plugins` 数组

## 配置项（`options`）

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `model` | 无 | 顾问模型。支持 `"providerID/modelID"`、`"providerID/modelID#variant"`，或对象 `{ "providerID": "...", "modelID": "...", "variant": "..." }` |
| `enabled` | `true` | 全局开关；关闭后所有会话都不使用顾问（会话选择保留） |
| `mode` | `"tool"` | 工作模式：`"tool"` 工具咨询（默认）或 `"proactive"` 主动复盘 |
| `reviewEverySteps` | `10` | 主动复盘模式下每隔多少步助手步骤审阅一次（1–1000） |
| `timeoutMs` | `300000` | 单次咨询整体超时（5 分钟） |
| `maxTranscriptChars` | `300000` | 转发给顾问的对话文本字符预算 |
| `maxToolResultChars` | `8000` | 单条工具结果截断长度 |
| `maxReasoningChars` | `3000` | 单段推理内容截断长度 |
| `showComposerPill` | `true` | 默认是否显示会话输入框底部工具栏的顾问胶囊（可在设置页覆盖） |

## 可视化设置页面（OpenCode Desktop）

GUI 部分是实验性桌面插件（contract 1.22，`capabilities = ["server-rpc"]`），提供：

- 会话输入框底部工具栏的状态胶囊（`composer.toolbar` 槽位，位于主模型选择器旁）：显示 `顾问 · 短模型名 ⌄` / `顾问已关闭 ⌄`，字体和下拉箭头与左侧主模型选择器一致；点击在输入框上方弹出“选择顾问”浮层（`window.overlay` 槽位自绘，位置在底部输入框上方，点击外部关闭，与 OpenCode 原生模型选择器位置对齐）：顶部提示“建议选更强的模型”和搜索框（可按模型名、提供方、ID 过滤），标题栏右上角有启用/关闭当前会话顾问的开关和齿轮设置按钮，并置顶“当前顾问”分组（带当前推理强度后缀），下面按提供方分组列出 OpenCode 模型目录并滚动选择；当前项带 `✓` 高亮。选择模型会通过 RPC `updateSessionSettings` 设置当前会话的顾问模型并开启；若模型有可用推理强度，底部显示与 OpenCode 原生模型选择器一致的整行分段切换条（“默认”+各强度档位，≤4 个用宿主分段控件，档位更多时用可横向滚动的分段按钮），选择后保存 `providerID/modelID#variant`；关闭开关则关闭当前会话的顾问（只影响当前会话，不修改全局设置）；标题栏右上角有齿轮图标按钮，点击打开设置页。胶囊通过 RPC `getSessionSettings` 读取当前会话的有效状态（含 `/advisor` 会话级覆盖）；
- 设置页的 **显示输入框状态胶囊** 开关（需要点“保存”生效）；
- 设置里的 **Advisor** 页面（参考 OpenCode「偏好设置」的单列表扁平布局，去掉分组标题和多张卡片；每行左侧标题+说明、右侧控件统一右对齐）：启用顾问、工作模式、复盘间隔、顾问模型、推理强度、输入框状态胶囊、超时时间、对话文本上限、当前生效状态，以及保存 / 恢复默认 / 重新加载；
  - 顾问模型选择器使用弹出层（Popover）实现：顶部带搜索框，可按模型名、提供方或 `providerID/modelID` 过滤；选项直接读取 OpenCode 的模型目录（`Models.List()`），首项为“使用默认模型”（来自 `opencode.jsonc`）；
  - 推理强度选项读取 `/api/model` 中该模型支持的 `variants`（如 `high`、`max`），切换模型时重置为模型默认；
  - 当前生效状态与模型说明使用可读名称显示（如 `GPT-6.3 Astra · ChatGPT #high`），不再展示冗长的 `providerID/modelID` 路径；
- 命令面板项 **Advisor: Open settings**（打开设置页）；
- 设置搜索项（Advisor / Advisor model / timeout / transcript budget / mode / reasoning effort）。

首次加载需要在 **Settings → Extensions → Plugins** 里确认启用该 GUI 插件；若运行中的桌面端没有立即出现，重启 OpenCode Desktop。

界面文案跟随 OpenCode 的界面语言（通过 `I18n.T` 读取 `locales/<locale>.json`）：提供简体中文（`zh`）和英文（`en`），其他语言回退英文；切换语言时页面内容、设置页标题/描述和命令名会更新。新增语言只需在 `locales/` 放入对应 `<locale>.json`。

设置优先级（与 MiniMax Code 一致）：

1. 全局开关：设置页的“启用顾问”或 `/advisor on|off` 写入全局设置；关闭后所有会话都不使用顾问，各会话的模型/开关选择保留并在重新开启后恢复
2. 会话级选择：选择顾问里的开关/模型或无、`/advisor session on|off`、`/advisor model`、`/advisor reset`
3. 设置页面 / RPC 保存的全局设置（存于插件 storage 的 `settings`），未保存时回退到 `opencode.jsonc` 里 `plugins[].options`

RPC（`id = "advisor"`）方法：`getSettings`、`updateSettings`、`resetSettings`、`getSessionSettings`、`updateSessionSettings`。HTTP 调用示例：

```sh
opencode api post /api/rpc/advisor/getSettings -d '{"input":{}}'
```

## 工作方式

1. 注册零参数的 `advisor` 工具。
2. 在 `session` 的 `context` 钩子里注入 `<advisor>` 引导，告诉主模型何时咨询：
   动手前、卡住时、换方案前、认为任务完成时。
3. `advisor` 工具执行时：
   - 用 `session.context` 读取当前会话（用户消息、助手文本/推理、工具调用与结果、之前的顾问建议）；
   - 将完整对话序列化为 `<transcript>`；
   - 用 `experimental.generate.text` 调顾问模型（不建会话、不调用工具、不写入主历史，仅计一次独立模型请求）；
   - 只把顾问的建议作为工具结果返回主模型，不把整段转发内容塞回主上下文；
   - 超过预算时保留系统提示、第一条用户任务和最近的消息，并加省略标记。
4. 顾问不可用、超时或被用户打断时返回对应提示，主模型自行继续。

## 命令

在会话中输入：

- `/advisor`、`/advisor toggle`、`/advisor on`、`/advisor off`：切换/设置**全局**顾问开关（与 MiniMax Code 一致）
- `/advisor session on|off|status` 或 `/advisor none`：设置当前会话的顾问选择
- `/advisor model <providerID/modelID>[#variant]`：设置当前会话的顾问模型并开启该会话的顾问
- `/advisor status`：查看全局开关、会话覆盖与生效状态
- `/advisor reset`：清除当前会话覆盖，恢复跟随全局默认

每次设置的回复以 `Advisor` 为描述显示在会话中；会话选择持久化在插件 storage 的 `session/<sessionID>`。

## 工作模式（对齐 MiniMax Code）

- **工具咨询（tool，默认）**：提供 `advisor` 工具，由主模型按 `<advisor>` 引导自行调用。
- **主动复盘（proactive，Beta）**：不提供 `advisor` 工具；运行时通过 `experimental.step` 钩子每隔 `reviewEverySteps` 个助手步骤自动审阅一次，并把建议（`NO_CONCERNS` 时不打扰）注入当前步骤；在 `experimental.idle` 钩子中，如果自上次复盘后又有新的工具步骤，会在最终交付前再复盘一次，有建议时通过 `session.synthetic` 继续当前执行让主模型修订。
- 主动复盘使用 MiniMax Code `advisor-review.ts` 的评审 prompt（`NO_CONCERNS` 优先、最多 200 词、最多 6000 字符截断）、`<advisor-review>` 标签与 `REVIEW_PREAMBLE` / `FINAL_REVIEW_PREAMBLE` 引导语。

## 与原版的差异

- 工具模式下何时咨询仍由系统提示引导主模型自行决定；主动复盘模式由运行时触发。
- `generate.text` 只发送文本，因此图片不会原样传给顾问；顾问会被明确告知看不到图片。
- 按 token 预算截断未复刻，仍使用字符预算 `maxTranscriptChars`。
- prompt cache 前缀断点、内容审核和完整的流式重试策略未复刻。

## 隐私

每次咨询会把当前会话的整段对话（含用户消息、工具调用与结果、之前的顾问建议）发送给配置的顾问模型及其 provider。
插件不做敏感信息脱敏；如果会话含敏感内容，请先确认顾问模型由谁提供。

## 停用

- 临时停用所有会话：在设置页关闭 **Enable Advisor**，或在 `opencode.jsonc` 的 `options` 里设 `"enabled": false`，或删除/注释 `plugins` 中的该条目。
- 只关闭桌面设置页：在 **Settings → Extensions → Plugins** 里关掉 GUI 插件的开关，服务端部分继续工作。
- 彻底移除：删除 `~/.config/opencode/advisor-plugin` 目录并移除配置中的 `plugins` 条目。
