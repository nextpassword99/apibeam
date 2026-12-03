export const providers = ['chatgpt', 'claude', 'zai', 'deepseek', 'google'] as const;

export type Provider = (typeof providers)[number];

export type ApiModel = {
  id: string;
  owned_by: string;
};

export const providerModels: Record<Provider, { id: string; name: string }[]> = {
  chatgpt: [{ id: 'gpt-4o', name: 'ChatGPT' }],
  claude: [{ id: 'claude-3-5-sonnet-latest', name: 'Claude' }],
  zai: [{ id: 'glm-4.5', name: 'z.ai' }],
  deepseek: [{ id: 'deepseek-chat', name: 'DeepSeek' }],
  google: [{ id: 'google-ai-mode', name: 'Google AI Mode' }],
};

const providerByModelId = new Map<string, Provider>(
  providers.flatMap((provider) => providerModels[provider].map(({ id }) => [id, provider] as [string, Provider]))
);

export const isProvider = (value: unknown): value is Provider =>
  typeof value === 'string' && providers.includes(value as Provider);

export const getProviderForRequest = (
  request: { provider?: unknown; model?: unknown },
  fallback: Provider
): Provider | null => {
  if (request.model !== undefined && request.model !== null) {
    if (typeof request.model !== 'string') return null;
    const provider = providerByModelId.get(request.model);
    return provider ?? null;
  }
  if (isProvider(request.provider)) return request.provider;
  return fallback;
};

export const buildRegisterModelsPayload = (roomId: string, provider: Provider) => ({
  roomId,
  provider,
  models: providerModels[provider],
});

export const buildClientResponsePayload = (
  roomId: string,
  requestId: unknown,
  message: unknown
) => ({ roomId, requestId, message });

export const normalizeModelsResponse = (payload: unknown): ApiModel[] => {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const uniqueModels = new Map<string, ApiModel>();
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const model = item as { id?: unknown; owned_by?: unknown };
    if (typeof model.id !== 'string' || !model.id.trim()) continue;
    uniqueModels.set(model.id, {
      id: model.id,
      owned_by: typeof model.owned_by === 'string' ? model.owned_by : 'unknown',
    });
  }
  return [...uniqueModels.values()];
};