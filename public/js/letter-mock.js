(function attachLetterMock(root) {
  function mockPolishLetter(raw) {
    let draft = String(raw).trim();
    const replacements = [
      [/너무 답답해/g, '많이 답답한 마음이 들어'], [/진짜 짜증나/g, '속상한 마음이 들어'],
      [/짜증나/g, '속상해'], [/최악이야/g, '아쉬움이 커'],
      [/왜 안 했어\??/g, '혹시 진행이 어려웠던 이유를 들을 수 있을까?'],
      [/당장 해/g, '가능한 일정을 함께 정하고 싶어'], [/너 때문에/g, '이 상황에서'],
      [/말도 안 돼/g, '제 입장에서는 이해하기 어려운 부분이 있어']
    ];
    for (const [pattern, replacement] of replacements) draft = draft.replace(pattern, replacement);
    const changed = draft !== String(raw).trim();
    const note = changed
      ? '규칙 기반 Mock으로 일부 표현을 다듬었습니다. 의미가 맞는지 직접 확인하고 수정해 주세요.'
      : '규칙 기반 Mock에서 바꿀 표현을 찾지 못했습니다. 의미를 직접 확인하고 수정해 주세요.';
    return { draft, note };
  }
  root.mockPolishLetter = mockPolishLetter;
  if (typeof module !== 'undefined' && module.exports) module.exports = { mockPolishLetter };
})(typeof window === 'undefined' ? globalThis : window);
