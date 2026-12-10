export const SCHEDULE_TIME_ZONE = 'Asia/Shanghai';
const bad = message => Object.assign(new Error(message), { statusCode: 400 });
const formatters = new Map();

function formatter(timeZone) {
  if (!formatters.has(timeZone)) formatters.set(timeZone, new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }));
  return formatters.get(timeZone);
}

function localParts(date, timeZone) {
  return Object.fromEntries(formatter(timeZone).formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}

export function normalizeSchedule(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('请填写执行计划');
  const frequency = String(input.frequency ?? '').toUpperCase();
  if (!['DAILY', 'WEEKLY', 'MONTHLY'].includes(frequency)) throw bad('请选择每天、每周或每月');
  const time = String(input.time ?? '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('执行时间必须为 HH:mm，例如 08:30');
  const timeZone = String(input.timeZone ?? SCHEDULE_TIME_ZONE);
  if (!['Asia/Shanghai', 'UTC'].includes(timeZone)) throw bad('时区仅支持 Asia/Shanghai 或 UTC');
  if (input.weekdays != null && !Array.isArray(input.weekdays)) throw bad('执行星期必须为数组');
  const weekdays = [...new Set((input.weekdays ?? []).map(Number))].sort((a, b) => a - b);
  if (frequency === 'WEEKLY' && (!weekdays.length || weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7))) throw bad('请选择每周执行的星期');
  const dayOfMonth = input.dayOfMonth === 'LAST' ? 'LAST' : Number(input.dayOfMonth);
  if (frequency === 'MONTHLY' && dayOfMonth !== 'LAST' && (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31)) throw bad('每月日期必须为 1–31 或 LAST');
  return { frequency, time, timeZone, weekdays: frequency === 'WEEKLY' ? weekdays : [], dayOfMonth: frequency === 'MONTHLY' ? dayOfMonth : null };
}

// Calendar recurrence, independent of the host timezone. Missing monthly dates
// are skipped; never turn February 31 into a date in March.
export function nextScheduledTime(input, after = new Date()) {
  const schedule = normalizeSchedule(input);
  const local = localParts(after, schedule.timeZone);
  const [hour, minute] = schedule.time.split(':').map(Number);
  for (let offset = 0; offset < 370; offset++) {
    const day = new Date(Date.UTC(local.year, local.month - 1, local.day + offset));
    const weekday = day.getUTCDay() || 7;
    if (schedule.frequency === 'WEEKLY' && !schedule.weekdays.includes(weekday)) continue;
    if (schedule.frequency === 'MONTHLY') {
      const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
      if (day.getUTCDate() !== (schedule.dayOfMonth === 'LAST' ? last : schedule.dayOfMonth)) continue;
    }
    // Both supported zones have fixed offsets (Shanghai +08:00, UTC +00:00).
    const candidate = new Date(day.getTime() + (hour * 60 + minute - (schedule.timeZone === 'Asia/Shanghai' ? 480 : 0)) * 60000);
    if (candidate > after) return candidate.toISOString();
  }
  throw bad('无法计算下一次执行时间');
}

export function describeSchedule(input) {
  const s = normalizeSchedule(input);
  const days = ['', '一', '二', '三', '四', '五', '六', '日'];
  const period = s.frequency === 'DAILY' ? '每天' : s.frequency === 'WEEKLY'
    ? '每周' + s.weekdays.map(day => days[day]).join('、')
    : '每月' + (s.dayOfMonth === 'LAST' ? '最后一天' : s.dayOfMonth + '日');
  return period + ' ' + s.time + '（' + (s.timeZone === 'Asia/Shanghai' ? '北京时间' : 'UTC') + '）';
}
