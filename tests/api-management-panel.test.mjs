import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
function harness(t) {
  const states = [], effects = [], pending = [];
  let cursor = 0, updates = 0;
  const jsx = (type, props) => ({ type, props });
  const Component = sourceLoader({
    react: {
      useState(initial) {
        const i = cursor++;
        if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
        return [states[i], value => { updates++; states[i] = typeof value === 'function' ? value(states[i]) : value; }];
      },
      useEffect(run, deps) {
        const i = cursor++, previous = effects[i];
        if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
          pending.push(() => { previous?.cleanup?.(); effects[i] = { deps, cleanup: run() }; });
        }
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
  })('app/settings/api-management-panel.tsx').default;
  const requests = [];
  t.mock.method(globalThis, 'fetch', (url, init) => new Promise((resolve, reject) => requests.push({ url, init, resolve, reject })));
  function render() { cursor = 0; const tree = Component(); pending.splice(0).forEach(commit => commit()); return tree; }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of [node.props?.children].flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
    return null;
  }
  function text(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (typeof node !== 'object') return String(node);
    return [node.props?.children].flat(Infinity).map(text).join('');
  }
  return { requests, render, find, text, updateCount: () => updates,
    unmount() { effects.forEach(effect => effect?.cleanup?.()); },
    setDate(value) { find(render(), node => node.props?.['aria-label'] === '시작일').props.onChange({ target: { value } }); return render(); },
  };
}
const usage = model => ({ model, provider:'OpenAI', apiKeyConfigured:true, storedApiKeyConfigured:true, environmentApiKeyConfigured:false,
  rates:null, pricingUrl:null, totals:{requests:1,failed:0,inputTokens:10,outputTokens:5,thoughtTokens:0,cachedTokens:0,estimatedUsd:0,unpriced:0}, models:[],breakdown:[] });

test('date changes abort the old request and late results cannot replace the latest period', async t => {
  const h=harness(t);h.render();
  h.setDate('2024-02-01');
  assert.equal(h.requests.length,2);assert.equal(h.requests[0].init.signal.aborted,true);
  assert.equal(h.requests[1].init.signal.aborted,false);
  h.requests[1].resolve(Response.json(usage('latest-model')));await flush();
  assert.match(h.text(h.render()),/latest-model/);
  h.requests[0].resolve(Response.json(usage('stale-model')));await flush();
  const text=h.text(h.render());assert.match(text,/latest-model/);assert.doesNotMatch(text,/stale-model/);
});

test('late failures and unmounted requests do not update panel state', async t => {
  const h=harness(t);h.render();h.setDate('2024-03-01');
  h.requests[1].resolve(Response.json(usage('latest-model')));await flush();
  const updates=h.updateCount();h.requests[0].reject(new Error('stale error'));await flush();
  assert.equal(h.updateCount(),updates);assert.doesNotMatch(h.text(h.render()),/stale error/);
  h.setDate('2024-04-01');h.unmount();const afterUnmount=h.updateCount();
  assert.equal(h.requests[2].init.signal.aborted,true);
  h.requests[2].resolve(Response.json(usage('after-unmount')));await flush();
  assert.equal(h.updateCount(),afterUnmount);
});

test('refresh immediately hides the old result and a failed request can be retried', async t => {
  const h=harness(t);h.render();h.requests[0].resolve(Response.json(usage('old-model')));await flush();
  h.find(h.render(),node=>node.type==='button' && node.props.children==='새로고침').props.onClick();
  const loading=h.render();assert.match(h.text(loading),/불러오는 중/);assert.doesNotMatch(h.text(loading),/old-model/);
  h.requests[1].reject(new Error('network failure'));await flush();
  assert.match(h.text(h.render()),/network failure/);
  h.find(h.render(),node=>node.type==='button' && node.props.children==='새로고침').props.onClick();
  assert.doesNotMatch(h.text(h.render()),/network failure/);
  h.requests[2].resolve(Response.json(usage('recovered-model')));await flush();
  assert.match(h.text(h.render()),/recovered-model/);
});

test('saving a key refreshes the latest selected dates, not dates captured when saving began', async t => {
  const h=harness(t);h.render();h.requests[0].resolve(Response.json(usage('before-save')));await flush();
  h.find(h.render(),node=>node.type==='input' && node.props.type==='password').props.onChange({target:{value:'sk-test'}});
  const saving=h.find(h.render(),node=>node.type==='button' && node.props.children==='API 키 저장').props.onClick();
  assert.equal(h.requests[1].init.method,'PATCH');
  h.setDate('2024-05-01');assert.equal(h.requests.length,3);
  h.requests[1].resolve(Response.json({apiKeyConfigured:true}));await saving;await flush();h.render();
  assert.equal(h.requests[2].init.signal.aborted,true);assert.match(h.requests[3].url,/from=2024-05-01/);
  h.requests[3].resolve(Response.json(usage('new-key-model')));await flush();
  assert.match(h.text(h.render()),/new-key-model/);
});

test('usage from multiple API models remains visible with per-model tokens and fees', async t => {
  const h=harness(t);h.render();
  const accumulated=usage('gpt-5.4-mini');
  accumulated.totals={requests:3,failed:0,inputTokens:4000,outputTokens:600,thoughtTokens:100,cachedTokens:0,estimatedUsd:1.25,unpriced:0};
  accumulated.models=[
    {model:'gemini-3.8-flash',provider:'Google',pricingUrl:'https://example.com/google',requests:1,inputTokens:1000,outputTokens:100,thoughtTokens:0,estimatedUsd:0.25,unmeasured:0,unpriced:0},
    {model:'gpt-5.4-mini',provider:'OpenAI',pricingUrl:'https://example.com/openai',requests:2,inputTokens:3000,outputTokens:500,thoughtTokens:100,estimatedUsd:1,unmeasured:0,unpriced:0},
  ];
  h.requests[0].resolve(Response.json(accumulated));await flush();
  const text=h.text(h.render());
  assert.match(text,/gemini-3\.8-flash/);assert.match(text,/gpt-5\.4-mini/);
  assert.match(text,/4,000/);assert.match(text,/700/);assert.match(text,/\$1\.2500/);
});

test('Azure environment management hides manual key controls and shows its provider', async t => {
  const h=harness(t);h.render();
  h.requests[0].resolve(Response.json({...usage('gpt-6.2-sol'),apiProvider:'azure-openai',provider:'Microsoft Azure OpenAI',apiKeyManagedByEnvironment:true,environmentApiKeyConfigured:true,storedApiKeyConfigured:false}));await flush();
  const tree=h.render();
  assert.match(h.text(tree),/Microsoft Azure OpenAI API 연결됨/);
  assert.match(h.text(tree),/서버 환경 설정에서 관리합니다/);
  assert.equal(h.find(tree,node=>node.type==='input' && node.props.type==='password'),null);
  assert.equal(h.find(tree,node=>node.type==='button' && node.props.children==='API 키 삭제'),null);
});

test('a disabled Azure connection can be re-enabled without submitting a manual key', async t => {
  const h=harness(t);h.render();
  h.requests[0].resolve(Response.json({...usage('gpt-6.2-sol'),apiKeyManagedByEnvironment:true,apiKeyConfigured:false,apiKeyDisabled:true,environmentApiKeyConfigured:true,storedApiKeyConfigured:false}));await flush();
  const enable=h.find(h.render(),node=>node.type==='button' && node.props.children==='Azure API 연결 다시 사용');
  assert.equal(enable.props.disabled,false);
  const pending=enable.props.onClick();
  assert.equal(h.requests[1].init.method,'PATCH');
  assert.deepEqual(JSON.parse(h.requests[1].init.body),{useEnvironment:true});
  h.requests[1].resolve(Response.json({apiKeyConfigured:true}));await pending;await flush();
  assert.match(h.text(h.render()),/서버에 설정된 Azure API 연결을 다시 사용합니다/);
});
