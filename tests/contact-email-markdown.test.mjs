import assert from 'node:assert/strict';
import test from 'node:test';
import { chatHarness, sourceLoader } from './load-source.mjs';

const { findBusinessEmail, findBusinessContact, findRegisteredContactDetails } = sourceLoader()('app/answer-contact.ts');
function contactKnowledge(email = 'impact@example.org') {
  return {
    sources: [
      { id: 'business-details-test', businessId: 'test', title: '사업 필수 정보', type: 'text', updatedAt: 2, url: null,
        parts: [{ id: '0', title: '사업 필수 정보', pages: [], text: `담당 부서: 사업지원팀\n이메일: ${email}\n연락처: 02-1234-5678` }] },
      { id: 'doc', businessId: 'test', title: '사업 안내문', type: 'pdf', updatedAt: 1, url: 'https://example.org/guide',
        parts: [{ id: '0', title: '사업 문의처', pages: [3], text: `사업 담당자 문의\n전화번호: 02-1234-5678\n이메일: \`${email}\`` }] },
    ], conflicts: [], withheldParts: 0,
  };
}

test('plain metadata and the same Markdown code address resolve to one verified business email', () => {
  const knowledge = contactKnowledge();
  assert.equal(findBusinessEmail(knowledge, '02-1234-5678'), 'impact@example.org');
  assert.equal(findBusinessContact(knowledge).email, 'impact@example.org');
  knowledge.sources[1].parts[0].text = '사업 담당자 문의\n전화번호: 02-1234-5678\n이메일: ``impact@example.org``';
  assert.equal(findBusinessEmail(knowledge, '02-1234-5678'), 'impact@example.org');
});

test('Markdown normalization still rejects conflicting addresses and unrelated contact blocks', () => {
  const knowledge = contactKnowledge();
  knowledge.sources[1].parts[0].text = '사업 담당자 문의\n전화번호: 02-1234-5678\n이메일: `different@example.org`';
  assert.equal(findBusinessEmail(knowledge, '02-1234-5678'), null);
  const unrelated = contactKnowledge();
  unrelated.sources[0].parts[0].text = '담당 부서: 사업지원팀\n연락처: 02-1234-5678';
  unrelated.sources[1].parts[0].text = '다른 부서 문의\n전화번호: 02-9876-5432\n이메일: `other@example.org`\n\n후원 문의\n전화번호: 02-1234-5678\n이메일: `donation@example.org`';
  assert.equal(findBusinessEmail(unrelated, '02-1234-5678'), null);
  const conflicting = contactKnowledge();
  conflicting.conflicts = [{ left: { quote: '이메일: `impact@example.org`' }, right: { quote: '이메일: changed@example.org' } }];
  assert.equal(findBusinessEmail(conflicting, '02-1234-5678'), null);
});

test('registered contact lookup accepts balanced code formatting around the registered fields', () => {
  const knowledge = contactKnowledge();
  knowledge.sources[0].parts[0].text = '담당 부서: 사업지원팀\n이메일: `impact@example.org`\n연락처: `02-1234-5678`';
  const registered = findRegisteredContactDetails(knowledge, 'test');
  assert.equal(registered.email, 'impact@example.org');
  assert.equal(registered.phone, '02-1234-5678');
});

test('an email with a formatted local part remains withheld when its source quotation conflicts', () => {
  const knowledge = contactKnowledge();
  knowledge.sources = [knowledge.sources[1]];
  knowledge.sources[0].parts[0].text = '사업 담당자 문의\n전화번호: 02-1234-5678\n이메일: `impact`@example.org';
  assert.equal(findBusinessEmail(knowledge, '02-1234-5678'), 'impact@example.org');
  knowledge.conflicts = [{ left: { quote: '이메일: `impact`@example.org' }, right: { quote: '이메일: changed@example.org' } }];
  assert.equal(findBusinessEmail(knowledge, '02-1234-5678'), null);
});

test('ordinary reviewed answers receive the verified email instead of a false missing-contact claim', async () => {
  const h = chatHarness({ knowledge: contactKnowledge(), settings: { showSources: true },
    draft: { decision: 'consult', resolution: 'missing_policy', text: '해당 비용의 지원 여부는 자료만으로 확정하기 어려워 사업 담당자 확인이 필요해요.' } });
  const result = await h.ask({ question: '이 치료비도 지원받을 수 있나요?' });
  assert.equal(result.status, 200);
  assert.match(result.payload.answer.text, /이메일: impact@example\.org\n전화번호: 02-1234-5678/);
  assert.doesNotMatch(result.payload.answer.text, /이메일: 등록 자료에서 확인되지 않음|`impact/);
  const reviewedText = JSON.parse(h.reviewRequests[0].input).candidate.displayedText;
  assert.match(reviewedText, /이메일: impact@example\.org/);
  assert.equal(h.reviewRequests.length, 1);
});

test('applicant email masking remains in effect while validated business contacts remain visible', async () => {
  const h = chatHarness({ knowledge: contactKnowledge(),
    draft: { decision: 'consult', resolution: 'missing_policy', text: '해당 비용의 지원 여부는 사업 담당자 확인이 필요해요.' } });
  const result = await h.ask({ question: '이 치료비도 지원받나요? 제 이메일은 applicant@example.net이에요.' });
  assert.equal(result.status, 200);
  assert.doesNotMatch(JSON.stringify({ requests: h.requests, reviews: h.reviewRequests, records: h.records, result }), /applicant@example\.net/);
  assert.match(JSON.stringify(h.requests), /이메일 숨김/);
  assert.match(result.payload.answer.text, /impact@example\.org/);
});
