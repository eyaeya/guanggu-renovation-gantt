(() => {
  const expectedName = '光谷润府施工计划';
  if (typeof document === 'undefined' || document.name !== expectedName) {
    throw new Error('请在 OmniPlan 中选中「' + expectedName + '」。');
  }

  const scenario = document.project.actual;
  const root = scenario.rootTask;
  const taskType = task => {
    if (task.type === TaskType.group) return 'group';
    if (task.type === TaskType.milestone) return 'milestone';
    if (task.type === TaskType.task) return 'task';
    return 'other';
  };
  const date = value => value ? Number(value) : null;
  const duration = value => value ? {
    seconds: value.elapsed ? value.elapsedSeconds : value.workSeconds,
    elapsed: value.elapsed,
  } : { seconds: 0, elapsed: false };
  const tasks = [];
  const dependencies = [];

  function visit(task, parentId) {
    const id = task.uniqueID;
    tasks.push({
      id, parentId, title: task.title, type: taskType(task),
      start: date(task.startDate), end: date(task.endDate), duration: duration(task.duration),
      effort: task.effort, done: task.effortDone, note: task.note || '',
      slack: task.totalSlack, resourceDelay: task.resourceLevelingDelay || 0,
      assigned: task.assignments.length > 0,
      limits: {
        manualStart: date(task.manualStartDate), manualEnd: date(task.manualEndDate),
        startEarliest: date(task.startNoEarlierThanDate), startLatest: date(task.startNoLaterThanDate),
        endEarliest: date(task.endNoEarlierThanDate), endLatest: date(task.endNoLaterThanDate),
      },
    });
    for (const edge of task.prerequisites) {
      dependencies.push({
        id: dependencies.length + 1,
        from: edge.prerequisite.uniqueID, to: id,
        kind: (edge.prerequisiteAlignedToEnd ? 'F' : 'S') + (edge.dependentAlignedToEnd ? 'F' : 'S'),
        lead: edge.leadTimeDuration ? duration(edge.leadTimeDuration) : null,
        leadPercent: edge.leadTimePercentage,
      });
    }
    for (const child of task.subtasks) visit(child, id);
  }
  for (const task of root.subtasks) visit(task, null);

  // Ask the live schedule for the effective work intervals on every calendar exception date.
  const day = 86400000;
  const offset = 28800000;
  const touched = new Map();
  for (const calendar of scenario.schedule.calendars) {
    for (const event of calendar.events) {
      const from = date(event.start);
      const to = date(event.end);
      for (let midnight = Math.floor((from + offset) / day) * day - offset; midnight < to; midnight += day) {
        const cuts = touched.get(midnight) || [0, 86400];
        if (from > midnight && from < midnight + day) cuts.push((from - midnight) / 1000);
        if (to > midnight && to < midnight + day) cuts.push((to - midnight) / 1000);
        touched.set(midnight, cuts);
      }
    }
  }

  function sample(bounds, midnight) {
    const unique = [...new Set(bounds)].sort((a, b) => a - b);
    const work = [];
    for (let i = 1; i < unique.length; i++) {
      const first = unique[i - 1];
      const last = unique[i];
      const seconds = scenario.schedule.durationBetween(
        new Date(midnight + first * 1000), new Date(midnight + last * 1000),
      ).workSeconds;
      if (seconds === last - first) {
        if (work.at(-1)?.[1] === first) work.at(-1)[1] = last;
        else work.push([first, last]);
      } else if (seconds !== 0) {
        throw new Error('工作日历含有尚未采集到的时段边界。');
      }
    }
    return work;
  }

  // Include hourly boundaries and native event edges. A fallback publication can show
  // the source even if a newly introduced exception requires a finer probe.
  const hourly = Array.from({ length: 25 }, (_, hour) => hour * 3600);
  let overrides = {};
  let calendarIssue = '';
  try {
    overrides = Object.fromEntries([...touched.entries()].sort(([a], [b]) => a - b).map(([midnight, cuts]) => [
      new Date(midnight + offset).toISOString().slice(0, 10), sample([...hourly, ...cuts], midnight),
    ]));
  } catch (error) {
    calendarIssue = String(error.message);
  }

  return JSON.stringify({
    name: '光谷润府施工计划', start: date(scenario.startDate), end: date(scenario.endDate),
    backward: scenario.hasFixedEndDate, genericDates: scenario.hasGenericDates,
    tasks, dependencies, overrides, calendarIssue,
    archive: document.fileWrapper(null).contents.toBase64(),
  });
})();
