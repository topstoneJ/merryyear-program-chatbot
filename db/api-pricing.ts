// Resolve links from the model used, never from the currently connected API alone.
export function modelPricingInfo(model: string, apiProvider?: string | null) {
  if (apiProvider === "azure-openai" || model.toLowerCase().startsWith("azure-openai/")) {
    return { provider: "Microsoft Azure OpenAI", pricingUrl: "https://azure.microsoft.com/pricing/details/cognitive-services/openai-service/" };
  }
  const id = model.toLowerCase().replace(/^(google|anthropic|openai)\//, "").replace(/^models\//, "");
  if (id.startsWith("gemini-")) return { provider: "Google", pricingUrl: "https://ai.google.dev/gemini-api/docs/pricing" };
  if (id.startsWith("claude-")) return { provider: "Anthropic", pricingUrl: "https://platform.claude.com/docs/en/about-claude/pricing" };
  if (/^(gpt-|chatgpt-|o\d(?:-|$))/.test(id)) return { provider: "OpenAI", pricingUrl: "https://developers.openai.com/api/docs/pricing" };
  return { provider: null, pricingUrl: null };
}
// Standard paid-tier USD / million tokens, verified 2026-09-03.
export function modelRates(model: string, at = Date.now(), apiProvider?: string | null) {
  // Azure prices depend on the deployment's region and type. Keep them unknown
  // until verified for that deployment rather than using OpenAI direct prices.
  if (apiProvider === "azure-openai" || model.toLowerCase().startsWith("azure-openai/")) return null;
  // Gemini 4 Hydrogen standard paid tier, verified 2026-11-23: https://aistudio.google.com/docs/pricing#gemini-4-hydrogen
  if (model === "gemini-4-hydrogen") return { input: 1.5, output: 7.5, cached: 0.075 };
  if (model === "gemini-3.8-flash") return at < Date.UTC(2027, 0, 1) ? { input: 0.75, output: 3.75, cached: 0.075 } : { input: 1.5, output: 7.5, cached: 0.15 };
  if (model === "gpt-5.4") return { input: 2.5, output: 15, cached: 0.25 };
  if (model === "gpt-5.4-mini") return { input: 0.75, output: 4.5, cached: 0.075 };
  if (model === "gpt-5.4-nano") return { input: 0.2, output: 1.25, cached: 0.02 };
  // Anthropic standard global Messages pricing, verified 2026-09-17.
  if (model === "claude-sonnet-4-6") return { input: 3, output: 15, cached: 0.3 };
  return null;
}
function tokenCount(value: unknown): number | null { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null; }
export function readApiUsage(payload: unknown, model: string, at: number) {
  const data = payload as { usage?: Record<string, unknown>; interaction?: { usage?: Record<string, unknown> } } | null;
  const usage = data?.usage || data?.interaction?.usage;
  if (model.startsWith("claude-")) {
    const base = tokenCount(usage?.input_tokens), output = tokenCount(usage?.output_tokens);
    const cached = usage && base !== null ? tokenCount(usage.cache_read_input_tokens) ?? 0 : null;
    const writes = tokenCount(usage?.cache_creation_input_tokens) ?? 0;
    const creation = usage?.cache_creation as Record<string, unknown> | undefined;
    const hourWrites = Math.min(writes, tokenCount(creation?.ephemeral_1h_input_tokens) ?? 0);
    const input = base === null ? null : base + (cached || 0) + writes;
    const rates = modelRates(model, at);
    const estimatedUsd = rates && base !== null && output !== null
      ? (base * rates.input + (cached || 0) * rates.cached + ((writes - hourWrites) * 1.25 + hourWrites * 2) * rates.input + output * rates.output) / 1_000_000 : null;
    return { input, output, thought: usage ? 0 : null, cached, estimatedUsd };
  }
  const input = tokenCount(usage?.total_input_tokens) ?? tokenCount(usage?.input_tokens) ?? tokenCount(usage?.prompt_tokens);
  const rawOutput = tokenCount(usage?.total_output_tokens) ?? tokenCount(usage?.output_tokens) ?? tokenCount(usage?.completion_tokens);
  const outputDetails = usage?.output_tokens_details as Record<string, unknown> | undefined;
  const inputDetails = usage?.input_tokens_details as Record<string, unknown> | undefined;
  const thought = usage ? tokenCount(usage.total_thought_tokens) ?? tokenCount(outputDetails?.reasoning_tokens) ?? 0 : null;
  const output = rawOutput === null ? null : Math.max(0, rawOutput - (usage?.output_tokens !== undefined ? thought || 0 : 0));
  const cached = usage && input !== null ? Math.min(input, tokenCount(usage.total_cached_tokens) ?? tokenCount(inputDetails?.cached_tokens) ?? tokenCount(usage.prompt_tokens_details && (usage.prompt_tokens_details as Record<string, unknown>).cached_tokens) ?? 0) : null;
  const rates = modelRates(model, at);
  const estimatedUsd = rates && input !== null && output !== null ? ((input - (cached || 0)) * rates.input + (cached || 0) * rates.cached + (output + (thought || 0)) * rates.output) / 1_000_000 : null;
  return { input, output, thought, cached, estimatedUsd };
}
export function koreanDayBounds(at = Date.now()) {
  const date = new Date(at + 9 * 60 * 60 * 1000);
  const year = date.getUTCFullYear(), month = date.getUTCMonth(), day = date.getUTCDate();
  const start = Date.UTC(year, month, day) - 9 * 60 * 60 * 1000;
  return { key: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`, label: `${year}년 ${month + 1}월 ${day}일`, start, end: start + 24 * 60 * 60 * 1000 };
}
export function selectedDayBounds(value: string | null, at = Date.now()) {
  if (value === null) return koreanDayBounds(at);
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return null;
  const year = Number(value.slice(0, 4)), month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10));
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (year < 2000 || candidate.getUTCFullYear() !== year || candidate.getUTCMonth() !== month - 1 || candidate.getUTCDate() !== day || value > koreanDayBounds(at).key) return null;
  const start = Date.UTC(year, month - 1, day) - 9 * 60 * 60 * 1000;
  return { key: value, label: `${year}년 ${month}월 ${day}일`, start, end: start + 24 * 60 * 60 * 1000 };
}

export function selectedRangeBounds(fromValue: string | null, toValue: string | null, at = Date.now()) {
  const today = koreanDayBounds(at).key;
  if (!fromValue || !toValue) return null;
  const from = selectedDayBounds(fromValue, at), to = selectedDayBounds(toValue, at);
  if (!from || !to || fromValue > toValue || toValue > today) return null;
  const limit = new Date(`${fromValue}T00:00:00Z`);
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  if (toValue > limit.toISOString().slice(0, 10)) return null;
  return { key: `${fromValue}~${toValue}`, label: `${fromValue} ~ ${toValue}`, start: from.start, end: to.end };
}
