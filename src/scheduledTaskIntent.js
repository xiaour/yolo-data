import { normalizeSchedule } from './scheduledTaskSchedule.js';

const number = text => {
  if (/^\d+$/.test(text)) return Number(text);
  const values = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 日: 7, 天: 7 };
  if (text.includes('十')) { const [tens, ones] = text.split('十'); return (values[tens] ?? 1) * 10 + (values[ones] ?? 0); }
  return values[text];
};
const N = '[零〇一二两三四五六七八九十\\d]+';
const clock = new RegExp('(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间)?\\s*(' + N + ')(?:(?:点|时)(半|一刻|三刻|' + N + '分?)?|[:：](\\d{2}))');
const recurrence = /每(?:个)?(?:天|日|周|星期|月)|工作日/;

export function isScheduledTaskRequest(text) {
  const value = String(text ?? '');
  if (/不要创建|不创建|取消创建|如何|怎么(?:创建|设置)|怎样|是否支持/.test(value)
    || /^(?:(?:请|帮我|为我)\s*)?(?:不要|不用|不需要|取消|停止|别再)/.test(value.trim())
    || /能不能/.test(value) && !/帮我|为我|替我/.test(value)) return false;
  return /(?:创建|新建|设置|建立|添加).{0,6}(?:定时|定期)任务/.test(value)
    || recurrence.test(value) && (/定时|定期|任务|自动执行/.test(value)
      || clock.test(value) && /帮我|为我|替我|查|分析|总结|生成|统计|汇总|计算|执行|运行/.test(value));
}

export function parseScheduledTaskText(text) {
  const source = String(text ?? '').trim();
  const weekly = source.match(/每(?:个)?(?:周|星期)\s*([一二三四五六日天1-7](?:\s*[、,，和及至到-]\s*(?:周|星期)?[一二三四五六日天1-7])*)/);
  const monthly = source.match(new RegExp('每(?:个)?月\\s*(最后一天|月底|底|'+N+'(?=号|日))(?:号|日)?'));
  const daily = source.match(/每(?:个)?(?:天|日)/);
  const workday = source.match(/(?:每个)?工作日/);
  const time = source.match(clock);
  const missing = [];
  let schedule;
  let range = workday ?? monthly ?? weekly ?? daily;
  if (!range) missing.push('执行周期（每天、每周几或每月几日）');
  if (!time) missing.push('具体时间，例如 08:30');
  if (range && time) {
    let hour = number(time[2]);
    let minute = time[4] !== undefined ? Number(time[4]) : time[3] === '半' ? 30 : time[3] === '一刻' ? 15 : time[3] === '三刻' ? 45 : time[3] ? number(time[3].replace('分', '')) : 0;
    if (['下午', '傍晚', '晚上', '晚间'].includes(time[1]) && hour < 12) hour += 12;
    if (time[1] === '中午' && hour < 11) hour += 12;
    if (time[1] === '凌晨' && hour === 12) hour = 0;
    let weekdays = workday ? [1, 2, 3, 4, 5] : weekly ? weekly[1].replace(/周|星期|\s/g, '').split(/[、,，和及至到-]/).map(number) : [];
    if (weekly && /至|到|-/.test(weekly[1])) {
      if (weekdays[0] <= weekdays[1]) weekdays = Array.from({ length: weekdays[1] - weekdays[0] + 1 }, (_, i) => weekdays[0] + i);
      else missing.push('跨周范围请逐个列出星期，例如周五、周一');
    }
    try {
      schedule = normalizeSchedule({ frequency: workday || weekly ? 'WEEKLY' : monthly ? 'MONTHLY' : 'DAILY',
        weekdays, dayOfMonth: monthly ? /最后|月底|^底$/.test(monthly[1]) ? 'LAST' : number(monthly[1]) : null,
        time: String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0'), timeZone: /\bUTC\b/i.test(source) ? 'UTC' : 'Asia/Shanghai' });
    } catch (error) { missing.push(error.message); }
  }
  let question = source;
  if (range) question = question.replace(range[0], '');
  if (time) question = question.replace(time[0], '');
  question = question.replace(/北京时间|\bUTC\b/gi, '').replace(/(?:请|帮我|为我)?\s*(?:创建|新建|设置|建立|添加)(?:一个|一条)?\s*的?\s*(?:定时|定期)?任务[：:，,]?/g, '')
    .replace(/(?:请|帮我|为我)?\s*(?:定时|定期|自动)(?:执行|运行)?[：:，,]?/g, '')
    .replace(/^[\s，,：:。]*(?:请|帮我|为我)?\s*/, '').replace(/^[，,：:。\s]+|[。\s]+$/g, '').trim();
  if (!question || question.length < 2) missing.push('需要执行的问数或分析内容');
  return { title: question.slice(0, 60), question, schedule: schedule ?? null, missing, originalText: source };
}
