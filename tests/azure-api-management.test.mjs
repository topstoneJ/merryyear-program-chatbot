import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceLoader } from './load-source.mjs';

function azureMode(t) {
  const previous = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = 'azure-openai';
  t.after(() => { if (previous === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = previous; });
}
function harness(stored = 'encrypted-legacy-key') {
  const writes = [];
  const DB = { prepare(sql) { return {
    first: async () => ({ gemini_api_key_encrypted: stored }),
    bind: (...args) => ({ run: async () => { writes.push({ sql, args }); stored = args[0]; } }),
  }; } };
  const route = sourceLoader({
    '@/app/admin-session': { requireAdminApi: async () => null },
    '@/db/knowledge': {
      ensureKnowledgeSchema: async () => DB,
      GEMINI_API_KEY_DISABLED: '!disabled',
      configuredGeminiApiKeyStatus: value => ({ apiKeyConfigured: value !== '!disabled', apiKeyManagedByEnvironment: true }),
      encryptConfiguredGeminiApiKey: async () => { throw new Error('must not encrypt manual keys in Azure mode'); },
    },
  })('app/api/api-management/route.ts');
  return { route, writes };
}
const patch = body => new Request('https://test/api/api-management', { method: 'PATCH', body: JSON.stringify(body) });

test('Azure management metadata identifies the provider without exposing or reclassifying a saved key', async t => {
  azureMode(t);
  const previous = process.env.AZURE_OPENAI_DEPLOYMENT;
  process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-6.2-sol';
  t.after(() => { if (previous === undefined) delete process.env.AZURE_OPENAI_DEPLOYMENT; else process.env.AZURE_OPENAI_DEPLOYMENT = previous; });
  const DB = { prepare(sql) {
    const result = {
      first: async () => sql.includes('SELECT gemini_api_key_encrypted') ? { gemini_api_key_encrypted: 'encrypted-legacy-key' } : null,
      all: async () => ({ results: [] }),
    };
    return { ...result, bind: () => result };
  } };
  const route = sourceLoader({
    '@/app/admin-session': { requireAdminApi: async () => null },
    '@/db/knowledge': {
      ensureKnowledgeSchema: async () => DB, GEMINI_API_KEY_DISABLED: '!disabled',
      getConfiguredGeminiApiKey: async () => 'azure-key-test-only',
      configuredGeminiApiKeyStatus: () => ({ apiKeyConfigured: true, storedApiKeyConfigured: false, environmentApiKeyConfigured: true, apiKeyManagedByEnvironment: true }),
    },
  })('app/api/api-management/route.ts');
  const response = await route.GET(new Request('https://test/api/api-management?from=2024-01-01&to=2024-01-01'));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.apiProvider, 'azure-openai');
  assert.equal(payload.provider, 'Microsoft Azure OpenAI');
  assert.equal(payload.model, 'gpt-6.2-sol');
  assert.equal(payload.apiKeyManagedByEnvironment, true);
  assert.equal(payload.rates, null);
  assert.doesNotMatch(JSON.stringify(payload), /azure-key-test-only|encrypted-legacy-key/);
});

test('Azure environment management blocks manual key replacement and deletion without changing the saved legacy key', async t => {
  azureMode(t);
  const { route, writes } = harness();
  assert.equal((await route.PATCH(patch({ apiKey: 'manual-key' }))).status, 409);
  assert.equal((await route.DELETE()).status, 409);
  assert.equal((await route.PATCH(patch({ useEnvironment: true }))).status, 409);
  assert.equal(writes.length, 0);
});

test('Azure re-enable clears only a preexisting disabled sentinel and rejects combined key replacement', async t => {
  azureMode(t);
  const { route, writes } = harness('!disabled');
  assert.equal((await route.PATCH(patch({ useEnvironment: true, apiKey: 'manual-key' }))).status, 409);
  assert.equal(writes.length, 0);
  const response = await route.PATCH(patch({ useEnvironment: true }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).apiKeyConfigured, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].args[0], null);
});

test('the legacy settings endpoint also rejects a manual Azure key before reading or writing settings', async t => {
  azureMode(t);
  let reads = 0;
  const route = sourceLoader({
    '@/app/admin-session': { requireAdminApi: async () => null },
    '@/app/branding': {}, '@/app/favicon-image': {}, '@/app/public-settings': {},
    '@/db/knowledge': { ensureKnowledgeSchema: async () => { reads++; throw new Error('must not access settings'); } },
  })('app/api/settings/route.ts');
  const form = new FormData(); form.set('apiKey', 'manual-key');
  const result = await route.PATCH(new Request('https://test/api/settings', { method: 'PATCH', body: form }));
  assert.equal(result.status, 409);
  assert.equal(reads, 0);
});

test('Azure usage keeps token counts, Microsoft pricing links, and an unknown estimate separate from OpenAI direct prices', () => {
  const pricing = sourceLoader()('db/api-pricing.ts');
  assert.equal(pricing.modelPricingInfo('azure-openai/gpt-6.2-sol').provider, 'Microsoft Azure OpenAI');
  assert.match(pricing.modelPricingInfo('gpt-6.2-sol', 'azure-openai').pricingUrl, /^https:\/\/azure\.microsoft\.com\/pricing\//);
  assert.equal(pricing.modelPricingInfo('gpt-5.4').provider, 'OpenAI');
  assert.equal(pricing.modelRates('gpt-5.4', Date.now(), 'azure-openai'), null);
  const usage = pricing.readApiUsage({ usage: { input_tokens: 100, output_tokens: 30, output_tokens_details: { reasoning_tokens: 10 } } }, 'azure-openai/gpt-6.2-sol', Date.now());
  assert.deepEqual(usage, { input: 100, output: 20, thought: 10, cached: 0, estimatedUsd: null });
});

test('Azure privacy refresh returns a draft with global processing disclosure while retaining other saved sections', () => {
  const policy = sourceLoader()('app/privacy-policy.ts');
  const saved = policy.DEFAULT_PRIVACY_POLICY.replace('4. 제3자 제공', '4. 제3자 제공\n기관이 확정한 문구');
  const draft = policy.refreshPrivacyPolicyDraft(saved, { server: 'Microsoft Azure App Service', region: 'Korea Central', apiProvider: 'Microsoft Azure OpenAI', apiModel: 'gpt-6.2-sol' });
  assert.match(draft, /Microsoft Azure OpenAI API\(gpt-6\.2-sol\)/);
  assert.match(draft, /Global Standard[^\n]+한국 외 Azure 지역에서 처리될 수 있습니다/);
  assert.match(draft, /기관이 확정한 문구/);
  assert.match(draft, /store: false/);
  assert.doesNotMatch(saved, /Microsoft Azure OpenAI API/);
});
