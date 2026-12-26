'use strict';
/**
 * CI 用：用 ApkStart 真实的 Installer + AdbClient，对一个真实可安装的 APK/包
 * 跑完整的 安装 → 缓存重装 → 启动 流程（针对一台真实 adb 设备 / 模拟器）。
 *
 * 基于仓库外的 android-test/run-install.js 改写，参数化 adb 路径与报告输出，
 * 不做任何破解 / 绕过；只验证 ApkStart 自身的安装与启动管线。
 *
 *   ADB_PATH=adb node test/ci/headless-install.js <apkFile> <serial> [reportOut.json]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'apkstart-data-'));
process.env.APPDATA = dataRoot; // store.DATA_DIR = $APPDATA/apkstart（Linux 分支同此逻辑）

const R = path.join(__dirname, '..', '..', 'src', 'core');
const { setLanguage } = require(path.join(R, 'i18n'));
setLanguage('en');
const store = require(path.join(R, 'store'));
store.ensureDirs();
const { AdbClient } = require(path.join(R, 'adb'));
const { Installer } = require(path.join(R, 'installer'));

const [file, serial, reportOut] = process.argv.slice(2);
if (!file || !serial) {
  console.error('usage: headless-install.js <apkFile> <serial> [reportOut.json]');
  process.exit(2);
}
const adbPath = process.env.ADB_PATH || 'adb';
const client = new AdbClient({ adbPath, serial });
const rt = { ok: true, client, engine: 'test' };
const runtime = { ensure: async () => rt, touch() {}, client: () => client };
const ins = new Installer(runtime, { desktopDir: dataRoot });
ins.createShortcut = () => null; // 无桌面环境，跳过快捷方式
ins.switchToCompat = async () => { throw new Error('unexpected: switchToCompat (device ABI mismatch)'); };

const log = (m) => console.log(`${process.uptime().toFixed(1)}s ${m}`);
const report = { generatedAt: new Date().toISOString(), serial, input: file, steps: {} };
const rec = (k, pass, d = {}) => { report.steps[k] = { pass, ...d }; log(`[${pass ? 'PASS' : 'FAIL'}] ${k} ${JSON.stringify(d)}`); };
const finish = (code) => {
  report.result = Object.values(report.steps).every((s) => s.pass) && !report.error ? 'PASS' : 'FAIL';
  if (reportOut) { try { fs.writeFileSync(reportOut, JSON.stringify(report, null, 2)); } catch (_) { /* ignore */ } }
  log(`RESULT ${report.result}`);
  process.exit(code != null ? code : (report.result === 'PASS' ? 0 : 1));
};

(async () => {
  const abilist = (await client.shell('getprop ro.product.cpu.abilist')).toString().trim();
  log(`device abis: ${abilist}`);
  report.deviceAbis = abilist;

  const { app, warnings } = await ins.install(file, (p) => log(`[${p.stage}] ${p.message}`));
  rec('install', !!app && !!app.package, {
    package: app && app.package,
    label: app && app.label,
    version: app && app.versionName,
    code: app && app.versionCode,
    abis: app && app.abis,
    bundle: app && app.bundle,
    activity: app && app.activity,
    orientation: app && app.orientation,
    warnings,
  });

  const pmPath = (await client.shell(`pm path ${app.package}`)).toString().trim();
  rec('pm path present on device', /package:/.test(pmPath), { pmPath });

  // 数据完整性（真机验证）：写一个 marker 到应用私有数据目录，重装（update）后它必须还在。
  // 这验证 ApkStart 的 installCached 走的是「保留数据的更新安装」，不会清空用户数据。
  const MARKER = `apkstart-marker-${Date.now()}`;
  const writeOut = (await client.shell(
    `run-as ${app.package} sh -c 'mkdir -p files && printf %s "${MARKER}" > files/marker.txt && cat files/marker.txt'`,
  )).toString().trim();
  rec('write marker into app-private data', writeOut.includes(MARKER), { writeOut });

  await ins.installCached(client, app);
  rec('reinstall from cached copy', true, {});

  // 关键断言：重装后应用私有数据里的 marker 依然存在（数据未被清空）。
  const readBack = (await client.shell(
    `run-as ${app.package} cat files/marker.txt`,
  )).toString().trim();
  rec('marker survives update (user data preserved)', readBack.includes(MARKER), { readBack });

  await ins.launch(app.package, { onLog: log });
  const pid = (await client.shell(`pidof ${app.package}`)).toString().trim();
  rec('launch (process alive)', !!pid, { pid });

  // logcat 快照（只取与本包相关的行，用于报告）
  let tail = '';
  try {
    const dump = (await client.shell('logcat -d -t 400')).toString();
    tail = dump.split('\n').filter((l) => l.includes(app.package) || /ApkStartCITest/.test(l)).slice(-120).join('\n');
  } catch (_) { /* ignore */ }
  report.logcatTail = tail;

  finish();
})().catch((e) => {
  report.error = `${e && e.code ? e.code : ''} ${e && e.message ? e.message : e}\n${(e && (e.crash || e.raw || e.stack)) || ''}`;
  log(`ERROR ${report.error}`);
  finish(1);
});
