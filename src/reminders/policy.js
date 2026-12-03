const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const TASK_REMINDER_CATCH_UP_MS = 30 * MINUTE_MS;

const taskReminderThresholds = [
  { type: 'deadline_24h', threshold: DAY_MS, catchUp: TASK_REMINDER_CATCH_UP_MS },
  { type: 'deadline_3h', threshold: 3 * HOUR_MS, catchUp: TASK_REMINDER_CATCH_UP_MS },
  { type: 'deadline_30m', threshold: 30 * MINUTE_MS, catchUp: 30 * MINUTE_MS },
];

function validTimeZone(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

function localDateKey(value, timeZone = 'Asia/Seoul') {
  const date = value instanceof Date ? value : new Date(value);
  const safeZone = validTimeZone(timeZone) ? timeZone : 'Asia/Seoul';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
}

function deadlineReminderTypes({ dueAt, now, timeZone, completed = false, submitted = false }) {
  if (completed || submitted) return [];
  const due = dueAt instanceof Date ? dueAt : new Date(dueAt);
  const clock = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(+due) || !Number.isFinite(+clock)) return [];
  if (+due <= +clock) return ['overdue'];

  const dueDay = localDateKey(due, timeZone);
  const currentDay = localDateKey(clock, timeZone);
  if (dueDay === currentDay) return ['deadline_today'];
  if (+due - +clock <= DAY_MS) return ['deadline_soon'];
  return [];
}

function taskDeadlineReminderTypes({ dueAt, now, completed = false, submitted = false }) {
  if (completed || submitted) return [];
  const due = dueAt instanceof Date ? dueAt : new Date(dueAt);
  const clock = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(+due) || !Number.isFinite(+clock)) return [];
  if (+due <= +clock) return ['overdue'];

  const remaining = +due - +clock;
  return taskReminderThresholds
    .filter(({ threshold, catchUp }) => remaining <= threshold && remaining >= threshold - catchUp)
    .map(({ type }) => type);
}

module.exports = {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  TASK_REMINDER_CATCH_UP_MS,
  validTimeZone,
  localDateKey,
  deadlineReminderTypes,
  taskDeadlineReminderTypes,
};
