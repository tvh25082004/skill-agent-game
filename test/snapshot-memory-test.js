'use strict';
/**
 * 回归测试：快照保存的「内存压力闸门 + 超时回收」。
 *
 * 复现的真实故障：ApkStart 0.6.10 装完应用约 12s 后触发 quickboot 快照保存，
 * 宿主空闲内存 <1GB 时保存把整块 guest 内存落盘，系统被逼进重度 swap，原本几秒
 * 的保存卡死十几分钟（现象上是「模拟器假死」）。
 *
 * 不依赖真实 adb / QEMU / Android：
 *  - 低内存场景用可注入的 _freeMemMB() 模拟；
 *  - 超时场景用真实 execFile 对一个「挂住的 node 进程」计时，验证 timeout 真能回收。
 */
const os = require('os');
const fs = require('fs');
const path = require('path');

const TMP = path.join(os.tmpdir(), `apkstart-snap-test-${Date.now()}`);
process.env.APPDATA = TMP;
fs.mkdirSync(path.join(TMP, 'apkstart'), { recursive: true });

const doctor = require('../src/core/doctor');
const { EmulatorEngine } = require('../src/core/emulator');

let passed = 0;
let failed = 0;
const results = [];

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; results.push(`  \u2713 ${name}`); })
    .catch((e) => { failed++; results.push(`  \u2717 ${name}\n    ${e.message}`); });
}
function assert(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }

function newEmu() {
  const emu = new EmulatorEngine(TMP);
  emu.port = 5554; // serial 是 getter（emulator-${port}），设 port 即可
  emu.profile = { memoryMB: 3072 };
  return emu;
}

(async () => {
  console.log('\n[doctor.snapshotMemorySafe] 内存压力策略（纯函数）');

  await test('空闲内存 < 1GB 判为不安全（跳过保存）', () => {
    assert(doctor.snapshotMemorySafe(512) === false, '512MB 应判不安全');
    assert(doctor.snapshotMemorySafe(1023) === false, '1023MB 应判不安全');
  });

  await test('空闲内存 >= 阈值判为安全（允许保存）', () => {
    assert(doctor.snapshotMemorySafe(1024) === true, '刚好阈值应安全');
    assert(doctor.snapshotMemorySafe(8192) === true, '8GB 应安全');
  });

  await test('读不到内存（0 / NaN / 负）时不拦截，保持旧行为', () => {
    assert(doctor.snapshotMemorySafe(0) === true, '0 应不拦截');
    assert(doctor.snapshotMemorySafe(NaN) === true, 'NaN 应不拦截');
    assert(doctor.snapshotMemorySafe(-1) === true, '负值应不拦截');
  });

  await test('freeMemMB 返回正数（本机）', () => {
    const m = doctor.freeMemMB();
    assert(Number.isFinite(m) && m > 0, `freeMemMB 应为正数，得到 ${m}`);
  });

  console.log('\n[Emulator._saveViaAdb] 低内存闸门');

  await test('空闲内存 <1GB：立即跳过，不做健康检查、不启动 adb、不阻塞', async () => {
    const emu = newEmu();
    emu._freeMemMB = () => 700;          // 模拟低内存
    let healthCalled = false;
    let execCalled = false;
    emu._adbGuestHealthy = async () => { healthCalled = true; return true; };
    emu._execSave = async () => { execCalled = true; return { err: null, stdout: 'OK', stderr: '' }; };

    const t0 = Date.now();
    const ok = await emu._saveViaAdb('/fake/adb', { timeout: 60000 });
    const dt = Date.now() - t0;

    assert(ok === false, '低内存必须返回 false（放弃保存）');
    assert(healthCalled === false, '低内存应在健康检查之前就短路');
    assert(execCalled === false, '低内存绝不能真的去跑保存命令');
    assert(dt < 500, `应立即返回，不阻塞；实际 ${dt}ms`);
    const logged = emu.recentLog(10).join('\n');
    assert(/空闲内存|swap/.test(logged), '应记录跳过原因');
  });

  await test('内存充足 + guest 健康 + 命令成功：返回 true', async () => {
    const emu = newEmu();
    emu._freeMemMB = () => 8192;
    emu._adbGuestHealthy = async () => true;
    emu._execSave = async () => ({ err: null, stdout: 'OK', stderr: '' });
    const ok = await emu._saveViaAdb('/fake/adb', { timeout: 60000 });
    assert(ok === true, '正常路径应返回 true');
  });

  console.log('\n[Emulator._snapshotResourceCheck / _saveViaAdb] 磁盘将满闸门');

  await test('磁盘余量不够（< 内存*1.15 + 1GB）：资源检查判不安全', () => {
    const emu = newEmu();              // profile.memoryMB = 3072 → 需 ~4.6GB
    emu._freeMemMB = () => 8192;       // 内存充足
    emu._freeDiskMB = () => 500;       // 磁盘只剩 0.5GB
    const g = emu._snapshotResourceCheck();
    assert(g.ok === false, '磁盘不足应判不安全');
    assert(/磁盘/.test(g.reason || ''), `原因应点明磁盘，得到：${g.reason}`);
  });

  await test('磁盘将满：_saveViaAdb 跳过，不做健康检查、不启动 adb', async () => {
    const emu = newEmu();
    emu._freeMemMB = () => 8192;
    emu._freeDiskMB = () => 500;
    let healthCalled = false;
    let execCalled = false;
    emu._adbGuestHealthy = async () => { healthCalled = true; return true; };
    emu._execSave = async () => { execCalled = true; return { err: null, stdout: 'OK', stderr: '' }; };
    const ok = await emu._saveViaAdb('/fake/adb', { timeout: 60000 });
    assert(ok === false, '磁盘不足必须返回 false');
    assert(healthCalled === false && execCalled === false, '不应触碰 adb / 保存命令');
    assert(/磁盘/.test(emu.recentLog(10).join('\n')), '应记录磁盘跳过原因');
  });

  await test('内存充足 + 磁盘充足：资源检查通过', () => {
    const emu = newEmu();
    emu._freeMemMB = () => 8192;
    emu._freeDiskMB = () => 200000;    // 200GB
    assert(emu._snapshotResourceCheck().ok === true, '资源充足应通过');
  });

  console.log('\n[Emulator._saveViaAdb] 超时回收（真实 execFile 计时）');

  await test('保存命令挂死：timeout 到点被终止，返回 false 且在上限内回收', async () => {
    const emu = newEmu();
    emu._freeMemMB = () => 8192;        // 内存充足，确保走到真正的 exec
    emu._adbGuestHealthy = async () => true;
    // 用真实 execFile 对一个会挂 100s 的 node 进程计时，验证 { timeout } 真能杀掉它。
    // 跨平台（Windows / macOS / Linux 都有 node），不依赖 sleep/timeout 内置命令。
    const { execFile } = require('child_process');
    emu._execSave = (_adbPath, _args, { timeout } = {}) => new Promise((resolve) => {
      execFile(process.execPath, ['-e', 'setTimeout(() => {}, 100000)'],
        { timeout, windowsHide: true }, (err, stdout, stderr) => resolve({ err, stdout, stderr }));
    });

    const t0 = Date.now();
    const ok = await emu._saveViaAdb('/fake/adb', { timeout: 800 });
    const dt = Date.now() - t0;

    assert(ok === false, '超时必须返回 false（graceful failure）');
    assert(dt >= 700, `应真的等到 timeout 才回收（约 800ms），实际 ${dt}ms`);
    assert(dt < 8000, `回收不能拖太久，实际 ${dt}ms`);
    const logged = emu.recentLog(10).join('\n');
    assert(/超时|未完成/.test(logged), '应记录超时/未完成');
  });

  console.log('\n[Emulator.scheduleSnapshotSave] 低内存推迟（不丢数据）');

  await test('空闲内存低时：到点不保存而是改期重排，快照文件不被触碰', async () => {
    const emu = newEmu();
    emu._freeMemMB = () => 600;
    let saveCalled = false;
    emu.isAlive = async () => true;
    emu.saveSnapshotNow = async () => { saveCalled = true; return true; };

    await new Promise((resolve) => {
      emu.scheduleSnapshotSave('/fake/adb', { delay: 10, isIdle: () => true });
      setTimeout(resolve, 200);
    });
    emu.cancelSnapshotSave();

    assert(saveCalled === false, '低内存不应真的调用 saveSnapshotNow');
    const logged = emu.recentLog(10).join('\n');
    assert(/推迟快照保存/.test(logged), '应记录推迟原因');
  });

  // ---- 汇总 ----
  console.log(`\n${results.join('\n')}`);
  console.log(`\n快照内存/超时回归：${passed} 通过，${failed} 失败`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  if (failed > 0) process.exit(1);
})();
