const { parse } = require('csv-parse/sync');

class KakaoCsvError extends Error {}

function parseTimestamp(value) {
  const stamp = value.trim()
    .replace(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*/, '$1-$2-$3 ')
    .replace(/^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\.\s*/, '$1-$2-$3 ');
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T]+(?:(오전|오후)\s*)?(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(stamp);
  if (!match) return null;
  const [, year, month, day, meridiem, hour, minute, second = '0', fraction = '', zone] = match;
  const hours = Number(hour);
  if (+year < 100 || hours > 23 || +minute > 59 || +second > 59 ||
      (meridiem && (hours < 1 || hours > 12))) return null;
  const clockHour = meridiem ? hours % 12 + (meridiem === '오후' ? 12 : 0) : hours;
  const date = new Date(Date.UTC(+year, month - 1, +day, clockHour, +minute, +second, Number(fraction.padEnd(3, '0'))));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== +day) return null;

  let offsetMinutes = 9 * 60; // KakaoTalk timestamps without an offset use Korea Standard Time.
  if (zone === 'Z') offsetMinutes = 0;
  else if (zone) {
    const offsetHours = Number(zone.slice(1, 3));
    const minutes = Number(zone.slice(-2));
    if (offsetHours > 23 || minutes > 59) return null;
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (offsetHours * 60 + minutes);
  }
  return new Date(date.getTime() - offsetMinutes * 60_000).toISOString();
}

function parseKakaoCsv(text) {
  if (text.includes('\0')) {
    throw new KakaoCsvError('CSV를 UTF-8로 저장한 뒤 다시 선택해 주세요.');
  }
  let rows;
  try {
    rows = parse(text, { bom: true, raw: true, relax_column_count: true });
  } catch {
    throw new KakaoCsvError('CSV의 쉼표나 따옴표 형식을 확인해 주세요. 카카오톡에서 다시 내보내면 원래 형식이 유지됩니다.');
  }

  let header;
  let columns;
  let lineNumber = 1;
  const messages = [];
  for (const { record, raw } of rows) {
    const startLine = lineNumber;
    lineNumber += (raw.match(/\r\n|\r|\n/g) || []).length;
    if (record.length === 1 && !raw.trim()) continue;

    if (!header) {
      header = record.map((field) => field.trim().toLowerCase());
      const required = ['date', 'user', 'message'];
      if (required.some((name) => header.indexOf(name) < 0 || header.indexOf(name) !== header.lastIndexOf(name))) {
        throw new KakaoCsvError('카카오톡 CSV의 첫 행에 Date, User, Message 열이 각각 하나씩 있어야 합니다.');
      }
      columns = required.map((name) => header.indexOf(name));
      continue;
    }

    if (record.length !== header.length) {
      throw new KakaoCsvError(`CSV ${startLine}번째 줄에서 시작하는 행의 열 개수가 첫 행과 다릅니다.`);
    }
    const [date, user, message] = columns.map((index) => record[index]);
    const content = message.trim();
    if (!content) continue;
    const occurredAt = parseTimestamp(date);
    const speaker = user.trim();
    if (!occurredAt || !speaker) {
      throw new KakaoCsvError(`CSV ${startLine}번째 줄에서 시작하는 행의 ${!occurredAt ? '날짜·시간(Date)' : '발화자(User)'}을 확인해 주세요.`);
    }
    messages.push({ content, speaker, occurredAt, lineNumber: startLine });
  }
  return messages;
}

module.exports = { parseKakaoCsv, KakaoCsvError };
