# OpenCode Advisor Plugin

[English](README.md) | [简体中文](README.zh-CN.md)

An OpenCode V2 plugin modeled after [MiniMax Code's Advisor](https://code.minimax.io/docs/code/agents/advisor):
at key moments the main model hands the whole conversation to a second reviewer model and continues with its advice. The main model still delivers the final result.

It includes a server part (tool, hooks, command, RPC), an experimental desktop GUI settings page, and the shared RPC contract.

## Install

From npm:

```sh
opencode plugin add opencode-advisor-plugin
```

From GitHub:

```sh
opencode plugin add github:SivanCola/opencode-advisor-plugin
```

From a local directory (configure in `opencode.jsonc`):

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

`model` can also be left empty; after installing, pick one in the advisor model selector under **Settings → Advisor**.

## Files

- Server part: `index.ts`
- RPC contract: `rpc.ts`
- Desktop GUI part: `plugin.toml` + `init.ts`
- UI strings: `locales/en.json`, `locales/zh.json`
- Configuration: the `plugins` array in `~/.config/opencode/opencode.jsonc`

## Options

| Option | Default | Description |
| --- | --- | --- |
| `model` | none | Advisor model. Supports `"providerID/modelID"`, `"providerID/modelID#variant"`, or an object `{ "providerID": "...", "modelID": "...", "variant": "..." }` |
| `enabled` | `true` | Global switch. When off, no session uses the advisor; per-session choices are kept and restored when it is turned back on |
| `mode` | `"tool"` | Working mode: `"tool"` (default) or `"proactive"` |
| `reviewEverySteps` | `10` | In proactive mode, review every N assistant steps (1–1000) |
| `timeoutMs` | `300000` | Whole-call timeout in milliseconds (5 minutes) |
| `maxTranscriptChars` | `300000` | Character budget for the conversation text forwarded to the advisor |
| `maxToolResultChars` | `8000` | Clip length for one tool result |
| `maxReasoningChars` | `3000` | Clip length for one reasoning block |
| `showComposerPill` | `true` | Whether to show the advisor pill in the composer toolbar by default (overridable in settings) |

## Desktop GUI (OpenCode Desktop)

The GUI part is an experimental desktop plugin (contract 1.22, `capabilities = ["server-rpc"]`). It provides:

- A status pill in the session composer's bottom toolbar (`composer.toolbar` slot, next to the main model selector): shows `Advisor · short model name ⌄` / `Advisor off ⌄`, using the same font and chevron as the main model selector. Clicking it opens a "Choose advisor" overlay above the composer (`window.overlay` slot, positioned like OpenCode's native model picker, closes on outside click): header hint "A stronger model is recommended" and a search box (filters by model name, provider, or ID); the top-right corner has a switch to enable/disable the advisor for the current session and a gear settings button; a pinned "Current advisor" group (with its reasoning effort suffix) is followed by the OpenCode model catalog grouped by provider in a scrollable list, with a `✓` highlight on the current item. Selecting a model sets and enables the session's advisor model through the `updateSessionSettings` RPC. If the model exposes reasoning efforts, a full-width segmented bar matching OpenCode's native picker appears at the bottom ("Default" plus each effort; up to 4 uses the host segmented control, more uses a horizontally scrollable segmented row); selecting one saves `providerID/modelID#variant`. Choosing none turns off the advisor for this session only. The gear button in the top-right corner opens the settings page. The pill reads the session's effective state through `getSessionSettings` (including per-session `/advisor` overrides).
- A **Show composer pill** toggle in the settings page (takes effect after **Save**).
- An **Advisor** page under Settings with a flat single-list layout modeled after OpenCode's Preferences page (no section headings or multiple cards; title and description on the left, controls right-aligned in one column): Enable Advisor, Working mode, Review interval, Advisor model, Reasoning effort, Composer status pill, Timeout, Transcript limit, Current effective state, and Save / Reset to defaults / Reload.
  - The advisor model picker is a popover with a top search box (filter by model name, provider, or `providerID/modelID`), reading OpenCode's model catalog (`Models.List()`); the first option is "Use default model" from `opencode.jsonc`.
  - Reasoning effort options read the model's supported `variants` from `/api/model` (such as `high` or `max`) and reset to model default when the model changes.
  - The effective state and model descriptions use readable names (for example `GPT-6.3 Astra · ChatGPT #high`) instead of long `providerID/modelID` paths.
- Command palette entry **Advisor: Open settings**.
- Settings search entries (Advisor / Advisor model / timeout / transcript budget / mode / reasoning effort).

On first load, confirm and enable the GUI plugin under **Settings → Extensions → Plugins**. If it does not appear immediately in a running desktop app, restart OpenCode Desktop.

UI copy follows OpenCode's interface language (`I18n.T` reading `locales/<locale>.json`): Simplified Chinese (`zh`) and English (`en`) are provided, other languages fall back to English. Switching language refreshes page content, the settings page title/description, and the command name. To add a language, place the matching `<locale>.json` in `locales/`.

Settings precedence (aligned with MiniMax Code):

1. Global switch: "Enable Advisor" in settings or `/advisor on|off` writes the global setting; when off no session uses the advisor, and per-session choices are retained and restored when it is turned back on
2. Session choices: the switch/model/None in "Choose advisor", `/advisor session on|off`, `/advisor model`, `/advisor reset`
3. Global settings saved by the settings page or RPC (stored under `settings` in plugin storage), falling back to `plugins[].options` in `opencode.jsonc` when unsaved

RPC (`id = "advisor"`) methods: `getSettings`, `updateSettings`, `resetSettings`, plus `getSessionSettings` and `updateSessionSettings`. HTTP example:

```sh
opencode api post /api/rpc/advisor/getSettings -d '{"input":{}}'
```

## How it works

1. Registers the zero-parameter `advisor` tool.
2. In the session `context` hook it injects the `<advisor>` guidance telling the main model when to consult: before substantive work, when stuck, before changing approach, and when it believes the task is complete.
3. When the `advisor` tool runs:
   - reads the current session with `session.context` (user messages, assistant text/reasoning, tool calls and results, earlier advisor advice)
   - serializes the conversation as `<transcript>`
   - calls the advisor model with `experimental.generate.text` (no session, no tools, not added to main history; billed as one independent model request)
   - returns only the advice as the tool result, never injecting the forwarded transcript back into the main context
   - when over budget, keeps the system prompt, the first user task, and the most recent messages, with an omission marker
4. When the advisor is unavailable, times out, or is interrupted, a matching notice is returned and the main model continues on its own judgement.

## Commands

In a session:

- `/advisor`, `/advisor toggle`, `/advisor on`, `/advisor off`: toggle/set the **global** advisor switch (aligned with MiniMax Code)
- `/advisor session on|off|status` or `/advisor none`: set the advisor choice for the current session
- `/advisor model <providerID/modelID>[#variant]`: set the session's advisor model and enable the advisor for that session
- `/advisor status`: show the global switch, session overrides, and effective state
- `/advisor reset`: clear the session override and follow global defaults again

Replies are shown as synthetic messages described as `Advisor`; session choices persist under `session/<sessionID>` in plugin storage.

## Working modes (aligned with MiniMax Code)

- **Tool mode (`tool`, default)**: offers the `advisor` tool; the main model calls it according to the `<advisor>` guidance.
- **Proactive mode (`proactive`, Beta)**: offers no `advisor` tool. The runtime uses the `experimental.step` hook to review automatically every `reviewEverySteps` assistant steps and injects the advice (silent when the advisor answers `NO_CONCERNS`). In the `experimental.idle` hook, if there are new tool steps since the last review, it reviews once more before final delivery; when there is advice it calls `session.synthetic` to continue the execution so the main model can revise.
- Proactive reviews reuse MiniMax Code's `advisor-review.ts` review prompt (`NO_CONCERNS` first, at most 200 words, advice truncated at 6000 characters), `<advisor-review>` tags, and `REVIEW_PREAMBLE` / `FINAL_REVIEW_PREAMBLE` preambles.

## Differences from MiniMax Code

- Tool mode still relies on the system-prompt guidance for when to consult; proactive mode is triggered by the runtime.
- `generate.text` sends text only, so images are not forwarded to the advisor; the advisor is explicitly told it cannot see images.
- Token-budget truncation is not replicated; `maxTranscriptChars` remains a character budget.
- Prompt-cache prefix breakpoints, content moderation, and full streaming retry policies are not replicated.

## Privacy

Each consultation sends the current conversation (user messages, tool calls and results, earlier advisor advice) to the configured advisor model and its provider. The plugin does not redact sensitive information; if a conversation contains sensitive data, check who provides the advisor model first.

## Disable / Uninstall

- Disable all sessions temporarily: turn off **Enable Advisor** on the settings page, set `"enabled": false` in `opencode.jsonc` options, or remove/comment the `plugins` entry.
- Disable only the desktop settings UI: turn off the GUI plugin under **Settings → Extensions → Plugins**; the server part keeps working.
- Remove completely: delete `~/.config/opencode/advisor-plugin` and remove the `plugins` entry from your config.
