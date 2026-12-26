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
