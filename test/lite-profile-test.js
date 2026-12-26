'use strict';
/**
 * 回归测试：弱机「自动省资源」档（auto-save）。
 *
 * 目标：机器吃紧（总内存 ≤6GB / 空闲内存 <3GB / 磁盘余量 <12GB）且用户没手动指定时，
 * chooseProfile 自动按 save 档收敛内存(≤2GB)/核数(≤2)/分辨率(≤540 短边)，让 ApkStart
 * 在弱机上「跑得轻」。同时必须尊重：用户显式 smooth、或手动指定具体值时绝不自动压。
 */
const doctor = require('../src/core/doctor');

let passed = 0;
let failed = 0;
const results = [];
function test(name, fn) {
  try { fn(); passed++; results.push(`  \u2713 ${name}`); }
  catch (e) { failed++; results.push(`  \u2717 ${name}\n    ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }

const EV = '37.3.8.0';
const weak = { platform: 'win32', arch: 'x64', totalMB: 4096, freeMB: 1500, cores: 4, tmp: 'C:/tmp' };
const strong = { platform: 'win32', arch: 'x64', totalMB: 16384, freeMB: 9000, cores: 8, tmp: 'C:/tmp' };
const balanced = { engine: {}, display: {} };

console.log('\n[chooseProfile] 弱机自动省资源');

test('弱机 + 默认(balanced)：内存≤2GB、核数≤2、分辨率短边≤540', () => {
  const p = doctor.chooseProfile({ host: weak, accel: { ok: true }, emulatorVersion: EV, diskMB: 8000, settings: balanced });
  assert(p.memoryMB <= 2048, `内存应收敛到 ≤2048，实际 ${p.memoryMB}`);
  assert(p.cores <= 2, `核数应收敛到 ≤2，实际 ${p.cores}`);
  assert(Math.min(p.lcd.w, p.lcd.h) <= 540, `分辨率短边应 ≤540，实际 ${p.lcd.w}x${p.lcd.h}`);
});

test('仅磁盘紧(<12GB) 也判为弱机并收敛内存', () => {
  const p = doctor.chooseProfile({ host: strong, accel: { ok: true }, emulatorVersion: EV, diskMB: 8000, settings: balanced });
  assert(p.memoryMB <= 2048, `磁盘紧应收敛内存，实际 ${p.memoryMB}`);
});

test('强机 + 默认：不被强制收敛（内存可到 3GB、核数>2）', () => {
  const p = doctor.chooseProfile({ host: strong, accel: { ok: true }, emulatorVersion: EV, diskMB: 100000, settings: balanced });
  assert(p.memoryMB > 2048, `强机内存不应被压到 2GB，实际 ${p.memoryMB}`);
  assert(p.cores > 2, `强机核数不应被压到 2，实际 ${p.cores}`);
});

test('用户显式 smooth：即便磁盘紧也不自动省（尊重用户要流畅）', () => {
  const smooth = { engine: { resourceMode: 'smooth' }, display: {} };
  const p = doctor.chooseProfile({ host: strong, accel: { ok: true }, emulatorVersion: EV, diskMB: 8000, settings: smooth });
  assert(p.memoryMB > 2048, `smooth 不应被自动压内存，实际 ${p.memoryMB}`);
  assert(p.cores > 2, `smooth 不应被自动压核数，实际 ${p.cores}`);
});

test('手动指定内存：弱机也尊重用户值，不自动压', () => {
  const p = doctor.chooseProfile({
    host: weak, accel: { ok: true }, emulatorVersion: EV, diskMB: 8000,
    settings: balanced, overrides: { memoryMB: 3072 },
  });
  assert(p.memoryMB === 3072, `手动 3072 应被尊重，实际 ${p.memoryMB}`);
});

test('无 settings（纯硬件档，如重试矩阵单测）：不触发自动省资源', () => {
  const p = doctor.chooseProfile({ host: weak, accel: { ok: true }, emulatorVersion: EV, diskMB: 8000 });
  // 无 settings 时 autoSave 关闭：核数仍按「一半物理核」给（4 核→2，但不是被 autoSave 压的），
  // 关键是内存不被 autoSave 的 2048 夹死之外的逻辑影响——这里只验证 autoSave 未介入：
  // 用 freeMB 较高的强机确认（弱机 freeMB 低会走既有降配，无法区分）。
  const p2 = doctor.chooseProfile({ host: strong, accel: { ok: true }, emulatorVersion: EV, diskMB: 8000 });
  assert(p2.memoryMB > 2048, `无 settings 时磁盘紧不应触发自动省资源，实际 ${p2.memoryMB}`);
  assert(p && p.memoryMB >= 2048, 'sanity');
});

console.log('\n[planVariants] 弱机档仍保留足够的降级重试');

test('弱机档的重试矩阵仍 ≥3 档、有软件兜底、末档不清数据不加载快照', () => {
  const p = doctor.chooseProfile({ host: weak, accel: { ok: true }, emulatorVersion: EV, diskMB: 8000, settings: balanced });
  const v = doctor.planVariants(p);
  assert(v.length >= 3, `重试档应 ≥3，实际 ${v.length}`);
  assert(v.some((x) => x.accel === 'off' && /software|swiftshader/.test(x.gpu)), '应有软件渲染兜底');
  // 关键安全不变量：任何自动重试都不允许 -wipe-data；末档不加载快照（冷启动兜底）。
  assert(v.every((x) => x.wipe === false), '任何自动重试都不允许清用户数据');
  assert(v[v.length - 1].snapshot === false, '末档应冷启动（不加载快照）');
});

console.log('\n[effectiveIdleMinutes] 弱机更快回收虚拟机内存');

test('弱机 + 默认15分钟 → 缩短到 5 分钟', () => {
  assert(doctor.effectiveIdleMinutes(15, weak) === 5, '弱机默认应缩短到 5');
});
test('强机 + 默认15分钟 → 保持 15', () => {
  assert(doctor.effectiveIdleMinutes(15, strong) === 15, '强机不应缩短');
});
test('弱机 + 用户显式改过的值 → 尊重（不缩短）', () => {
  assert(doctor.effectiveIdleMinutes(30, weak) === 30, '显式 30 应被尊重');
  assert(doctor.effectiveIdleMinutes(10, weak) === 10, '显式 10 应被尊重');
});
test('关闭自动关机(0) → 保持 0（不自作主张开启）', () => {
  assert(doctor.effectiveIdleMinutes(0, weak) === 0, '0 应保持关闭');
});

console.log(`\n${results.join('\n')}`);
console.log(`\n弱机自动省资源回归：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
