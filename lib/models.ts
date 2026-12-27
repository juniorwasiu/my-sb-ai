export type ProviderId =
  | "google"
  | "deepseek"
  | "openai"
  | "groq"
  | "anthropic"
  | "xai"
  | "openrouter"
  | "custom";

export interface ModelOption {
  id: string;
  label: string;
  provider: ProviderId;
}

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  envVar: string;
  placeholder: string;
  keyUrl: string;
  defaultBaseUrl?: string;
  models: ModelOption[];
}

// Verified active & affordable 2026 API models (prices shown as input/output per 1M tokens)
export const PROVIDERS: ProviderConfig[] = [
  {
    id: "google",
    name: "Google Gemini",
    envVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    placeholder: "AIza...",
    keyUrl: "https://aistudio.google.com/apikey",
    models: [
      {
        id: "gemini-2.5-flash-lite",
        label: "Gemini 2.5 Flash-Lite ($0.10 / $0.40)",
        provider: "google",
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash ($0.30 / $2.50)",
        provider: "google",
      },
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    envVar: "DEEPSEEK_API_KEY",
    placeholder: "sk-...",
    keyUrl: "https://platform.deepseek.com/api_keys",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    models: [
      {
        id: "deepseek-flash",
        label: "DeepSeek Flash V4 ($0.15-$0.30 / $0.60-$1.20)",
        provider: "deepseek",
      },
      {
        id: "deepseek-v4-pro",
        label: "DeepSeek V4 Pro ($0.66-$1.32 / $1.98-$3.96)",
        provider: "deepseek",
      },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    envVar: "OPENAI_API_KEY",
    placeholder: "sk-...",
    keyUrl: "https://platform.openai.com/api-keys",
    models: [
      {
        id: "gpt-4o-mini",
        label: "GPT-4o Mini ($0.15 / $0.60)",
        provider: "openai",
      },
    ],
  },
  {
    id: "groq",
    name: "Groq (Ultra-Fast)",
    envVar: "GROQ_API_KEY",
    placeholder: "gsk_...",
    keyUrl: "https://console.groq.com/keys",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    models: [
      {
        id: "openai/gpt-oss-20b",
        label: "GPT-OSS 20B ($0.075 / $0.30)",
        provider: "groq",
      },
      {
        id: "openai/gpt-oss-120b",
        label: "GPT-OSS 120B ($0.15 / $0.60)",
        provider: "groq",
      },
    ],
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    envVar: "XAI_API_KEY",
    placeholder: "xai-...",
    keyUrl: "https://console.x.ai/",
    defaultBaseUrl: "https://api.x.ai/v1",
    models: [
      {
        id: "grok-3-mini",
        label: "Grok 3 Mini ($0.30 / $0.50)",
        provider: "xai",
      },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    envVar: "ANTHROPIC_API_KEY",
    placeholder: "sk-ant-...",
    keyUrl: "https://console.anthropic.com/settings/keys",
    models: [
      {
        id: "claude-haiku-4-5",
        label: "Claude Haiku 4.5 ($1.00 / $5.00)",
        provider: "anthropic",
      },
      {
        id: "claude-sonnet-4-5",
        label: "Claude Sonnet 4.5 ($3.00 / $15.00)",
        provider: "anthropic",
      },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter (All-in-One)",
    envVar: "OPENROUTER_API_KEY",
    placeholder: "sk-or-...",
    keyUrl: "https://openrouter.ai/keys",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    models: [
      {
        id: "google/gemini-2.5-flash-lite",
        label: "OR: Gemini 2.5 Flash-Lite",
        provider: "openrouter",
      },
      {
        id: "google/gemini-2.5-flash",
        label: "OR: Gemini 2.5 Flash",
        provider: "openrouter",
      },
      {
        id: "openai/gpt-4o-mini",
        label: "OR: GPT-4o Mini",
        provider: "openrouter",
      },
      {
        id: "anthropic/claude-haiku-4.5",
        label: "OR: Claude Haiku 4.5",
        provider: "openrouter",
      },
    ],
  },
  {
    id: "custom",
    name: "Custom / Local (Free via Ollama)",
    envVar: "CUSTOM_API_KEY",
    placeholder: "Optional for Ollama / LM Studio",
    keyUrl: "",
    defaultBaseUrl: "http://localhost:11434/v1",
    models: [
      {
        id: "llama3.2",
        label: "Custom Model (set ID in API Keys)",
        provider: "custom",
      },
    ],
  },
];

export interface AISettings {
  provider: ProviderId;
  model: string;
  keys: Partial<Record<ProviderId, string>>;
  customBaseUrl: string;
  customModelId: string;
}

export const DEFAULT_AI_SETTINGS: AISettings = {
  provider: "google",
  model: "gemini-2.5-flash-lite",
  keys: {},
  customBaseUrl: "http://localhost:11434/v1",
  customModelId: "llama3.2",
};

const STORAGE_KEY = "my_ai_model_settings_v2";
const LEGACY_STORAGE_KEY = "my_ai_model_settings_v1";

function isValidSelection(provider: ProviderId, model: string): boolean {
  if (provider === "custom") return Boolean(model.trim());
  const cfg = PROVIDERS.find((p) => p.id === provider);
  return Boolean(cfg?.models.some((m) => m.id === model));
}

export function loadAISettings(): AISettings {
  if (typeof window === "undefined") return DEFAULT_AI_SETTINGS;
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return DEFAULT_AI_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AISettings>;
    const provider = parsed.provider ?? DEFAULT_AI_SETTINGS.provider;
    const model = parsed.model ?? DEFAULT_AI_SETTINGS.model;
    const valid = isValidSelection(provider, model);

    return {
      provider: valid ? provider : DEFAULT_AI_SETTINGS.provider,
      model: valid ? model : DEFAULT_AI_SETTINGS.model,
      keys: parsed.keys ?? {},
      customBaseUrl: parsed.customBaseUrl || DEFAULT_AI_SETTINGS.customBaseUrl,
      customModelId: parsed.customModelId || DEFAULT_AI_SETTINGS.customModelId,
    };
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
}

export function saveAISettings(settings: AISettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function getProviderById(id: ProviderId): ProviderConfig {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
}

export function isValidProviderId(value: unknown): value is ProviderId {
  return (
    typeof value === "string" &&
    PROVIDERS.some((p) => p.id === value.trim())
  );
}

// Known same-provider/same-family fallback chains so runtime failures or retired model IDs
// stay within the same model family instead of silently switching providers.
const EXTRA_FAMILY_FALLBACKS: Partial<Record<ProviderId, Record<string, string[]>>> = {
  google: {
    "gemini-2.5-flash": ["gemini-2.5-flash-lite", "gemini-2.0-flash"],
    "gemini-2.5-flash-lite": ["gemini-2.5-flash", "gemini-2.0-flash-lite"],
    "gemini-2.5-pro": ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
  },
  deepseek: {
    "deepseek-reasoner": ["deepseek-chat", "deepseek-flash", "deepseek-v4-pro"],
    "deepseek-v4-pro": ["deepseek-flash", "deepseek-chat"],
    "deepseek-flash": ["deepseek-chat", "deepseek-v4-pro"],
    "deepseek-chat": ["deepseek-flash", "deepseek-reasoner"],
  },
  openai: {
    "gpt-4o": ["gpt-4o-mini"],
    "gpt-4o-mini": ["gpt-4o"],
    "gpt-4.1": ["gpt-4.1-mini", "gpt-4o-mini"],
    "gpt-4.1-mini": ["gpt-4o-mini"],
  },
  groq: {
    "openai/gpt-oss-120b": ["openai/gpt-oss-20b"],
    "openai/gpt-oss-20b": ["openai/gpt-oss-120b"],
  },
  xai: {
    "grok-3": ["grok-3-mini"],
    "grok-3-mini": ["grok-3"],
  },
  anthropic: {
    "claude-sonnet-4-5": ["claude-haiku-4-5"],
    "claude-haiku-4-5": ["claude-sonnet-4-5"],
  },
};

/**
 * Returns an ordered list of fallback model IDs within the SAME provider / model family
 * (never crossing to another provider).
 */
export function getSameFamilyFallbackModels(
  provider: ProviderId,
  modelId: string,
): string[] {
  const trimmed = modelId.trim();
  const lower = trimmed.toLowerCase();

  if (provider === "custom") {
    return [];
  }

  const cfg = PROVIDERS.find((p) => p.id === provider);
  if (!cfg) return [];

  const candidates: string[] = [];
  const seen = new Set<string>();
  if (lower) seen.add(lower);

  const pushUnique = (id: string) => {
    const clean = id.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) return;
    seen.add(key);
    candidates.push(clean);
  };

  // 1. Explicit same-family mapping for the requested model
  const explicit = EXTRA_FAMILY_FALLBACKS[provider]?.[lower];
  if (explicit) {
    for (const id of explicit) pushUnique(id);
  }

  // 2. For OpenRouter, prefer models from the same upstream vendor prefix first (e.g. google/*, openai/*)
  if (provider === "openrouter" && lower.includes("/")) {
    const vendorPrefix = `${lower.split("/")[0]}/`;
    for (const m of cfg.models) {
      if (m.id.toLowerCase().startsWith(vendorPrefix)) {
        pushUnique(m.id);
      }
    }
  }

  // 3. Remaining configured models within the same provider
  for (const m of cfg.models) {
    pushUnique(m.id);
  }

  return candidates;
}

export interface ResolvedModelSelection {
  provider: ProviderId;
  model: string;
  fallbacks: string[];
  usedFallback: boolean;
}

/**
 * Validates provider and model against PROVIDERS.
 * Defaults to Google / gemini-2.5-flash-lite ONLY when no valid provider is supplied.
 * When a valid provider is supplied with an invalid/missing model ID, falls back within
 * that same provider/model family.
 */
export function resolveModelWithFamilyFallback(
  provider?: string,
  modelId?: string,
): ResolvedModelSelection {
  const rawProvider = typeof provider === "string" ? provider.trim() : "";
  const rawModel = typeof modelId === "string" ? modelId.trim() : "";

  if (!isValidProviderId(rawProvider)) {
    const fallbackProvider = DEFAULT_AI_SETTINGS.provider;
    const fallbackModel = DEFAULT_AI_SETTINGS.model;
    return {
      provider: fallbackProvider,
      model: fallbackModel,
      fallbacks: getSameFamilyFallbackModels(fallbackProvider, fallbackModel),
      usedFallback: true,
    };
  }

  if (rawProvider === "custom") {
    const resolved = rawModel || DEFAULT_AI_SETTINGS.customModelId;
    return {
      provider: "custom",
      model: resolved,
      fallbacks: [],
      usedFallback: !rawModel,
    };
  }

  const cfg = getProviderById(rawProvider);
  const exactMatch = cfg.models.find(
    (m) => m.id.toLowerCase() === rawModel.toLowerCase(),
  );

  if (exactMatch) {
    return {
      provider: rawProvider,
      model: exactMatch.id,
      fallbacks: getSameFamilyFallbackModels(rawProvider, exactMatch.id),
      usedFallback: false,
    };
  }

  const sameFamily = getSameFamilyFallbackModels(rawProvider, rawModel);
  const chosenModel = sameFamily[0] ?? cfg.models[0]?.id ?? DEFAULT_AI_SETTINGS.model;

  return {
    provider: rawProvider,
    model: chosenModel,
    fallbacks: getSameFamilyFallbackModels(rawProvider, chosenModel),
    usedFallback: true,
  };
}
