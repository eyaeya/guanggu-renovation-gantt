import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { SCHEMA, validateSnapshot } from '../src/snapshot.js';
import { seal, unseal } from '../src/crypto.js';
import { compileSchedule } from '../src/schedule.js';

const repo = fileURLToPath(new URL('../', import.meta.url));
const output = 'public/plan.encrypted.json';
const online = 'https://eyaeya.github.io/guanggu-renovation-gantt/';
const service = 'cn.guanggu-renovation-gantt.pages-password';

function run(command, args, { input, bytes = false } = {}) {
  const result = spawnSync(command, args, { cwd: repo, input, encoding: bytes ? undefined : 'utf8',
    maxBuffer: 8 * 1024 * 1024, timeout: 120_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(String(result.stderr).trim() || command + ' 执行失败。');
  return result.stdout;
}

function getPassword() {
  const override = process.env.GUANGGU_GANTT_PASSWORD;
  if (override) return override;
  try {
    return run('/usr/bin/security', ['find-generic-password', '-s', service, '-w']).trim();
  } catch {
    throw new Error('找不到发布密码。请在本机钥匙串添加「' + service + '」。');
  }
}

function livePlan() {
  const source = process.env.GUANGGU_OMNIPLAN_PATH ??
    join(homedir(), 'Documents/其他资料/光谷润府/装修/光谷润府施工计划.oplx');
  const { archive, overrides, calendarIssue, ...plan } = JSON.parse(run('/usr/bin/osascript', [
    'scripts/omniplan-bridge.applescript', join(repo, 'scripts/read-omniplan.js'), source,
  ]));
  const settings = JSON.parse(run('python3', ['scripts/read-settings.py'], { input: Buffer.from(archive, 'base64') }));
  const { weekly, ...other } = settings;
  return validateSnapshot({ schema: SCHEMA, ...plan, ...other, calendar: { weekly, overrides }, calendarIssue });
}

function fingerprint(plan) {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex').slice(0, 16);
}

function previousEnvelope() {
  try {
    return JSON.parse(readFileSync(join(repo, output), 'utf-8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function summary(plan, previous) {
  console.log('任务 ' + plan.tasks.length + '，任务组 ' + plan.tasks.filter(task => task.type === 'group').length +
    '，里程碑 ' + plan.tasks.filter(task => task.type === 'milestone').length + '，依赖 ' + plan.dependencies.length +
    '，关键路径 ' + plan.criticalTargets.length);
  if (!previous) return;
  const before = new Map(previous.tasks.map(task => [task.id, task]));
  const added = plan.tasks.filter(task => !before.has(task.id));
  const removed = previous.tasks.filter(task => !plan.tasks.some(item => item.id === task.id));
  const rescheduled = plan.tasks.filter(task => before.has(task.id) &&
    (task.start !== before.get(task.id).start || task.end !== before.get(task.id).end));
  const date = stamp => stamp === null ? '未排期' :
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(stamp);
  console.log('新增 ' + added.length + ' 项，移除 ' + removed.length + ' 项，日期变化 ' + rescheduled.length + ' 项。');
  for (const task of rescheduled.slice(0, 12)) {
    console.log(task.title + '  ' + date(before.get(task.id).end) + ' → ' + date(task.end));
  }
}

async function verifyOnline(version, password) {
  for (let attempt = 0; attempt < 48; attempt++) {
    let envelope;
    try {
      const url = new URL('plan.encrypted.json', online);
      url.searchParams.set('verify', Date.now());
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
      if (response.ok) envelope = await response.json();
    } catch {
      // The deployment and CDN can become available at different times.
    }
    if (envelope?.version === version) {
      const plan = validateSnapshot(await unseal(envelope, password));
      if (fingerprint(plan) !== version) throw new Error('线上计划的内容校验失败。');
      console.log('线上版本已核验 ' + version + '  ' + online);
      return;
    }
    await setTimeout(5_000);
  }
  throw new Error('等待 Pages 更新超时。请根据 GitHub Actions 运行状态排查后重新验证。');
}

async function main() {
  const mode = process.argv[2] || '--snapshot';
  if (!['--snapshot', '--publish', '--verify-online', '--audit'].includes(mode)) throw new Error('未知命令。');
  if (mode === '--audit') {
    const plan = livePlan();
    const engine = compileSchedule(plan);
    summary(plan);
    if (engine.issue) throw new Error(engine.issue);
    if (engine.dateMismatches.length) throw new Error('工作日历与 OmniPlan 工期不一致：' + engine.dateMismatches.join('、'));
    for (const target of plan.criticalTargets) {
      const path = engine.critical(target.id, engine.baseline);
      console.log((plan.tasks.find(task => task.id === target.id)?.title || '整项目') +
        '：' + path.tasks.size + ' 项，' + path.edges.size + ' 条依赖');
    }
    return;
  }
  const password = getPassword();
  if (mode === '--verify-online') {
    await verifyOnline(previousEnvelope().version, password);
    return;
  }
  if (mode === '--publish') {
    if (run('git', ['status', '--porcelain']).trim()) throw new Error('请先处理查看器仓库的未提交文件。');
    if (run('git', ['branch', '--show-current']).trim() !== 'main') throw new Error('请切换到 main 发布。');
    run('git', ['pull', '--ff-only', 'origin', 'main']);
  }
  const plan = livePlan();
  const version = fingerprint(plan);
  const old = previousEnvelope();
  const previous = old && await unseal(old, password);
  summary(plan, previous);
  const engine = compileSchedule(plan);
  if (engine.issue) console.log('本版本试排提示：' + engine.issue);
  if (engine.dateMismatches.length) console.log('本版本试排提示：工作日历仍需核对。');
  if (old?.version !== version) {
    const envelope = await seal(plan, password, version);
    if (fingerprint(await unseal(envelope, password)) !== version) throw new Error('加密快照的回读校验失败。');
    const temp = join(repo, output + '.tmp');
    writeFileSync(temp, JSON.stringify(envelope) + '\n', { mode: 0o600 });
    renameSync(temp, join(repo, output));
    console.log('已生成快照 ' + version);
    if (mode === '--publish') {
      run('git', ['add', '--', output]);
      run('git', ['commit', '-m', '更新施工计划 ' + version, '--', output]);
    }
  } else {
    console.log('计划未变化 ' + version);
  }
  if (mode === '--publish') {
    run('git', ['push', 'origin', 'main']);
    await verifyOnline(version, password);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
