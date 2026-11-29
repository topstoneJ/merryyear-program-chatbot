import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceLoader } from './load-source.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
const answer = text => ({ text, source: 'source', page: 1, confidence: 90 });

function harness(t) {
  const states = [], effects = [], pending = [], replies = [], requests = [];
  let cursor = 0;
  const jsx = (type, props) => ({ type, props });
  const previousWindow = globalThis.window;
  globalThis.window = { location: { search: '' }, localStorage: { getItem: () => null }, addEventListener() {}, removeEventListener() {} };
  t.after(() => { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; });
  const Component = sourceLoader({
    react: {
      Fragment: 'fragment',
      useState(initial) {
        const i = cursor++;
        if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
        return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
      },
      useRef(initial) { const i = cursor++; return states[i] ||= { current: initial }; },
      useMemo: factory => factory(),
      useEffect(run, deps) {
        const i = cursor++, previous = effects[i];
        if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
          pending.push(() => { previous?.cleanup?.(); effects[i] = { deps, cleanup: run() }; });
        }
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    './answer-text': { default: () => null },
    './admin-guide': { ADMIN_GUIDE_BUSINESS_ID: '__guide', ADMIN_GUIDE_BUSINESS_NAME: '운영 가이드' },
    './resident-number': { maskPersonalInformation: value => value },
    './browser-branding': { syncBrowserBranding() {} },
    './privacy-policy': { resolvePrivacyPolicy: () => '' },
  })('app/home-client.tsx').HomeClient;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/businesses') return Response.json({ businesses: [{ id: 'business', name: '테스트 사업' }] });
    if (url.startsWith('/api/faq?')) return Response.json({ questions: [] });
    if (url.startsWith('/api/business-link?')) return Response.json({ url: '' });
    assert.equal(url, '/api/chat');
    requests.push(JSON.parse(init.body));
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const initialSettings = { organizationName: '기관', contact: '', logoUrl: '', mainHeadline: '제목', mainSubcopy: '', chatbotGreeting: '안내', primaryColor: '#000000', chatPlaceholder: '질문' };
  function render() { cursor = 0; const tree = Component({ initialSettings }); pending.splice(0).forEach(commit => commit()); return tree; }
  function findAll(node, predicate, results = []) {
    if (!node || typeof node !== 'object') return results;
    if (predicate(node)) results.push(node);
    for (const child of [node.props?.children].flat(Infinity)) findAll(child, predicate, results);
    return results;
  }
  function text(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (typeof node !== 'object') return String(node);
    return [node.props?.children].flat(Infinity).map(text).join('');
  }
  return {
    requests, render, text,
    answers: tree => findAll(tree, node => node.type?.name === 'AnswerReveal').map(node => node.props.answer.text),
    input: tree => findAll(tree, node => node.props?.id === 'question')[0],
    async ready() { render(); await flush(); render(); await flush(); return render(); },
    async ask(question, reply) {
      replies.push(reply);
      findAll(render(), node => node.props?.id === 'question')[0].props.onChange({ target: { value: question } });
      findAll(render(), node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} });
      await flush();
      return render();
    },
  };
}

test('public chat explains AI rate limits and verification failures without displaying server error text', async t => {
  const h = harness(t); await h.ready();
  let tree = await h.ask('첫 질문', Response.json({ code: 'ai_rate_limit', error: 'raw upstream token-secret' }, { status: 429 }));
  assert.match(h.answers(tree)[0], /요청 한도에 도달했습니다/);
  assert.match(h.answers(tree)[0], /사업 지원 여부와 관계없는 일시적인 오류/);
  tree = await h.ask('다시 질문', Response.json({ code: 'answer_verification_failed', error: 'raw unverified model output' }, { status: 502 }));
  assert.match(h.answers(tree)[1], /답변의 정확성을 확인하지 못했습니다/);
  assert.match(h.answers(tree)[1], /지원 불가나 사업 기준 부재를 뜻하지 않습니다/);
  assert.doesNotMatch(h.answers(tree).join(' '), /raw|token-secret|unverified model/);
  assert.deepEqual(h.requests[1].history, []);
  assert.equal(h.input(tree).props.disabled, false);
});

test('unknown backend errors, network errors, and malformed responses retain the generic public message', async t => {
  const h = harness(t); await h.ready();
  for (const reply of [
    Response.json({ code: 'unknown_provider_error', error: 'secret provider diagnostics' }, { status: 502 }),
    new Error('secret network diagnostics'),
    new Response('secret invalid JSON', { status: 502 }),
  ]) await h.ask('질문', reply);
  assert.equal(h.answers(h.render()).length, 3);
  for (const text of h.answers(h.render())) assert.equal(text, '답변을 만드는 중 문제가 생겼어요. 잠시 후 다시 질문해 주세요.');
  for (const request of h.requests) assert.deepEqual(request.history, []);
});

test('a failed answer is excluded from subsequent assistant history while earlier verified answers remain', async t => {
  const h = harness(t); await h.ready();
  await h.ask('신청 방법은?', Response.json({ answer: answer('온라인으로 신청합니다.') }));
  await h.ask('확인 실패 질문', Response.json({ code: 'answer_verification_failed' }, { status: 502 }));
  await h.ask('다음 질문', Response.json({ answer: answer('자료를 확인해 주세요.') }));
  assert.deepEqual(h.requests[2].history, [{ question: '신청 방법은?', answer: '온라인으로 신청합니다.' }]);
});

test('the daily question limit still removes the unfinished response and locks further questions', async t => {
  const h = harness(t); await h.ready();
  const tree = await h.ask('질문', Response.json({ code: 'daily_question_limit', error: 'untrusted error' }, { status: 429 }));
  assert.equal(h.input(tree).props.disabled, true);
  assert.deepEqual(h.answers(tree), []);
  assert.match(h.text(tree), /오늘은 너무 많이 질문하셨어요. 내일 다시 해주세요/);
  assert.doesNotMatch(h.text(tree), /untrusted error/);
});
