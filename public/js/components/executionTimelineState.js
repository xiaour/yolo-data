export function applyExecutionTimelineEvent(state, event) {
  if (event.type === 'execution_reset') {
    state.executionTimeline = [];
    state.executionSource = event.source ?? null;
  } else if (event.type === 'execution_complete') {
    state.executionTimeline = state.executionTimeline
      .filter((item) => item.status !== 'pending')
      .map((item) => (item.status === 'running'
        ? { ...item, status: event.status === 'failed' ? 'error' : 'done' }
        : item));
  } else if (event.type === 'execution_audit') {
    state.executionAudit = event.audit ?? null;
  } else if (event.type === 'execution_progress' || event.type === 'assistant_progress') {
    const timeline = state.executionTimeline ?? state.progress ?? [];
    const id = event.id ?? `progress-${timeline.length}`;
    const index = timeline.findIndex((item) => item.id === id);
    const item = {
      ...event,
      id,
      title: event.title ?? event.text ?? '',
      at: index >= 0 ? timeline[index].at : Date.now(),
      sequence: index >= 0 ? timeline[index].sequence ?? event.sequence : event.sequence,
      audit: index >= 0 && (timeline[index].audit || event.audit)
        ? { ...(timeline[index].audit ?? {}), ...(event.audit ?? {}),
          firstEventSequence: timeline[index].audit?.firstEventSequence
            ?? timeline[index].sequence ?? event.sequence ?? null }
        : event.audit ?? null,
    };
    if (index >= 0) timeline.splice(index, 1, item);
    else timeline.push(item);
    timeline.sort((left, right) => {
      const leftOrder = left.sequence == null ? Number(left.at ?? 0) : Number(left.sequence);
      const rightOrder = right.sequence == null ? Number(right.at ?? 0) : Number(right.sequence);
      return leftOrder - rightOrder;
    });
    if (timeline.length > 40) timeline.splice(0, timeline.length - 40);
    state.executionTimeline = timeline;
  } else {
    return false;
  }
  state.progress = state.executionTimeline;
  return true;
}
