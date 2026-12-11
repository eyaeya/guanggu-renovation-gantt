export const SCHEMA = 1;
export const DEPENDENCY_TYPES = { SS: 0, SF: 1, FS: 2, FF: 3 };

export function validateSnapshot(plan) {
  const stop = message => { throw new Error(message); };
  if (plan.schema !== SCHEMA || !Array.isArray(plan.tasks) || plan.tasks.length === 0 ||
    !Array.isArray(plan.dependencies)) stop('计划文件格式无效。');
  if (!Number.isFinite(plan.start) || !Number.isFinite(plan.end) || plan.start > plan.end) stop('项目日期无效。');
  const byId = new Map(plan.tasks.map(task => [task.id, task]));
  if (byId.size !== plan.tasks.length) stop('任务编号重复。');
  for (const task of plan.tasks) {
    if ((task.start === null) !== (task.end === null) ||
      (task.start !== null && (!Number.isFinite(task.start) || !Number.isFinite(task.end) || task.start > task.end)) ||
      (task.type === 'milestone' && task.start !== task.end)) stop('任务日期无效：' + task.title);
    const ancestors = new Set([task.id]);
    let parent = task.parentId;
    while (parent !== null) {
      if (ancestors.has(parent) || !byId.has(parent)) stop('任务层级无效：' + task.title);
      ancestors.add(parent);
      parent = byId.get(parent).parentId;
    }
  }

  const edges = new Set();
  for (const edge of plan.dependencies) {
    if (edge.from === edge.to || !byId.has(edge.from) || !byId.has(edge.to) ||
      !Object.hasOwn(DEPENDENCY_TYPES, edge.kind)) stop('依赖端点或类型无效。');
    const key = [edge.from, edge.to, edge.kind].join('/');
    if (edges.has(key)) stop('依赖重复：' + key);
    edges.add(key);
  }
  for (const target of plan.criticalTargets) {
    if (target.id !== -1 && byId.get(target.id)?.type !== 'milestone') stop('关键路径缺少对应里程碑。');
  }
  if (!Number.isFinite(plan.effortHoursPerDay) || plan.effortHoursPerDay <= 0 ||
    !Number.isFinite(plan.durationHoursPerDay) || plan.durationHoursPerDay <= 0) stop('天数换算单位无效。');
  return plan;
}

export function isLocked(task) {
  return task.limits.manualStart !== null || task.limits.manualEnd !== null ||
    (task.effort > 0 && task.done >= task.effort);
}
