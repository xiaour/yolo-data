import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSchedule, nextScheduledTime, describeSchedule } from '../src/scheduledTaskSchedule.js';
import { parseScheduledTaskText, isScheduledTaskRequest } from '../src/scheduledTaskIntent.js';

test('daily schedule uses explicit timezone and strictly future times', () => {
  const schedule = { frequency: 'DAILY', time: '08:30' };
  assert.equal(nextScheduledTime(schedule, new Date('2026-12-08T00:29:00Z')), '2026-12-08T00:30:00.000Z');
  assert.equal(nextScheduledTime(schedule, new Date('2026-12-08T00:30:00Z')), '2026-12-09T00:30:00.000Z');
  assert.equal(nextScheduledTime({ ...schedule, timeZone: 'UTC' }, new Date('2026-12-08T00:30:00Z')), '2026-12-08T08:30:00.000Z');
});

test('weekly schedule supports multiple weekdays across year boundaries', () => {
  assert.equal(nextScheduledTime({ frequency: 'WEEKLY', weekdays: [1, 5], time: '09:00' }, new Date('2026-12-31T10:00:00Z')), '2027-01-01T01:00:00.000Z');
  assert.equal(nextScheduledTime({ frequency: 'WEEKLY', weekdays: [1], time: '00:00' }, new Date('2026-12-06T15:59:59Z')), '2026-12-06T16:00:00.000Z');
});

test('monthly calendar skips absent dates and supports last day and leap years', () => {
  assert.equal(nextScheduledTime({ frequency: 'MONTHLY', dayOfMonth: 31, time: '10:00' }, new Date('2027-02-01T00:00:00Z')), '2027-03-31T02:00:00.000Z');
  assert.equal(nextScheduledTime({ frequency: 'MONTHLY', dayOfMonth: 'LAST', time: '10:00' }, new Date('2028-02-01T00:00:00Z')), '2028-02-29T02:00:00.000Z');
});

test('invalid schedule fields cannot silently select a default date', () => {
  for (const input of [null, [], { frequency: 'WEEKLY', time: '08:00', weekdays: 1 }, { frequency: 'DAILY', time: '24:00' }, { frequency: 'DAILY', time: '8:30' },
    { frequency: 'WEEKLY', time: '08:00', weekdays: [] }, { frequency: 'MONTHLY', time: '08:00', dayOfMonth: 0 },
    { frequency: 'DAILY', time: '08:00', timeZone: 'EST' }]) assert.throws(() => normalizeSchedule(input), error => error.statusCode === 400);
});

for (const [text, frequency, time, question] of [
  ['每天早上8点帮我分析昨天的销售额', 'DAILY', '08:00', '分析昨天的销售额'],
  ['每周一上午9:30总结上周业绩', 'WEEKLY', '09:30', '总结上周业绩'],
  ['每月1号10点生成上月经营报告', 'MONTHLY', '10:00', '生成上月经营报告'],
  ['每月最后一天晚上八点半分析本月销售额', 'MONTHLY', '20:30', '分析本月销售额'],
  ['工作日上午九点四十五分查询昨天收入', 'WEEKLY', '09:45', '查询昨天收入'],
  ['创建一个每天8点的任务，查询昨天收入', 'DAILY', '08:00', '查询昨天收入'],
]) test('natural-language schedule: ' + text, () => {
  assert.equal(isScheduledTaskRequest(text), true);
  const result = parseScheduledTaskText(text);
  assert.deepEqual(result.missing, []);
  assert.equal(result.schedule.frequency, frequency);
  assert.equal(result.schedule.time, time);
  assert.equal(result.question, question);
  assert.ok(describeSchedule(result.schedule).includes('北京时间'));
});

test('ordinary aggregation questions and informational requests never create tasks', () => {
  for (const text of ['每月销售额是多少', '每天8点的销售额是多少', '查看每日收入趋势', '不要创建每天8点的任务', '不要每天8点自动执行', '怎么创建每天8点的任务', '是否支持每天8点自动执行']) {
    assert.equal(isScheduledTaskRequest(text), false, text);
  }
  assert.ok(parseScheduledTaskText('创建每周销售报告定时任务').missing.length);
  assert.equal(isScheduledTaskRequest('帮我创建定时任务'), true);
  assert.ok(parseScheduledTaskText('帮我创建定时任务').missing.length);
});

test('monthly dates must be explicit, and weekday lists keep every selected day', () => {
  assert.equal(parseScheduledTaskText('每月10点查询收入').schedule, null);
  assert.ok(parseScheduledTaskText('每月10点查询收入').missing.length);
  const weekly = parseScheduledTaskText('每周一和周五上午9点分析上周收入');
  assert.deepEqual(weekly.schedule.weekdays, [1, 5]);
  assert.equal(weekly.question, '分析上周收入');
  const monthly = parseScheduledTaskText('每月底晚上8点分析本月收入');
  assert.equal(monthly.schedule.dayOfMonth, 'LAST');
  assert.equal(monthly.question, '分析本月收入');
});
