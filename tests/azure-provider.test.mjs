import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceLoader } from './load-source.mjs';

const provider = sourceLoader()('db/ai-provider.ts');
const knowledge = sourceLoader({
  './runtime': { runtimeEnv: () => { throw new Error('unexpected database read'); } },
})('db/knowledge.ts');

function environment(t, values) {
  const names = ['AI_PROVIDER', 'AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_BASE_URL', 'AZURE_OPENAI_DEPLOYMENT',
    'OPENAI_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'API_KEY_ENCRYPTION_SECRET'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  for (const name of names) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
}

const azureEnvironment = {
  AI_PROVIDER: 'azure-openai',
  AZURE_OPENAI_API_KEY: 'azure-test-key-only',
  AZURE_OPENAI_BASE_URL: 'https://test-resource.openai.azure.com/openai/v1/',
  AZURE_OPENAI_DEPLOYMENT: 'gpt-6.2-sol',
};

test('Azure is explicit, uses only its environment key, and preserves the disable sentinel', async t => {
  environment(t, { ...azureEnvironment, GEMINI_API_KEY: 'legacy-google-only', OPENAI_API_KEY: 'sk-legacy-only' });
  for (const key of [undefined, 'opaque-azure-key', 'AIza-test', 'sk-proj-test', 'sk-ant-test']) {
    assert.equal(provider.aiProviderFromKey(key), 'azure-openai');
  }
  assert.equal(provider.configuredAiModel('AIza-test'), 'gpt-6.2-sol');
  assert.equal(await knowledge.getConfiguredGeminiApiKey({ gemini_api_key_encrypted: 'old-encrypted-key' }), 'azure-test-key-only');
  assert.equal(await knowledge.getConfiguredGeminiApiKey(null), 'azure-test-key-only');
  assert.equal(await knowledge.getConfiguredGeminiApiKey({ gemini_api_key_encrypted: '!disabled' }), undefined);
  assert.deepEqual(knowledge.configuredGeminiApiKeyStatus('old-encrypted-key'), {
    apiKeyConfigured: true, storedApiKeyConfigured: false, environmentApiKeyConfigured: true, apiKeyManagedByEnvironment: true,
  });
  assert.deepEqual(knowledge.configuredGeminiApiKeyStatus('!disabled'), {
    apiKeyConfigured: false, storedApiKeyConfigured: false, environmentApiKeyConfigured: true, apiKeyManagedByEnvironment: true,
  });
  delete process.env.AZURE_OPENAI_API_KEY;
  assert.equal(await knowledge.getConfiguredGeminiApiKey({ gemini_api_key_encrypted: 'old-encrypted-key' }), undefined);
  assert.equal(await knowledge.getConfiguredGeminiApiKey(null), undefined);
  assert.deepEqual(knowledge.configuredGeminiApiKeyStatus('old-encrypted-key', 'explicit-legacy-fallback'), {
    apiKeyConfigured: false, storedApiKeyConfigured: false, environmentApiKeyConfigured: false, apiKeyManagedByEnvironment: true,
  });
});

test('Azure requests use the deployed Responses endpoint and retain strict schemas without legacy parameters', t => {
  environment(t, azureEnvironment);
  const schema = { type: 'object', properties: { answer: { type: 'string' } } };
  const signal = new AbortController().signal;
  const request = provider.prepareAiRequest('legacy-key-must-not-leak', {
    method: 'POST', signal, headers: { 'x-goog-api-key': 'legacy-key-must-not-leak' },
    body: JSON.stringify({ model: 'gemini-ignored', store: true, system_instruction: 'shared rules', input: 'question',
      temperature: 0, top_p: 0.1, response_format: { schema } }),
  });
  assert.equal(request.provider, 'azure-openai');
  assert.equal(request.model, 'azure-openai/gpt-6.2-sol');
  assert.equal(request.url, 'https://test-resource.openai.azure.com/openai/v1/responses');
  assert.equal(request.init.method, 'POST');
  assert.strictEqual(request.init.signal, signal);
  assert.equal(request.init.redirect, 'error');
  assert.deepEqual(request.init.headers, { 'Content-Type': 'application/json', 'api-key': 'azure-test-key-only' });
  const body = JSON.parse(request.init.body);
  assert.equal(body.model, 'gpt-6.2-sol');
  assert.equal(body.instructions, 'shared rules');
  assert.equal(body.input, 'question');
  assert.equal(body.store, false);
  assert.deepEqual(body.reasoning, { effort: 'low' });
  assert.equal(body.temperature, undefined);
  assert.equal(body.top_p, undefined);
  assert.equal(body.text.format.strict, true);
  assert.equal(body.text.format.schema.additionalProperties, false);
  assert.deepEqual(body.text.format.schema.required, ['answer']);
  assert.equal(schema.additionalProperties, undefined);
  assert.doesNotMatch(JSON.stringify(request.init), /legacy-key-must-not-leak|gemini-ignored/);

  process.env.AZURE_OPENAI_BASE_URL = 'https://test-resource.services.ai.azure.com/openai/v1';
  assert.equal(provider.prepareAiRequest('azure-test-key-only', {}).url, 'https://test-resource.services.ai.azure.com/openai/v1/responses');
});

test('Azure fetch rejects redirects before forwarding its key to a second request', async t => {
  environment(t, azureEnvironment);
  let dispatches = 0;
  const dispatcher = {
    dispatch(_options, handler) {
      dispatches++;
      handler.onConnect(() => {});
      handler.onHeaders(307, [Buffer.from('location'), Buffer.from('https://redirect.invalid/credential-destination')], () => {}, 'Temporary Redirect');
      handler.onComplete([]);
      return true;
    },
  };
  const { init } = provider.prepareAiRequest('azure-test-key-only', { method: 'POST', redirect: 'follow' });
  // Exercise native fetch's redirect handling through a dispatcher that emits
  // a 307 without opening sockets or contacting any external service.
  await assert.rejects(fetch('https://fixture.invalid/start', { ...init, dispatcher }),
    error => error instanceof TypeError && error.cause?.message === 'unexpected redirect');
  assert.equal(dispatches, 1);
});

test('incomplete Azure configuration and unsafe endpoints fail before any provider network call', async t => {
  environment(t, azureEnvironment);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); throw new Error('unexpected network'); });
  const wrapper = sourceLoader({
    './knowledge': { knowledgeEnv: () => ({}) },
    './api-pricing': { readApiUsage: () => ({}) },
    './ai-provider': provider,
  })('db/api-usage.ts');
  const init = { headers: { 'x-goog-api-key': 'legacy-google-key' }, body: JSON.stringify({ input: 'question' }) };
  delete process.env.AZURE_OPENAI_API_KEY;
  await assert.rejects(wrapper.trackedGeminiJson('chat', init), /Azure OpenAI API key is unavailable/);
  process.env.AZURE_OPENAI_API_KEY = azureEnvironment.AZURE_OPENAI_API_KEY;
  delete process.env.AZURE_OPENAI_DEPLOYMENT;
  await assert.rejects(wrapper.trackedGeminiJson('chat', init), /AZURE_OPENAI_DEPLOYMENT is required/);
  process.env.AZURE_OPENAI_DEPLOYMENT = azureEnvironment.AZURE_OPENAI_DEPLOYMENT;
  for (const url of [undefined, 'http://test-resource.openai.azure.com/openai/v1/',
    'https://example.com/openai/v1/', 'https://test-resource.openai.azure.com.evil.invalid/openai/v1/',
    'https://test-resource.openai.azure.com/openai/v1/responses',
    'https://user:password@test-resource.openai.azure.com/openai/v1/',
    'https://test-resource.openai.azure.com:8443/openai/v1/',
    'https://test-resource.openai.azure.com/openai/v1/?api-key=not-a-real-key',
    'https://test-resource.openai.azure.com/openai/v1/#fragment']) {
    if (url === undefined) delete process.env.AZURE_OPENAI_BASE_URL;
    else process.env.AZURE_OPENAI_BASE_URL = url;
    await assert.rejects(wrapper.trackedGeminiJson('chat', init), /AZURE_OPENAI_BASE_URL must be an Azure HTTPS/);
  }
  assert.equal(calls.length, 0);
});

test('Azure normalization and tracking preserve usage and reject incomplete or refused answers', async t => {
  environment(t, azureEnvironment);
  const records = [];
  const usage = { input_tokens: 20, output_tokens: 8, output_tokens_details: { reasoning_tokens: 3 } };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://test-resource.openai.azure.com/openai/v1/responses');
    assert.equal(JSON.parse(init.body).model, 'gpt-6.2-sol');
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'answer' }] }], usage });
  });
  const wrapper = sourceLoader({
    './knowledge': { knowledgeEnv: () => ({ DB: { prepare: () => ({ bind: (...values) => ({ run: async () => records.push(values) }) }) } }) },
    './api-pricing': { readApiUsage: payload => ({ input: payload.usage.input_tokens, output: 5, thought: 3, cached: 0, estimatedUsd: null }) },
    './ai-provider': provider,
  })('db/api-usage.ts');
  const result = await wrapper.trackedGeminiJson('chat', { headers: { 'x-goog-api-key': 'azure-test-key-only' }, body: JSON.stringify({ input: 'private-question' }) });
  assert.equal(result.payload.steps[0].content[0].text, 'answer');
  assert.deepEqual(result.payload.usage, usage);
  assert.equal(records[0][2], 'azure-openai/gpt-6.2-sol');
  assert.equal(records[0][5], 20);
  assert.doesNotMatch(JSON.stringify(records), /azure-test-key-only|private-question/);
  for (const payload of [
    { status: 'incomplete', output: [{ content: [{ type: 'output_text', text: '{"partial":true}' }] }], usage },
    { status: 'completed', output: [{ content: [{ type: 'refusal', refusal: 'refused' }] }], usage },
  ]) {
    const normalized = provider.normalizeAiPayload(payload, 'azure-openai');
    assert.deepEqual(normalized.steps, []);
    assert.deepEqual(normalized.usage, usage);
    assert.ok(normalized.error);
  }
});

test('without the Azure selector legacy provider selection and stored-key priority stay unchanged', async t => {
  environment(t, { GEMINI_API_KEY: 'legacy-google-only', AZURE_OPENAI_API_KEY: 'unused-azure-only', API_KEY_ENCRYPTION_SECRET: 'test-encryption-only' });
  assert.equal(provider.aiProviderFromKey('AIza-test'), 'google');
  assert.equal(provider.aiProviderFromKey('sk-proj-test'), 'openai');
  assert.equal(provider.aiProviderFromKey('sk-ant-test'), 'anthropic');
  assert.equal(provider.prepareAiRequest('AIza-test', {}).url, 'https://generativelanguage.googleapis.com/v1/interactions');
  assert.equal(provider.prepareAiRequest('sk-proj-test', {}).url, 'https://api.openai.com/v1/responses');
  assert.equal(provider.prepareAiRequest('sk-ant-test', {}).url, 'https://api.anthropic.com/v1/messages');
  const stored = await knowledge.encryptConfiguredGeminiApiKey('stored-provider-test-key');
  assert.equal(await knowledge.getConfiguredGeminiApiKey({ gemini_api_key_encrypted: stored }), 'stored-provider-test-key');
  assert.equal(await knowledge.getConfiguredGeminiApiKey({ gemini_api_key_encrypted: null }), 'legacy-google-only');
  assert.deepEqual(knowledge.configuredGeminiApiKeyStatus(stored), {
    apiKeyConfigured: true, storedApiKeyConfigured: true, environmentApiKeyConfigured: true,
  });
});
