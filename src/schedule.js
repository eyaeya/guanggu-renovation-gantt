import { dayKey, dateStamp, workCalendar } from './calendar.js';
import { isLocked } from './snapshot.js';

const hasDate = value => Number.isFinite(value);

function forwardOrder(tasks, incoming, outgoing) {
  const degrees = new Map(tasks.map(task => [task.id, incoming.get(task.id).length]));
  const ready = tasks.filter(task => degrees.get(task.id) === 0).map(task => task.id);
  for (let index = 0; index < ready.length; index += 1) {
    for (const edge of outgoing.get(ready[index])) {
      const degree = degrees.get(edge.to) - 1;
      degrees.set(edge.to, degree);
      if (degree === 0) ready.push(edge.to);
    }
  }
  return ready;
}

export function compileSchedule(plan) {
  const calendar = workCalendar(plan.calendar);
  const byId = new Map(plan.tasks.map(task => [task.id, task]));
  const children = new Map([[null, []], ...plan.tasks.map(task => [task.id, []])]);
  for (const task of plan.tasks) children.get(task.parentId).push(task.id);

  const leaves = plan.tasks.filter(task => children.get(task.id).length === 0);
  const leafIds = new Set(leaves.map(task => task.id));
  function descendants(id) {
    return leafIds.has(id) ? [id] : children.get(id).flatMap(descendants);
  }

  const incoming = new Map(leaves.map(task => [task.id, []]));
  const outgoing = new Map(leaves.map(task => [task.id, []]));
  let issue = plan.calendarIssue || '';
  if (plan.backward || plan.genericDates) issue ||= '当前计划的排程方向或日期模式不支持试排。';
  if (!plan.calendar.weekly.some(day => day.length)) issue ||= '未能读取项目的常规施工时段。';
  if (leaves.some(task => task.type === 'other' || !hasDate(task.start) || task.resourceDelay || task.assigned)) {
    issue ||= '当前版本包含未排期任务、特殊任务或资源约束，试排暂不可用。';
  }

  // A group's finish is the latest child finish. A group's start is the earliest
  // child start. A finish-to-start group edge is equivalent to these leaf bounds.
  for (const edge of plan.dependencies) {
    if ((!leafIds.has(edge.from) || !leafIds.has(edge.to)) && edge.kind !== 'FS') {
      issue ||= '当前版本包含其他类型的任务组依赖，试排暂不可用。';
      continue;
    }
    if (edge.leadPercent) issue ||= '当前版本包含百分比提前量，试排暂不可用。';
    for (const from of descendants(edge.from)) {
      for (const to of descendants(edge.to)) {
        const normalized = { ...edge, from, to };
        incoming.get(to).push(normalized);
        outgoing.get(from).push(normalized);
      }
    }
  }
  const order = forwardOrder(leaves, incoming, outgoing);
  if (order.length !== leaves.length) issue ||= '任务依赖形成循环，试排暂不可用。';

  const baseline = new Map(plan.tasks.map(task => [task.id, { start: task.start, end: task.end }]));
  const durationOf = task => task.duration.seconds;
  function shift(task, stamp, seconds) {
    return task.duration.elapsed ? stamp + seconds * 1000 : calendar.shift(stamp, seconds);
  }

  function dependencyPoint(edge, predecessor) {
    const point = edge.kind[0] === 'F' ? predecessor.end : predecessor.start;
    if (!edge.lead?.seconds) return point;
    const lag = -edge.lead.seconds;
    return edge.lead.elapsed ? point + lag * 1000 : calendar.shift(point, lag);
  }

  function minimum(task, duration, dates) {
    let start = task.limits.startEarliest ?? plan.start;
    let end = task.limits.endEarliest ?? -Infinity;
    for (const edge of incoming.get(task.id)) {
      const predecessor = dates.get(edge.from);
      if (edge.kind[1] === 'S') start = Math.max(start, dependencyPoint(edge, predecessor));
      else end = Math.max(end, dependencyPoint(edge, predecessor));
    }
    if (end > -Infinity) {
      let lowerBound = shift(task, end, -duration);
      // An end bound in an off-work interval requires finishing after the gap.
      if (duration > 0 && shift(task, lowerBound, duration) < end) lowerBound += 1000;
      start = Math.max(start, lowerBound);
    }
    return duration > 0 && !task.duration.elapsed ? calendar.next(start) : start;
  }

  const dateMismatches = [];
  const originalMinimum = new Map();
  const waiting = new Map();
  if (!issue) {
    for (const task of leaves) {
      const duration = durationOf(task);
      if (shift(task, task.start, duration) !== task.end) dateMismatches.push(task.id);
      const earliest = minimum(task, duration, baseline);
      originalMinimum.set(task.id, earliest);
      const gap = task.duration.elapsed ? (task.start - earliest) / 1000 : calendar.between(earliest, task.start);
      waiting.set(task.id, Math.max(0, gap));
    }
    if (dateMismatches.length) issue = '项目工作时段和源工期有差异，试排暂不可用。';
  }

  function apply(edits) {
    if (edits.size === 0) return baseline;
    if (issue) throw new Error(issue);
    for (const [id] of edits) {
      if (!leafIds.has(id) || isLocked(byId.get(id))) throw new Error('此任务的日期和工期已锁定。');
    }
    const dates = new Map();
    for (const id of order) {
      const task = byId.get(id);
      const edit = edits.get(id);
      const originalDuration = durationOf(task);
      const duration = edit?.duration ?? originalDuration;
      function conflict(reason) {
        throw new Error('「' + task.title + '」' + reason + '。');
      }
      if (!Number.isFinite(duration) || duration < 0 || (task.type === 'task' && duration === 0) ||
        (task.type === 'milestone' && duration !== 0)) conflict('的工期无效');
      if (task.done > 0 && task.effort > 0 && duration < originalDuration * task.done / task.effort) {
        conflict('的工期小于已投入部分');
      }
      const minimumStart = minimum(task, duration, dates);
      let start = task.start;
      if (isLocked(task) || task.done > 0) {
        if ((edit?.day && edit.day !== dayKey(start)) ||
          (edit?.start !== undefined && edit.start !== start)) conflict('已开工，开始日期固定');
      } else if (edit?.start !== undefined) {
        if (!hasDate(edit.start) || edit.start < minimumStart) conflict('受前置任务或计划日期约束，无法排到所选日期');
        start = edit.start;
      } else if (edit?.day) {
        const midnight = dateStamp(edit.day);
        const originalClock = task.start - dateStamp(dayKey(task.start));
        if (!calendar.intervals(midnight).length) conflict('所选日期为项目休息日');
        const preferred = midnight + originalClock;
        const available = duration === 0 || task.duration.elapsed ? preferred : calendar.next(preferred);
        start = Math.max(available, minimumStart);
        if (dayKey(start) !== edit.day) conflict('受前置任务或计划日期约束，无法排到所选日期');
      } else if (minimumStart !== originalMinimum.get(id)) {
        start = shift(task, minimumStart, waiting.get(id));
        if (duration > 0 && !task.duration.elapsed) start = calendar.next(start);
      }
      const end = start === task.start && duration === originalDuration ? task.end : shift(task, start, duration);
      const moved = start !== task.start || end !== task.end;
      const limits = task.limits;
      if (moved && ((limits.startLatest !== null && start > limits.startLatest) ||
        (limits.endLatest !== null && end > limits.endLatest))) conflict('超过 OmniPlan 的最迟日期');
      if (moved && ((limits.startEarliest !== null && start < limits.startEarliest) ||
        (limits.endEarliest !== null && end < limits.endEarliest))) conflict('早于 OmniPlan 的最早日期');
      for (const edge of incoming.get(id)) {
        const predecessor = dates.get(edge.from);
        const destination = edge.kind[1] === 'F' ? end : start;
        if (destination < dependencyPoint(edge, predecessor)) {
          conflict('与前置任务「' + byId.get(edge.from).title + '」的依赖冲突');
        }
      }
      dates.set(id, { start, end });
    }

    function rollup(id) {
      if (dates.has(id)) return dates.get(id);
      const parts = children.get(id).map(rollup);
      const span = {
        start: Math.min(...parts.map(part => part.start)),
        end: Math.max(...parts.map(part => part.end)),
      };
      dates.set(id, span);
      return span;
    }
    for (const id of children.get(null)) rollup(id);
    return dates;
  }

  function critical(target, dates) {
    const threshold = Math.max(0, plan.criticalSlack);
    const pathTasks = new Set();
    const pathEdges = new Set();
    if (order.length !== leaves.length) return { tasks: pathTasks, edges: pathEdges };
    const best = new Map();
    if (target === -1) {
      const end = Math.max(...leaves.map(task => dates.get(task.id).end ?? -Infinity));
      for (const task of leaves) {
        const current = dates.get(task.id).end;
        if (current !== null && Number.isFinite(end)) best.set(task.id, calendar.between(current, end));
      }
    } else {
      for (const id of descendants(target)) best.set(id, 0);
    }
    for (const id of order.toReversed()) {
      const toSlack = best.get(id);
      if (toSlack === undefined || toSlack > threshold) continue;
      pathTasks.add(id);
      const successor = dates.get(id);
      for (const edge of incoming.get(id)) {
        const predecessor = dates.get(edge.from);
        if (!hasDate(predecessor.start) || !hasDate(successor.start)) continue;
        const destination = edge.kind[1] === 'F' ? successor.end : successor.start;
        const slack = toSlack + Math.max(0, calendar.between(dependencyPoint(edge, predecessor), destination));
        if (slack <= threshold) {
          best.set(edge.from, Math.min(best.get(edge.from) ?? Infinity, slack));
          pathEdges.add(edge.id);
          const original = plan.dependencies[edge.id - 1];
          pathTasks.add(original.from);
          pathTasks.add(original.to);
        }
      }
    }
    return { tasks: pathTasks, edges: pathEdges };
  }

  return { issue, dateMismatches, baseline, calendar, apply, critical, byId, children, leafIds };
}
