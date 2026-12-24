'use strict';
/** 大型游戏拆分包（.apkm / .apks / .xapk）回归测试。运行：node test/bundle-test.js */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'apkstart-bundle-test-'));
process.env.APPDATA = TMP; // store 的数据目录指向临时目录，不碰真实配置
require('../src/core/store').ensureDirs();
const { isBundle, parseBundle } = require('../src/core/bundle');
const { Installer } = require('../src/core/installer');
const { AdbClient } = require('../src/core/adb');
const { buildApkBytes, buildBaseBytes, buildSplitBytes, buildStoredZip } = require('./lib/make-apk');

const so = (abi) => [{ name: `lib/${abi}/libg.so`, data: Buffer.from('ELF') }];
const base = buildBaseBytes();
const split = (abi) => buildSplitBytes(`config.${abi.replace('-', '_')}`, so(abi));
const write = (name, entries) => {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, buildStoredZip(entries));
  return p;
};
/** 分片在前、base 在后：旧代码会把第一个分片当成 base */
const apkm = (name, abi = 'arm64-v8a') => write(name, [
  { name: 'info.json', data: Buffer.from('{}') },
  { name: 'icon.png', data: Buffer.from('ICON') },
  { name: `split_config.${abi}.apk`, data: split(abi) },
  { name: 'split_config.xxhdpi.apk', data: buildSplitBytes('config.xxhdpi') },
  { name: 'base.apk', data: base },
]);

/** 假设备：记录装了什么；abilist 可控 */
function fakeInstaller(abilist) {
  const calls = [];
  const client = {
    shell: async () => abilist,
    install: async (f) => { calls.push(['install', f]); },
    installMultiple: async (f) => {
      f.forEach((x) => assert(fs.existsSync(x), '安装时分片必须还在'));
      calls.push(['multiple', f.length]);
    },
    resolveLauncher: async () => null,
    batteryOptimizeOff: async () => {},
  };
  const runtime = { ensure: async () => ({ ok: true, client }), touch() {}, client: () => client };
  const ins = new Installer(runtime, { desktopDir: TMP });
  ins.createShortcut = () => null;
  ins.switchToCompat = async () => { calls.push(['switch']); return { ok: true, client }; };
  ins.ensureCompatImage = async () => true;
  return { ins, client, calls };
}

const tests = {
  '识别 .apkm，以及被改名成 .apk 的拆分包；普通 APK 不误判': () => {
    assert(isBundle(apkm('a.apkm')));
    assert(isBundle(apkm('renamed.apk')));
    const p = path.join(TMP, 'plain.apk');
    fs.writeFileSync(p, buildApkBytes());
    assert(!isBundle(p));
  },
  'base 不在第一位也能选对；ABI 取并集；图标用包内 icon.png': async () => {
    const file = apkm('order.apkm');
    const b = await parseBundle(file);
    assert.strictEqual(b.meta.split, null);
    assert.strictEqual(b.meta.label, 'TestApp');
    assert.strictEqual(b.meta.launchActivity, 'com.example.test.Main');
    assert.deepStrictEqual(b.meta.abis, ['arm64-v8a']);
    assert.strictEqual(String(b.meta.iconPng), 'ICON');
    assert.strictEqual(b.meta.sizeBytes, fs.statSync(file).size);
    assert.strictEqual(b.files.length, 3);
    b.cleanup();
    assert(!fs.existsSync(b.files[0]));
  },
  '.apks：忽略 standalones，同名分片只留 minSdk 更高的一份': async () => {
    const b = await parseBundle(write('tool.apks', [
      { name: 'standalones/standalone-x86.apk', data: buildApkBytes() },
      { name: 'splits/base-master.apk', data: base },
      { name: 'splits/base-xxhdpi.apk', data: buildSplitBytes('config.xxhdpi') },
      { name: 'splits/base-xxhdpi_2.apk', data: buildSplitBytes('config.xxhdpi', [], { minSdk: 28 }) },
    ]));
    assert.strictEqual(b.files.length, 2);
    assert(/split-2\.apk$/.test(b.files[1]));
    b.cleanup();
  },
  '安装 .apkm 走 install-multiple，之后从本地备份重装也一样': async () => {
    const { ins, client, calls } = fakeInstaller('x86_64,arm64-v8a');
    const { app } = await ins.install(apkm('game.apkm'));
    assert.deepStrictEqual(calls, [['multiple', 3]]);
    assert.strictEqual(app.bundle, true);
    await ins.installCached(client, app);
    assert.deepStrictEqual(calls[1], ['multiple', 3]);
  },
  '只有 ABI 分片带 ARM 库时，也会提前切换到翻译镜像': async () => {
    const { ins, calls } = fakeInstaller('x86_64');
    await ins.install(apkm('arm.apkm'));
    assert.deepStrictEqual(calls.map((c) => c[0]), ['switch', 'multiple']);
  },
  '只有 32 位 ARM 的变体：直接说明原因，不切镜像也不尝试安装': async () => {
    const { ins, calls } = fakeInstaller('x86_64,arm64-v8a');
    await assert.rejects(ins.install(apkm('v7.apkm', 'armeabi-v7a')),
      (e) => e.code === 'ABI_UNSUPPORTED' && /armeabi-v7a/.test(e.message));
    assert.deepStrictEqual(calls, []);
  },
  'installMultiple：掉线重试，失败带错误码': async () => {
    const C = AdbClient;
    const f = path.join(TMP, 'plain.apk');
    let n = 0;
    const self = { exec: async () => { n += 1; if (n === 1) throw new Error('adb: device offline'); return { stdout: 'Success' }; } };
    assert.strictEqual(await C.prototype.installMultiple.call(self, [f]), 'Success');
    self.exec = async () => { throw new Error('Failure [INSTALL_FAILED_MISSING_SPLIT: x]'); };
    await assert.rejects(C.prototype.installMultiple.call(self, [f]), (e) => e.code === 'INSTALL_FAILED_MISSING_SPLIT');
  },
};

(async () => {
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    // eslint-disable-next-line no-await-in-loop
    try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed += 1; console.log(`  ✗ ${name}\n    ${e.stack}`); }
  }
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
