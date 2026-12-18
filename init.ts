import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type SettingsView = {
  enabled: boolean
  mode: string
  reviewEverySteps: number
  model: string | null
  timeoutMs: number
  maxTranscriptChars: number
  showComposerPill: boolean
}

type ConfiguredView = {
  enabled: boolean | null
  mode: string | null
  reviewEverySteps: number | null
  model: string | null
  timeoutMs: number | null
  maxTranscriptChars: number | null
  showComposerPill: boolean | null
}

type SettingsPayload = {
  configured: ConfiguredView
  defaults: SettingsView
  effective: SettingsView
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Toast = ctx.GetService("Toast")
  const Layout = ctx.GetService("Layout")
  const I18n = ctx.GetService("I18n")
  const Models = ctx.GetService("Models")
  const Popover = ctx.GetService("Popover")
  const changed = ctx.CreateSignal()

  const t = (key: string, args?: Record<string, any>) => I18n.T(key, args)

  const timeoutEditor = ctx.CreateEditor("300000")
  const transcriptEditor = ctx.CreateEditor("300000")
  const reviewStepsEditor = ctx.CreateEditor("10")
  const modelSearchEditor = ctx.CreateEditor("")
  const chooserSearchEditor = ctx.CreateEditor("")

  let version = 0
  let status: "idle" | "loading" | "ready" | "saving" = "idle"
  let errorText = ""
  let noteText = ""
  let loaded = false
  let enabled = true
  let mode: "tool" | "proactive" = "tool"
  let reviewEverySteps = 10
  let showComposerPill = true
  let selectedModel = ""
  let selectedVariant = ""
  let searchQuery = ""
  let chooserQuery = ""
  let chooserOpen = false
  let chooserSessionId = ""
  let chooserPending: string | null = null
  let chooserPendingVariant = "__unset__"
  let chooserTouched = false
  let variantMap: Record<string, string[]> = {}
  let effective: SettingsView = {
    enabled: true,
    mode: "tool",
    reviewEverySteps: 10,
    model: null,
    timeoutMs: 300000,
    maxTranscriptChars: 300000,
    showComposerPill: true,
  }
  let defaults: SettingsView = {
    enabled: true,
    mode: "tool",
    reviewEverySteps: 10,
    model: null,
    timeoutMs: 300000,
    maxTranscriptChars: 300000,
    showComposerPill: true,
  }
  let configured: ConfiguredView = {
    enabled: null,
    mode: null,
    reviewEverySteps: null,
    model: null,
    timeoutMs: null,
    maxTranscriptChars: null,
    showComposerPill: null,
  }
  let pageContribution: any = null
  let commandContribution: any = null
  let popoverContribution: any = null
  let modePopoverContribution: any = null
  let variantPopoverContribution: any = null
  let pillMenuContribution: any = null
  let pillContribution: any = null
  const sessionStates = new Map<
    string,
    { enabled: boolean; model: string | null; active: boolean; at: number }
  >()
  const sessionFetchAt = new Map<string, number>()

  function bump() {
    version += 1
    changed.Fire()
    if (pillContribution && typeof pillContribution.Refresh === "function") pillContribution.Refresh()
  }

  function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message
    return typeof error === "string" ? error : t("error.unknown")
  }

  function rpcError(res: any): string {
    const json = res && typeof res === "object" ? res.json : undefined
    if (json && typeof json === "object") {
      const field = json.data && typeof json.data === "object" ? json.data.field : undefined
      if (json.type === "invalid_settings" || field) {
        if (field === "model") return t("error.invalidModel")
        if (field === "timeoutMs") return t("error.invalidTimeout")
        if (field === "maxTranscriptChars") return t("error.invalidTranscript")
      }
      if (typeof json.message === "string" && json.message) return json.message
      if (typeof json.error === "string" && json.error) return json.error
    }
    if (res && typeof res.error === "string" && res.error) return res.error
    if (res && typeof res.text === "string" && res.text && res.text.length < 400) return res.text
    return res && res.status
      ? t("error.requestFailedStatus", { status: res.status })
      : t("error.requestFailed")
  }

  function unwrapSettings(res: any): SettingsPayload {
    const json = res && typeof res === "object" ? res.json : undefined
    const payload = json && typeof json === "object" ? (json.output ?? json.data ?? json) : undefined
    if (!payload || typeof payload !== "object" || !payload.effective || !payload.defaults || !payload.configured) {
      throw new Error(t("error.unexpectedResponse"))
    }
    return payload as SettingsPayload
  }

  function splitModelRef(ref: string): { model: string; variant: string } {
    const hash = ref.lastIndexOf("#")
    if (hash > 0) return { model: ref.slice(0, hash), variant: ref.slice(hash + 1) }
    return { model: ref, variant: "" }
  }

  function modelDisplay(ref: string): string {
    if (!ref) return t("effective.notConfigured")
    for (const entry of Models.List()) {
      if (`${entry.providerId}/${entry.modelId}` === ref) return entry.name
    }
    return ref
  }

  function modelShortName(ref: string): string {
    if (!ref) return t("effective.notConfigured")
    for (const entry of Models.List()) {
      if (`${entry.providerId}/${entry.modelId}` === ref) {
        // Model names often carry a " · provider" suffix; the compact pill leaves it to the menu.
        return entry.name.split(" · ")[0].trim() || entry.name
      }
    }
    return ref
  }

  function effectiveModelDisplay(ref: string | null): string {
    if (!ref) return t("effective.notConfigured")
    const parts = splitModelRef(ref)
    const base = modelDisplay(parts.model)
    return parts.variant ? `${base} #${parts.variant}` : base
  }

  function applyPayload(payload: SettingsPayload, syncEditors = true) {
    effective = payload.effective
    defaults = payload.defaults
    configured = payload.configured
    enabled = payload.effective.enabled
    // Global settings changed: cached per-session effective states are stale.
    sessionStates.clear()
    sessionFetchAt.clear()
    if (!syncEditors) return
    // Show the saved override; when none is saved, keep the "use default" choice
    // so editing another field does not pin the model from opencode.jsonc.
    const parts = splitModelRef(payload.configured.model ?? "")
    selectedModel = parts.model
    selectedVariant = parts.variant
    showComposerPill = payload.effective.showComposerPill !== false
    mode = payload.effective.mode === "proactive" ? "proactive" : "tool"
    reviewEverySteps =
      Number.isInteger(payload.effective.reviewEverySteps) && payload.effective.reviewEverySteps > 0
        ? payload.effective.reviewEverySteps
        : 10
    timeoutEditor.SetText(String(payload.effective.timeoutMs))
    transcriptEditor.SetText(String(payload.effective.maxTranscriptChars))
    reviewStepsEditor.SetText(String(reviewEverySteps))
  }

  async function refreshSessionState(sessionId: string) {
    if (!sessionId || !Server.IsLive()) return
    const now = Date.now()
    const lastAttempt = sessionFetchAt.get(sessionId) ?? 0
    if (now - lastAttempt < 5000) return
    sessionFetchAt.set(sessionId, now)
    try {
      const res = await Server.RpcAsync("advisor", "getSessionSettings", { sessionID: sessionId })
      if (!res || !res.ok) return
      const json = res && typeof res === "object" ? res.json : undefined
      const payload = json && typeof json === "object" ? (json.output ?? json.data ?? json) : undefined
      const eff = payload && typeof payload === "object" ? payload.effective : undefined
      if (!eff || typeof eff !== "object") return
      const next = {
        enabled: eff.enabled === true,
        model: typeof eff.model === "string" ? eff.model : null,
        active: eff.active === true,
      }
      const previous = sessionStates.get(sessionId)
      sessionStates.set(sessionId, { ...next, at: Date.now() })
      if (
        chooserOpen &&
        chooserSessionId === sessionId &&
        !chooserTouched &&
        (!previous ||
          previous.enabled !== next.enabled ||
          previous.model !== next.model ||
          previous.active !== next.active)
      ) {
        setChooserFromCurrent(sessionId)
      }
      if (
        !previous ||
        previous.enabled !== next.enabled ||
        previous.model !== next.model ||
        previous.active !== next.active
      ) {
        bump()
      }
    } catch {
      // Keep showing the global state if the session state cannot be read.
    }
  }

  async function loadCatalog() {
    if (!Server.IsLive()) return
    try {
      const res = await Server.RequestAsync("GET", "/api/model")
      const list = res && res.ok && res.json && Array.isArray(res.json.data) ? res.json.data : []
      const next: Record<string, string[]> = {}
      for (const raw of list) {
        if (!raw || typeof raw !== "object") continue
        const providerID = typeof raw.providerID === "string" ? raw.providerID : ""
        const modelID = typeof raw.modelID === "string" ? raw.modelID : typeof raw.id === "string" ? raw.id : ""
        if (!providerID || !modelID) continue
        const variants = Array.isArray(raw.variants)
          ? raw.variants
              .map((variant: any) =>
                typeof variant === "string" ? variant : variant && typeof variant.id === "string" ? variant.id : "",
              )
              .filter((id: string) => id.length > 0)
          : []
        next[`${providerID}/${modelID}`] = variants
      }
      variantMap = next
    } catch {
      // The model list from Models.List() still works; only variant choices may be missing.
    }
  }

  async function load() {
    if (status === "loading" || status === "saving") return
    status = "loading"
    errorText = ""
    noteText = ""
    bump()
    try {
      if (!Server.IsLive()) throw new Error(t("error.serverDisconnected"))
      const [res] = await Promise.all([Server.RpcAsync("advisor", "getSettings", {}), loadCatalog()])
      if (!res || !res.ok) throw new Error(rpcError(res))
      applyPayload(unwrapSettings(res))
      loaded = true
      status = "ready"
    } catch (error) {
      status = "ready"
      errorText = errorMessage(error)
    }
    bump()
  }

  async function save() {
    if (status === "loading" || status === "saving") return
    const timeoutRaw = timeoutEditor.Text().trim()
    const transcriptRaw = transcriptEditor.Text().trim()
    const reviewStepsRaw = reviewStepsEditor.Text().trim()
    const timeoutMs = Number(timeoutRaw)
    const maxTranscriptChars = Number(transcriptRaw)
    const reviewSteps = Number(reviewStepsRaw)

    if (reviewStepsRaw === "" || !Number.isInteger(reviewSteps) || reviewSteps < 1 || reviewSteps > 1000) {
      errorText = t("error.invalidReviewSteps")
      noteText = ""
      bump()
      return
    }
    if (timeoutRaw === "" || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 1800000) {
      errorText = t("error.invalidTimeout")
      noteText = ""
      bump()
      return
    }
    if (
      transcriptRaw === "" ||
      !Number.isInteger(maxTranscriptChars) ||
      maxTranscriptChars < 2000 ||
      maxTranscriptChars > 2000000
    ) {
      errorText = t("error.invalidTranscript")
      noteText = ""
      bump()
      return
    }

    status = "saving"
    errorText = ""
    noteText = ""
    bump()
    try {
      if (!Server.IsLive()) throw new Error(t("error.serverDisconnected"))
      const modelValue =
        selectedModel === "" ? null : selectedVariant === "" ? selectedModel : `${selectedModel}#${selectedVariant}`
      const res = await Server.RpcAsync("advisor", "updateSettings", {
        enabled,
        mode,
        reviewEverySteps: reviewSteps,
        model: modelValue,
        timeoutMs,
        maxTranscriptChars,
        showComposerPill,
      })
      if (!res || !res.ok) throw new Error(rpcError(res))
      applyPayload(unwrapSettings(res))
      loaded = true
      noteText = t("status.saved")
      Toast.Success(t("toast.saved.title"), t("toast.saved.description"))
    } catch (error) {
      errorText = errorMessage(error)
    }
    status = "ready"
    bump()
  }

  async function reset() {
    if (status === "loading" || status === "saving") return
    status = "saving"
    errorText = ""
    noteText = ""
    bump()
    try {
      if (!Server.IsLive()) throw new Error(t("error.serverDisconnected"))
      const res = await Server.RpcAsync("advisor", "resetSettings", {})
      if (!res || !res.ok) throw new Error(rpcError(res))
      applyPayload(unwrapSettings(res))
      loaded = true
      noteText = t("status.reset")
      Toast.Info(t("toast.reset.title"), t("toast.reset.description"))
    } catch (error) {
      errorText = errorMessage(error)
    }
    status = "ready"
    bump()
  }

  function allModelOptions(): { value: string; label: string }[] {
    const options: { value: string; label: string }[] = [{ value: "", label: t("model.inherit") }]
    let found = selectedModel === ""
    for (const entry of Models.List()) {
      const value = `${entry.providerId}/${entry.modelId}`
      if (value === selectedModel) found = true
      options.push({
        value,
        label: t("model.optionLabel", { name: entry.name, provider: entry.providerName ?? entry.providerId }),
      })
    }
    if (!found) {
      options.splice(1, 0, { value: selectedModel, label: t("model.current", { model: selectedModel }) })
    }
    return options
  }

  function filteredModelOptions(): { value: string; label: string }[] {
    const query = searchQuery.trim().toLowerCase()
    const options = allModelOptions()
    if (!query) return options
    return options.filter((option) => `${option.label} ${option.value}`.toLowerCase().includes(query))
  }

  function openModelPicker() {
    searchQuery = ""
    modelSearchEditor.SetText("")
    bump()
    Popover.Open({
      id: "advisor-model-picker",
      anchorKey: "advisor-model-trigger",
      triggerKey: "advisor-model-trigger",
      side: "bottom",
      align: "end",
      gap: 6,
    })
    task.defer(() => modelSearchEditor.Focus())
  }

  function pickModel(value: string) {
    selectedModel = value
    selectedVariant = ""
    searchQuery = ""
    modelSearchEditor.SetText("")
    Popover.Close()
    noteText = ""
    errorText = ""
    bump()
  }

  function renderModelPicker(view: any) {
    return view.Memo("advisor-model-picker", `${version}:${changed.Version()}:${I18n.Locale().id}`, () => {
      const options = filteredModelOptions()
      const body =
        options.length > 0
          ? ui.listbox(
              {
                key: "advisor-model-list",
                w: "full",
                h: Math.min(240, Math.max(40, options.length * 36 + 8)),
                scrollY: true,
                clip: true,
                gap: 2,
                label: t("model.pickerTitle"),
              },
              options.map((option) =>
                ui.option(
                  {
                    key: `advisor-model-option:${option.value}`,
                    selected: option.value === selectedModel,
                    fill: option.value === selectedModel ? "surface-selected" : undefined,
                    hover: "surface-hover",
                    press: "surface-press",
                    onPress: view.Handler(() => pickModel(option.value)),
                    px: 8,
                    py: 6,
                    radius: 6,
                    cursor: "pointer",
                  },
                  [
                    ui.text(`${option.value === selectedModel ? "✓ " : ""}${option.label}`, {
                      size: 13,
                      truncate: true,
                    }),
                  ],
                ),
              ),
            )
          : ui.text(t("model.noResults"), { size: 12, color: "text-weak", px: 8, py: 6 })
      // The popover itself has no surface: draw an opaque, clipped card so the list
      // never shows the settings page behind it.
      return ui.frame(
        {
          key: "advisor-model-picker-card",
          w: "full",
          fill: "surface-2",
          border: "border-base",
          borderWidth: 1,
          radius: 10,
          clip: true,
          shadow: "floating",
          pad: 10,
          gap: 8,
        },
        [
          ui.field({
            key: "advisor-model-search",
            editor: modelSearchEditor,
            placeholder: t("model.searchPlaceholder"),
            label: t("model.searchLabel"),
            disabled: status === "loading" || status === "saving",
            w: "full",
          }),
          body,
        ],
      )
    })
  }

  function openModePicker() {
    Popover.Open({
      id: "advisor-mode-picker",
      anchorKey: "advisor-mode-trigger",
      triggerKey: "advisor-mode-trigger",
      side: "bottom",
      align: "end",
      gap: 6,
    })
  }

  function pickMode(value: string) {
    mode = value === "proactive" ? "proactive" : "tool"
    noteText = ""
    errorText = ""
    Popover.Close()
    bump()
  }

  function renderModePicker(view: any) {
    return view.Memo("advisor-mode-picker", `${version}:${changed.Version()}:${I18n.Locale().id}`, () => {
      const options = [
        { value: "tool", label: t("mode.tool") },
        { value: "proactive", label: t("mode.proactive") },
      ]
      return ui.frame(
        {
          key: "advisor-mode-picker-card",
          w: "full",
          fill: "surface-2",
          border: "border-base",
          borderWidth: 1,
          radius: 10,
          clip: true,
          shadow: "floating",
          pad: 8,
        },
        [
          ui.listbox({ key: "advisor-mode-list", w: "full", gap: 2, label: t("mode.label") }, options.map((option) => {
            const selected = option.value === mode
            return ui.option(
              {
                key: `advisor-mode-option:${option.value}`,
                selected,
                fill: selected ? "surface-selected" : undefined,
                hover: "surface-hover",
                press: "surface-press",
                px: 8,
                py: 6,
                radius: 6,
                cursor: "pointer",
                label: option.label,
                onPress: view.Handler(() => pickMode(option.value)),
              },
              [ui.text(`${selected ? "✓ " : ""}${option.label}`, { size: 13 })],
            )
          })),
        ],
      )
    })
  }

  function openVariantPicker() {
    if (selectedModel === "" || ((variantMap[selectedModel] ?? []).length === 0 && selectedVariant === "")) return
    Popover.Open({
      id: "advisor-variant-picker",
      anchorKey: "advisor-variant-trigger",
      triggerKey: "advisor-variant-trigger",
      side: "bottom",
      align: "end",
      gap: 6,
    })
  }

  function pickVariant(value: string) {
    selectedVariant = value
    noteText = ""
    errorText = ""
    Popover.Close()
    bump()
  }

  function renderVariantPicker(view: any) {
    return view.Memo(
      "advisor-variant-picker",
      `${version}:${changed.Version()}:${I18n.Locale().id}:${selectedModel}:${selectedVariant}`,
      () => {
        const variants = selectedModel !== "" ? (variantMap[selectedModel] ?? []) : []
        const options: { value: string; label: string }[] = [
          { value: "", label: variants.length > 0 ? t("variant.default") : t("variant.none") },
        ]
        for (const variant of variants) options.push({ value: variant, label: variant })
        if (selectedVariant !== "" && !variants.includes(selectedVariant)) {
          options.push({ value: selectedVariant, label: t("variant.current", { variant: selectedVariant }) })
        }
        return ui.frame(
          {
            key: "advisor-variant-picker-card",
            w: "full",
            fill: "surface-2",
            border: "border-base",
            borderWidth: 1,
            radius: 10,
            clip: true,
            shadow: "floating",
            pad: 8,
          },
          [
            ui.listbox(
              {
                key: "advisor-variant-list",
                w: "full",
                h: Math.min(260, Math.max(40, options.length * 34 + 8)),
                scrollY: true,
                clip: true,
                gap: 2,
                label: t("variant.label"),
              },
              options.map((option) => {
                const selected = option.value === selectedVariant
                return ui.option(
                  {
                    key: `advisor-variant-option:${option.value}`,
                    selected,
                    fill: selected ? "surface-selected" : undefined,
                    hover: "surface-hover",
                    press: "surface-press",
                    px: 8,
                    py: 6,
                    radius: 6,
                    cursor: "pointer",
                    label: option.label,
                    onPress: view.Handler(() => pickVariant(option.value)),
                  },
                  [ui.text(`${selected ? "✓ " : ""}${option.label}`, { size: 13, truncate: true })],
                )
              }),
            ),
          ],
        )
      },
    )
  }

  function renderPage(view: any) {
    const live = Server.IsLive()
    return view.Memo(
      "advisor-settings-page",
      `${version}:${changed.Version()}:${live}:${I18n.Locale().id}`,
      () => {
        const busy = status === "loading" || status === "saving"
        const disabled = !live || busy
        const configuredBits: string[] = []
        if (configured.enabled !== null) configuredBits.push(t("source.field.enabled"))
        if (configured.mode !== null) configuredBits.push(t("source.field.mode"))
        if (configured.reviewEverySteps !== null) configuredBits.push(t("source.field.reviewSteps"))
        if (configured.model !== null) configuredBits.push(t("source.field.model"))
        if (configured.timeoutMs !== null) configuredBits.push(t("source.field.timeout"))
        if (configured.maxTranscriptChars !== null) configuredBits.push(t("source.field.transcript"))
        if (configured.showComposerPill !== null) configuredBits.push(t("source.field.composerPill"))
        const sourceText =
          configuredBits.length > 0
            ? t("source.overrides", { fields: configuredBits.join(", ") })
            : t("source.defaults")

        const message = errorText
          ? errorText
          : noteText
            ? noteText
            : !live
              ? t("status.disconnected")
              : status === "loading"
                ? t("status.loading")
                : ""
        const messageColor = errorText ? "status-danger" : noteText ? "status-success" : "text-weak"

        const triggerLabel = selectedModel === "" ? t("model.inherit") : modelDisplay(selectedModel)
        const variants = selectedModel !== "" ? (variantMap[selectedModel] ?? []) : []

        const stateLabel = enabled ? t("effective.on") : t("effective.off")
        const effectiveLines = `${stateLabel} · ${t("effective.summary", {
          model: effectiveModelDisplay(effective.model),
          timeout: effective.timeoutMs,
          transcript: effective.maxTranscriptChars,
        })}`

        return ui.col({ w: "full", maxW: 860, gap: 16, pad: 20 }, [
          // One flat list like OpenCode's Preferences page: title + description on the
          // left, a right-aligned control per row, hairline separators between rows.
          ui.settingsList({ key: "advisor-settings-list" }, [
            ui.settingsRow(
              {
                id: "advisor-enabled",
                title: t("enabled.title"),
                description: t("enabled.description"),
              },
              ui.switch({
                key: "advisor-enabled-switch",
                checked: enabled,
                disabled,
                label: t("enabled.label"),
                onChange: view.Handler((ev: any) => {
                  enabled = ev.checked === true
                  noteText = ""
                  errorText = ""
                  bump()
                }),
              }),
            ),
            ui.settingsRow(
              {
                id: "advisor-mode",
                title: t("mode.title"),
                description: t("mode.description"),
              },
              ui.row(
                {
                  key: "advisor-mode-trigger",
                  px: 8,
                  py: 5,
                  gap: 4,
                  align: "center",
                  radius: 6,
                  hover: disabled ? undefined : "surface-hover",
                  cursor: disabled ? "default" : "pointer",
                  focusable: true,
                  disabled,
                  label: t("mode.label"),
                  onPress: view.Handler(() => openModePicker()),
                },
                [
                  ui.text(mode === "proactive" ? t("mode.proactive") : t("mode.tool"), {
                    size: 13,
                    color: disabled ? "text-weak" : "text-base",
                  }),
                  ui.icon("chevron-down", { size: 12, color: "icon-weak" }),
                ],
              ),
            ),
            ui.settingsRow(
              {
                id: "advisor-review-steps",
                title: t("reviewSteps.title"),
                description: t("reviewSteps.description"),
              },
              ui.field({
                key: "advisor-review-steps-field",
                editor: reviewStepsEditor,
                mono: true,
                disabled: disabled || mode !== "proactive",
                w: 140,
                label: t("reviewSteps.label"),
              }),
            ),
            ui.settingsRow(
              {
                id: "advisor-model",
                title: t("model.title"),
                description: t("model.description", {
                  model: effectiveModelDisplay(defaults.model),
                }),
              },
              ui.row(
                {
                  key: "advisor-model-trigger",
                  px: 8,
                  py: 5,
                  gap: 4,
                  align: "center",
                  radius: 6,
                  hover: "surface-hover",
                  cursor: disabled ? "default" : "pointer",
                  focusable: true,
                  disabled,
                  label: t("model.label"),
                  onPress: view.Handler(() => openModelPicker()),
                },
                [
                  ui.text(triggerLabel, {
                    size: 13,
                    color: disabled ? "text-weak" : "text-base",
                    maxW: 220,
                    truncate: true,
                  }),
                  ui.icon("chevron-down", { size: 12, color: "icon-weak" }),
                ],
              ),
            ),
            ui.settingsRow(
              {
                id: "advisor-variant",
                title: t("variant.title"),
                description: t("variant.description"),
              },
              ui.row(
                {
                  key: "advisor-variant-trigger",
                  px: 8,
                  py: 5,
                  gap: 4,
                  align: "center",
                  radius: 6,
                  hover: disabled || selectedModel === "" || (variants.length === 0 && selectedVariant === "") ? undefined : "surface-hover",
                  cursor: disabled || selectedModel === "" || (variants.length === 0 && selectedVariant === "") ? "default" : "pointer",
                  focusable: true,
                  disabled: disabled || selectedModel === "" || (variants.length === 0 && selectedVariant === ""),
                  label: t("variant.label"),
                  onPress: view.Handler(() => openVariantPicker()),
                },
                [
                  ui.text(
                    selectedModel === ""
                      ? t("variant.selectModelFirst")
                      : variants.length === 0 && selectedVariant === ""
                        ? t("variant.none")
                        : selectedVariant === ""
                          ? t("variant.default")
                          : variants.includes(selectedVariant)
                            ? selectedVariant
                            : t("variant.current", { variant: selectedVariant }),
                    {
                      size: 13,
                      color: disabled || selectedModel === "" || (variants.length === 0 && selectedVariant === "") ? "text-weak" : "text-base",
                    },
                  ),
                  ui.icon("chevron-down", { size: 12, color: "icon-weak" }),
                ],
              ),
            ),
            ui.settingsRow(
              {
                id: "advisor-show-pill",
                title: t("ui.composerPill.title"),
                description: t("ui.composerPill.description"),
              },
              ui.switch({
                key: "advisor-show-pill-switch",
                checked: showComposerPill,
                disabled,
                label: t("ui.composerPill.label"),
                onChange: view.Handler((ev: any) => {
                  showComposerPill = ev.checked === true
                  noteText = ""
                  errorText = ""
                  bump()
                }),
              }),
            ),
            ui.settingsRow(
              {
                id: "advisor-timeout",
                title: t("timeout.title"),
                description: t("timeout.description"),
              },
              ui.field({
                key: "advisor-timeout-field",
                editor: timeoutEditor,
                mono: true,
                disabled,
                w: 140,
                label: t("timeout.label"),
              }),
            ),
            ui.settingsRow(
              {
                id: "advisor-transcript",
                title: t("transcript.title"),
                description: t("transcript.description"),
              },
              ui.field({
                key: "advisor-transcript-field",
                editor: transcriptEditor,
                mono: true,
                disabled,
                w: 140,
                label: t("transcript.label"),
              }),
            ),
            ui.settingsRow({
              id: "advisor-effective-states",
              title: t("effective.title"),
              description: effectiveLines,
            }),
          ]),
          ui.row({ gap: 8, align: "center" }, [
            ui.button({
              key: "advisor-save",
              text: t("action.save"),
              variant: "primary",
              disabled,
              loading: status === "saving",
              onPress: view.Handler(() => save()),
            }),
            ui.button({
              key: "advisor-reset",
              text: t("action.reset"),
              variant: "outline",
              disabled,
              onPress: view.Handler(() => reset()),
            }),
            ui.button({
              key: "advisor-reload",
              text: t("action.reload"),
              variant: "ghost",
              disabled: !live || busy,
              onPress: view.Handler(() => load()),
            }),
          ]),
          message ? ui.text(message, { size: 12, color: messageColor, wrap: true }) : null,
          ui.text(sourceText, { size: 12, color: "text-weak", wrap: true }),
          ui.text(t("privacy.note"), { size: 12, color: "text-weak", wrap: true }),
        ])
      },
    )
  }

  function pillDisplay(sessionId: string) {
    const sessionState = sessionId ? sessionStates.get(sessionId) : undefined
    return {
      on: sessionState ? sessionState.enabled : enabled,
      model: sessionState ? sessionState.model : effective.model,
    }
  }

  function setChooserFromCurrent(sessionId: string) {
    const state = pillDisplay(sessionId)
    if (state.on && state.model) {
      const parts = splitModelRef(state.model)
      chooserPending = parts.model
      chooserPendingVariant = parts.variant || "__default__"
    } else {
      chooserPending = null
      chooserPendingVariant = "__default__"
    }
  }

  function closeChooser() {
    if (!chooserOpen) return
    chooserOpen = false
    chooserSessionId = ""
    try {
      chooserSearchEditor.Blur()
    } catch {
      // ignore
    }
    bump()
  }

  function openPillMenu(sessionId: string) {
    chooserTouched = false
    chooserQuery = ""
    chooserSearchEditor.SetText("")
    chooserSessionId = sessionId
    chooserOpen = true
    setChooserFromCurrent(sessionId)
    bump()
    task.defer(() => {
      try {
        chooserSearchEditor.Focus()
      } catch {
        // ignore
      }
    })
    if (sessionId) {
      sessionFetchAt.delete(sessionId)
      task.spawn(() => refreshSessionState(sessionId))
    }
    if (Object.keys(variantMap).length === 0) {
      task.spawn(async () => {
        await loadCatalog()
        bump()
      })
    }
  }

  async function chooseAdvisor(sessionId: string, modelValue: string | null) {
    closeChooser()
    if (!sessionId) return
    if (!Server.IsLive()) {
      Toast.Error(t("toast.error.title"), t("error.serverDisconnected"))
      return
    }
    try {
      const input =
        modelValue === null
          ? { sessionID: sessionId, enabled: false, model: null }
          : { sessionID: sessionId, enabled: true, model: modelValue }
      const res = await Server.RpcAsync("advisor", "updateSessionSettings", input)
      if (!res || !res.ok) throw new Error(rpcError(res))
      const json = res && typeof res === "object" ? res.json : undefined
      const payload = json && typeof json === "object" ? (json.output ?? json.data ?? json) : undefined
      const eff = payload && typeof payload === "object" ? payload.effective : undefined
      if (eff && typeof eff === "object") {
        const next = {
          enabled: eff.enabled === true,
          model: typeof eff.model === "string" ? eff.model : null,
          active: eff.active === true,
          at: Date.now(),
        }
        const previous = sessionStates.get(sessionId)
        sessionStates.set(sessionId, next)
        sessionFetchAt.set(sessionId, Date.now())
        if (
          !previous ||
          previous.enabled !== next.enabled ||
          previous.model !== next.model ||
          previous.active !== next.active
        ) {
          bump()
        }
      }
      const chosenParts = modelValue === null ? undefined : splitModelRef(modelValue)
      const chosenLabel =
        chosenParts === undefined
          ? ""
          : `${modelShortName(chosenParts.model)}${chosenParts.variant ? ` ${chosenParts.variant}` : ""}`
      Toast.Success(
        t("toast.session.title"),
        modelValue === null ? t("toast.session.off") : t("toast.session.on", { model: chosenLabel }),
      )
    } catch (error) {
      Toast.Error(t("toast.error.title"), errorMessage(error))
    }
  }

  function renderComposerToolbar(view: any, props: any) {
    const live = Server.IsLive()
    const sessionId = props && typeof props.sessionId === "string" ? props.sessionId : ""
    const cached = sessionId ? sessionStates.get(sessionId) : undefined
    return view.Memo(
      "advisor-toolbar-entry",
      `${version}:${changed.Version()}:${live}:${I18n.Locale().id}:${showComposerPill}:${sessionId}:${cached ? `${cached.enabled}:${cached.model ?? ""}` : ""}`,
      () => {
        if (!showComposerPill) return null
        if (sessionId) task.spawn(() => refreshSessionState(sessionId))
        const state = pillDisplay(sessionId)
        const modelShort = state.model ? modelShortName(splitModelRef(state.model).model) : ""
        const label = !state.model
          ? t("pill.label.unconfigured")
          : state.on
            ? t("pill.label.on", { model: modelShort })
            : t("pill.label.off")
        return ui.box(
          {
            key: "advisor-toolbar-pill",
            px: 6,
            py: 3,
            gap: 4,
            align: "center",
            radius: 6,
            hover: "surface-hover",
            cursor: live ? "pointer" : "default",
            focusable: true,
            disabled: !live,
            label: t("pill.title"),
            onPress: view.Handler(() => openPillMenu(sessionId)),
          },
          [
            ui.text(label, {
              size: 14,
              weight: "regular",
              color: state.on ? "text-base" : "text-weak",
              noWrap: true,
            }),
            ui.icon("chevron-down", { size: 12, color: "icon-weak" }),
          ],
        )
      },
    )
  }

  function chooserGroups(query: string, currentOn: boolean, currentBase: string, currentVariant: string) {
    const catalog = Models.List()
    const q = query.trim().toLowerCase()
    const matches = (label: string, value: string, provider: string) =>
      q === "" || `${label} ${value} ${provider}`.toLowerCase().includes(q)
    const groups: { key: string; label: string; entries: { value: string; label: string; suffix?: string }[] }[] = []

    // Pin the session's current advisor at the top, like the native picker's favorites group.
    if (currentOn && currentBase !== "") {
      const label = modelDisplay(currentBase)
      const groupLabel = t("pill.chooser.currentGroup")
      if (matches(label, currentBase, groupLabel)) {
        groups.push({
          key: "__current__",
          label: groupLabel,
          entries: [{ value: currentBase, label, suffix: currentVariant }],
        })
      }
    }

    const byProvider = new Map<string, { key: string; label: string; entries: { value: string; label: string }[] }>()
    const order: string[] = []
    for (const entry of catalog) {
      const value = `${entry.providerId}/${entry.modelId}`
      const provider = entry.providerName ?? entry.providerId
      if (!matches(entry.name, value, provider)) continue
      let group = byProvider.get(entry.providerId)
      if (!group) {
        group = { key: entry.providerId, label: provider, entries: [] }
        byProvider.set(entry.providerId, group)
        order.push(entry.providerId)
      }
      group.entries.push({ value, label: entry.name })
    }
    for (const key of order) {
      const group = byProvider.get(key)
      if (group) groups.push(group)
    }
    return groups
  }

  function applyChooserVariant(sessionId: string, variantId: string | undefined) {
    if (!chooserPending) return
    const raw = typeof variantId === "string" ? variantId : ""
    const variant = raw && raw !== "__default__" && raw !== "__unset__" ? raw : ""
    const value = variant ? `${chooserPending}#${variant}` : chooserPending
    task.spawn(() => chooseAdvisor(sessionId, value))
  }

  function renderChooserOverlay(view: any, props: any) {
    const sessionId = chooserSessionId
    const cached = sessionId ? sessionStates.get(sessionId) : undefined
    const overlayWidth = typeof props?.width === "number" ? props.width : 1440
    const overlayHeight = typeof props?.height === "number" ? props.height : 900
    return view.Memo(
      "advisor-chooser-overlay",
      `${version}:${changed.Version()}:${I18n.Locale().id}:${enabled}:${chooserOpen}:${showComposerPill}:${sessionId}:${cached ? `${cached.enabled}:${cached.model ?? ""}` : ""}:${chooserPending ?? ""}:${chooserPendingVariant}:${chooserQuery}:${overlayWidth}:${overlayHeight}`,
      () => {
        if (!chooserOpen || !showComposerPill) return null
        const state = pillDisplay(sessionId)
        const currentBase = state.on && state.model ? splitModelRef(state.model).model : ""
        const currentVariant = state.on && state.model ? splitModelRef(state.model).variant : ""
        const isOn = !!(state.on && state.model)
        const groups = chooserGroups(chooserQuery, state.on, currentBase, currentVariant)
        const listChildren: any[] = []
        for (const group of groups) {
          listChildren.push(
            ui.text(group.label, {
              key: `advisor-chooser-provider:${group.key}`,
              size: 11,
              color: "text-weak",
              px: 8,
              pt: 8,
              pb: 4,
            }),
          )
          for (const option of group.entries) {
            const selected = chooserPending === option.value
            const suffix =
              option.suffix !== undefined
                ? option.suffix
                : state.on && currentBase === option.value
                  ? currentVariant
                  : ""
            const variants = variantMap[option.value] ?? []
            listChildren.push(
              ui.option(
                {
                  key: `advisor-chooser-option:${group.key}:${option.value}`,
                  selected,
                  fill: selected ? "surface-selected" : undefined,
                  hover: "surface-hover",
                  press: "surface-press",
                  px: 8,
                  py: 6,
                  radius: 6,
                  cursor: "pointer",
                  label: option.label,
                  onPress: view.Handler(() => {
                    if (state.on && currentBase !== "" && option.value === currentBase) {
                      closeChooser()
                      return
                    }
                    if (variants.length > 0) {
                      chooserPending = option.value
                      chooserPendingVariant = "__unset__"
                      chooserTouched = true
                      bump()
                      return
                    }
                    chooserTouched = true
                    task.spawn(() => chooseAdvisor(sessionId, option.value))
                  }),
                },
                [
                  ui.row({ w: "full", align: "center", gap: 8 }, [
                    ui.text(`${selected ? "✓ " : ""}${option.label}`, {
                      size: 13,
                      grow: 1,
                      truncate: true,
                    }),
                    suffix ? ui.text(suffix, { size: 12, color: "text-weak" }) : null,
                  ]),
                ],
              ),
            )
          }
        }

        const pendingVariants = chooserPending ? (variantMap[chooserPending] ?? []) : []
        const variantItems = [
          { id: "__default__", label: t("variant.defaultShort") },
          ...pendingVariants.map((variant) => ({ id: variant, label: variant })),
        ]
        const variantBar =
          chooserPending && pendingVariants.length > 0
            ? pendingVariants.length <= 4
              ? ui.segmented({
                  key: "advisor-chooser-variant-seg",
                  w: "full",
                  items: variantItems,
                  value: chooserPendingVariant,
                  showLabels: true,
                  onChange: view.Handler((ev: any) => applyChooserVariant(sessionId, ev.value)),
                })
              : ui.box(
                  {
                    key: "advisor-chooser-variant-scroll",
                    w: "full",
                    scrollX: true,
                    scrollY: false,
                    clip: true,
                  },
                  [
                    ui.row({ gap: 2, shrink: false, align: "center" }, variantItems.map((item) => {
                      const selected = chooserPendingVariant === item.id
                      return ui.box(
                        {
                          key: `advisor-chooser-variant-item:${item.id}`,
                          minW: 64,
                          px: 12,
                          py: 8,
                          radius: 8,
                          align: "center",
                          justify: "center",
                          shrink: false,
                          selected,
                          fill: selected ? "surface-2" : undefined,
                          hover: "surface-hover",
                          cursor: "pointer",
                          label: item.label,
                          onPress: view.Handler(() => applyChooserVariant(sessionId, item.id)),
                        },
                        [
                          ui.text(item.label, {
                            size: 12,
                            weight: selected ? "medium" : "regular",
                            color: selected ? "text-strong" : "text-weak",
                          }),
                        ],
                      )
                    })),
                  ],
                )
            : null

        const body =
          listChildren.length > 0
            ? ui.listbox(
                {
                  key: "advisor-chooser-list",
                  w: "full",
                  h: 290,
                  scrollY: true,
                  clip: true,
                  gap: 2,
                  label: t("pill.chooser.title"),
                },
                listChildren,
              )
            : ui.text(t("model.noResults"), {
                key: "advisor-chooser-empty",
                size: 12,
                color: "text-weak",
                px: 8,
                py: 8,
              })

        const panel = ui.col({ w: "full", gap: 8 }, [
          ui.row({ key: "advisor-chooser-header", w: "full", gap: 8, align: "center" }, [
            ui.col({ key: "advisor-chooser-heading", gap: 2, grow: 1 }, [
              ui.text(t("pill.chooser.title"), { size: 15, weight: "semibold", color: "text-strong" }),
              ui.text(t("pill.chooser.subtitle"), { size: 12, color: "text-weak" }),
            ]),
            ui.switch({
              key: "advisor-chooser-enabled-switch",
              checked: isOn,
              disabled: !Server.IsLive() || !sessionId || !enabled,
              label: t("pill.chooser.toggle"),
              help: enabled ? t("pill.chooser.toggle") : t("pill.chooser.globalOff"),
              onChange: view.Handler((ev: any) => {
                const next = ev.checked === true
                chooserTouched = true
                if (!next) {
                  task.spawn(() => chooseAdvisor(sessionId, null))
                  return
                }
                const fallback = state.model ?? chooserPending ?? defaults.model
                if (!fallback) {
                  Toast.Error(t("toast.error.title"), t("pill.chooser.noModel"))
                  bump()
                  return
                }
                task.spawn(() => chooseAdvisor(sessionId, fallback))
              }),
            }),
            ui.iconButton({
              key: "advisor-pill-dialog-settings",
              icon: "settings-gear",
              variant: "ghost",
              size: "small",
              label: t("pill.action.settings"),
              help: t("pill.action.settings"),
              disabled: !Server.IsLive(),
              onPress: view.Handler(() => {
                closeChooser()
                Layout.OpenSettings("advisor")
              }),
            }),
          ]),
          ui.field({
            key: "advisor-chooser-search",
            editor: chooserSearchEditor,
            placeholder: t("pill.chooser.searchPlaceholder"),
            label: t("pill.chooser.searchLabel"),
            keys: ["Escape"],
            w: "full",
          }),
          ui.divider({ key: "advisor-chooser-divider" }),
          body,
          variantBar
            ? ui.col({ key: "advisor-chooser-variant-wrap", w: "full", gap: 8 }, [
                ui.divider({ key: "advisor-chooser-variant-divider" }),
                chooserPendingVariant === "__unset__"
                  ? ui.text(
                      t("pill.chooser.variantHint", {
                        model: chooserPending ? modelShortName(chooserPending) : "",
                      }),
                      { size: 11, color: "text-weak" },
                    )
                  : null,
                variantBar,
              ])
            : null,
        ])

        // Match OpenCode's native model picker placement: centered over the
        // composer area and overlapping the composer's top edge slightly.
        const panelWidth = Math.min(420, Math.max(300, overlayWidth - 24))
        const left = Math.max(
          12,
          Math.min(
            Math.max(12, overlayWidth - panelWidth - 12),
            Math.round(overlayWidth * 0.56 - panelWidth / 2),
          ),
        )
        const bottom = Math.min(72, Math.max(44, Math.round(overlayHeight * 0.08)))

        return ui.box({ key: "advisor-chooser-root", w: "full", h: "full" }, [
          ui.box({
            key: "advisor-chooser-backdrop",
            pin: { left: 0, top: 0, right: 0, bottom: 0 },
            fill: "bg-base",
            opacity: 0.02,
            cursor: "default",
            onPress: view.Handler(() => closeChooser()),
          }),
          ui.frame(
            {
              key: "advisor-chooser-panel",
              pin: { left, bottom },
              w: panelWidth,
              fill: "surface-1",
              border: "border-base",
              borderWidth: 1,
              radius: 12,
              clip: true,
              shadow: "overlay",
              pad: 12,
            },
            [panel],
          ),
        ])
      },
    )
  }



  function registerContributions() {
    if (pageContribution && typeof pageContribution.Withdraw === "function") pageContribution.Withdraw()
    if (commandContribution && typeof commandContribution.Withdraw === "function") commandContribution.Withdraw()
    if (popoverContribution && typeof popoverContribution.Withdraw === "function") popoverContribution.Withdraw()
    if (modePopoverContribution && typeof modePopoverContribution.Withdraw === "function") modePopoverContribution.Withdraw()
    if (variantPopoverContribution && typeof variantPopoverContribution.Withdraw === "function") variantPopoverContribution.Withdraw()
    if (pillMenuContribution && typeof pillMenuContribution.Withdraw === "function") pillMenuContribution.Withdraw()
    if (pillContribution && typeof pillContribution.Withdraw === "function") pillContribution.Withdraw()
    pageContribution = ctx.AddSettingsPage({
      id: "advisor",
      title: t("title"),
      description: t("description"),
      entries: [
        {
          id: "advisor-enabled",
          title: t("title"),
          description: t("entry.enabled.description"),
          keywords: t("entry.enabled.keywords"),
        },
        {
          id: "advisor-model",
          title: t("entry.model.title"),
          description: t("entry.model.description"),
          keywords: t("entry.model.keywords"),
        },
        {
          id: "advisor-mode",
          title: t("entry.mode.title"),
          description: t("entry.mode.description"),
          keywords: t("entry.mode.keywords"),
        },
        {
          id: "advisor-review-steps",
          title: t("entry.reviewSteps.title"),
          description: t("entry.reviewSteps.description"),
          keywords: t("entry.reviewSteps.keywords"),
        },
        {
          id: "advisor-variant",
          title: t("entry.variant.title"),
          description: t("entry.variant.description"),
          keywords: t("entry.variant.keywords"),
        },
        {
          id: "advisor-timeout",
          title: t("entry.timeout.title"),
          description: t("entry.timeout.description"),
          keywords: t("entry.timeout.keywords"),
        },
        {
          id: "advisor-transcript",
          title: t("entry.transcript.title"),
          description: t("entry.transcript.description"),
          keywords: t("entry.transcript.keywords"),
        },
        {
          id: "advisor-show-pill",
          title: t("entry.composerPill.title"),
          description: t("entry.composerPill.description"),
          keywords: t("entry.composerPill.keywords"),
        },
      ],
      render: renderPage,
    })
    commandContribution = ctx.AddCommand({
      id: "settings",
      title: t("command.open"),
      run: () => Layout.OpenSettings("advisor"),
    })
    popoverContribution = ctx.AddPopover({
      id: "advisor-model-picker",
      title: t("model.pickerTitle"),
      width: 420,
      render: renderModelPicker,
    })
    modePopoverContribution = ctx.AddPopover({
      id: "advisor-mode-picker",
      title: t("mode.label"),
      width: 240,
      render: renderModePicker,
    })
    variantPopoverContribution = ctx.AddPopover({
      id: "advisor-variant-picker",
      title: t("variant.label"),
      width: 240,
      render: renderVariantPicker,
    })
    pillMenuContribution = ctx.AddSlot({
      id: "advisor-chooser-overlay",
      at: "window.overlay",
      order: 50,
      render: renderChooserOverlay,
    })
    pillContribution = ctx.AddSlot({
      id: "advisor-toolbar",
      at: "composer.toolbar",
      order: 20,
      render: renderComposerToolbar,
    })
  }

  modelSearchEditor.Changed.Connect((text: string) => {
    searchQuery = text
    bump()
  })
  chooserSearchEditor.Changed.Connect((text: string) => {
    chooserQuery = text
    bump()
  })
  chooserSearchEditor.KeyPressed.Connect((key: string) => {
    if (key === "Escape") closeChooser()
  })
  Models.Changed.Connect(() => bump())

  registerContributions()
  I18n.Changed.Connect(() => {
    bump()
    registerContributions()
  })

  Server.Connected.Connect((live: boolean) => {
    if (live && !loaded && status !== "loading" && status !== "saving") {
      task.spawn(() => load())
    }
  })
  task.spawn(() => load())
})
