const assert = require('node:assert/strict');
const test = require('node:test');
const { mockPolishLetter } = require('../public/js/letter-mock');

test('letter mock softens selected aggressive wording without inventing a new request', () => {
  const result = mockPolishLetter('너 때문에 너무 답답해. 같이 일정 정하고 싶어.');
  assert.match(result.draft, /이 상황에서 많이 답답한 마음이 들어/);
  assert.doesNotMatch(result.note, /감정|진단|추정/);
  assert.match(result.note, /일부 표현을 다듬었습니다/);
  assert.match(result.note, /Mock/);
  assert.equal(result.draft.includes('원문에 없는 마감일'), false);
});

test('letter mock marks ambiguous content for manual review', () => {
  const result = mockPolishLetter('그 내용은 잘 모르겠어.');
  assert.match(result.note, /직접 확인하고 수정해 주세요/);
  assert.equal(result.draft, '그 내용은 잘 모르겠어.');
});
