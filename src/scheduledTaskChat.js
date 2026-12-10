import { isScheduledTaskRequest } from './scheduledTaskIntent.js';
import { describeSchedule } from './scheduledTaskSchedule.js';
import { withSessionExecutionLock } from './sessionExecutionLock.js';
import { createTraceId } from './trace.js';

export async function answerInteractiveQuery({ agent, scheduledTasks, ...options }) {
  if (!scheduledTasks || !isScheduledTaskRequest(options.question)) return agent.answer(options);
  if (options.attachmentArtifactIds?.length) throw Object.assign(new Error('定时任务不能引用本次上传附件，请使用已配置的数据集'), { statusCode: 400 });
  let session = options.sessionId ? await agent.memory.getSessionAsync(options.sessionId, options.userId) : null;
  const themeId = Number(session?.themeId ?? options.themeId);
  const { theme } = await scheduledTasks.authorize(options.userId, themeId, options.modelId ?? session?.modelId ?? null);
  if (!session) session = await agent.createSessionAsync({ userId: options.userId, themeId, title: '创建定时任务', modelId: options.modelId ?? null });
  return withSessionExecutionLock({ lock: agent.sessionLock, sessionId: session.id, owner: createTraceId(), operation: async () => {
    if (options.signal?.aborted) throw options.signal.reason ?? new Error('操作已取消');
    const draft = await scheduledTasks.interpret(options.userId, { text: options.question, themeId,
      modelId: options.modelId ?? session.modelId ?? null }, { signal: options.signal });
    if (/这个(?:分析|报告|问题|查询|结果)|这份(?:分析|报告|结果)|上述|上面|刚才|同样|以上/.test(draft.question)) {
      const history = await agent.memory.listMessagesAsync(session.id, options.userId, 50);
      const previous = [...history].reverse().find(item => item.role === 'assistant' && item.result?.resolvedQuestion && !item.result?.scheduledTask);
      if (previous) {
        draft.question = previous.result.resolvedQuestion;
        draft.title = draft.question.slice(0, 60);
        draft.missing = draft.missing.filter(item => !item.includes('分析内容'));
      } else draft.missing.push('请写出需要重复执行的完整分析问题');
    }
    let task = null;
    if (options.signal?.aborted) throw options.signal.reason ?? new Error('操作已取消');
    if (!draft.missing.length) task = await scheduledTasks.save(options.userId, { ...draft,
      sourceSessionId: session.id, requestKey: options.requestKey });
    const message = task ? `已创建定时任务「${task.title}」。\n\n${describeSchedule(task.schedule)}执行：${task.question}\n\n结果将保存在你的任务运行记录与独立问数会话中。[查看定时任务](/scheduled-tasks)`
      : '尚未创建任务，请补充：' + [...new Set(draft.missing)].join('；') + '。也可以到[定时任务](/scheduled-tasks)中填写。';
    await agent.memory.appendUserMessageAsync(session.id, options.userId, options.question);
    const answer = { question: options.question, resolvedQuestion: options.question, message, sessionId: session.id,
      theme: { id: theme.id, name: theme.name }, scheduledTask: task, scheduleDraft: task ? null : draft,
      deterministic: false, data: { columns: [], rows: [] }, chart: { type: 'table' } };
    const saved = await agent.memory.appendAssistantMessageAsync(session.id, options.userId, message, answer);
    return { ...answer, messageId: saved.id };
  } });
}
