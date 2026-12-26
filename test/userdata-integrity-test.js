'use strict';
/**
 * 回归测试：userdata 数据完整性（防「游戏/应用数据被自动清空」）。
 *
 * 覆盖的真实风险：
 *  - repairNetwork 修网失败时**自动** -wipe-data 清掉用户数据（根因）。
 *  - 破坏性操作（-wipe-data / 重建分区）前没有备份、无法回滚。
 *  - 坏的当前分区覆盖掉已有的完好备份。
 *  - 混淆「快照过期」与「userdata 真的丢了」。
 *
 * 不依赖真实 adb / QEMU / Android：用真实文件系统 + 可注入的 stub 验证字节级保全。
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TMP = path.join(os.tmpdir(), `apkstart-ud-test-${Date.now()}`);
process.env.APPDATA = TMP;
fs.mkdirSync(path.join(TMP, 'apkstart'), { recursive: true });

const userdata = require('../src/core/userdata');
const { EmulatorEngine } = require('../src/core/emulator');
const { Runtime } = require('../src/core/engine');

let passed = 0;
let failed = 0;
const results = [];
function test(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { passed++; results.push(`  \u2713 ${name}`); })
    .catch((e) => { failed++; results.push(`  \u2717 ${name}\n    ${e.message}`); });
}
function assert(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

let dirSeq = 0;
function freshAvd() {
  const d = path.join(TMP, `avd-${dirSeq++}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
/** 写一份**有效** ext4 的 userdata 镜像，并嵌入一个 marker 以便验证字节不变。 */
function writeValidUserdata(avdDir, marker = 'MARKER-village-data') {
  const img = path.join(avdDir, 'userdata-qemu.img');
  const buf = Buffer.from(userdata.buildEmptyExt4({ sizeMB: 8, encrypt: false }));
  Buffer.from(marker).copy(buf, buf.length - 64); // 把 marker 放到尾部空闲区
  fs.writeFileSync(img, buf);
  return img;
}
/** 写一份**损坏**（全零、非占位大小）的 userdata 镜像。 */
function writeCorruptUserdata(avdDir, mb = 4) {
  const img = path.join(avdDir, 'userdata-qemu.img');
  fs.writeFileSync(img, Buffer.alloc(mb * 1024 * 1024, 0));
  return img;
}

(async () => {
  const emu = new EmulatorEngine(TMP);

  console.log('\n[userdataIntact] 区分「完好」与「丢失/损坏」');
  await test('有效 ext4 → intact=true', () => {
    const d = freshAvd(); writeValidUserdata(d);
    assert(emu.userdataIntact(d) === true, '有效分区应判 intact');
  });
  await test('全零损坏 → intact=false；缺失 → intact=false', () => {
    const d1 = freshAvd(); writeCorruptUserdata(d1);
    assert(emu.userdataIntact(d1) === false, '损坏应判非 intact');
    const d2 = freshAvd();
    assert(emu.userdataIntact(d2) === false, '缺失应判非 intact');
  });

  console.log('\n[backupUserdata / rollbackUserdata] 字节级备份与回滚（marker 不变）');
  await test('备份用改名：原文件移到 .bak，字节不变', () => {
    const d = freshAvd(); const img = writeValidUserdata(d);
    const before = sha(img);
    const r = emu.backupUserdata(d, { reason: 'test' });
    assert(r.backed === true, '应完成备份');
    assert(!fs.existsSync(img), '原 userdata 应被移走（改名）');
    assert(fs.existsSync(`${img}.bak`), '.bak 应存在');
    assert(sha(`${img}.bak`) === before, '备份字节必须与原文件一致');
  });
  await test('回滚：marker 数据原样恢复', () => {
    const d = freshAvd(); const img = writeValidUserdata(d, 'MARKER-town-hall-14');
    const before = sha(img);
    emu.backupUserdata(d, { reason: 'test' });
    // 模拟 wipe 后产生了一个全新的小 userdata
    fs.writeFileSync(img, Buffer.alloc(64 * 1024, 0));
    const ok = emu.rollbackUserdata(d);
    assert(ok === true, '回滚应成功');
    assert(sha(img) === before, '回滚后字节必须与破坏前完全一致（marker 保全）');
    assert(fs.readFileSync(img).includes('MARKER-town-hall-14'), 'marker 必须仍在');
  });

  console.log('\n[backupUserdata] 绝不用「坏的当前」覆盖「好的备份」');
  await test('已有完好 .bak + 当前损坏 → 保留好备份，不覆盖', () => {
    const d = freshAvd();
    const img = path.join(d, 'userdata-qemu.img');
    // 先放一份完好的备份
    const good = Buffer.from(userdata.buildEmptyExt4({ sizeMB: 8 }));
    Buffer.from('GOOD-BACKUP').copy(good, good.length - 32);
    fs.writeFileSync(`${img}.bak`, good);
    const goodSha = sha(`${img}.bak`);
    // 当前是损坏的
    writeCorruptUserdata(d);
    const r = emu.backupUserdata(d, { reason: 'test' });
    assert(r.keptGoodBackup === true, '应保留已有完好备份');
    assert(sha(`${img}.bak`) === goodSha, '完好备份不能被坏数据覆盖');
    assert(fs.existsSync(img), '当前（坏）文件不应被移动，留给重建路径处理');
  });

  console.log('\n[_pruneUserdataBackup] 确认可用后回收备份');
  await test('清理 .bak 回收磁盘', () => {
    const d = freshAvd(); const img = writeValidUserdata(d);
    emu.backupUserdata(d, { reason: 'test' });
    assert(fs.existsSync(`${img}.bak`), '前置：应有 .bak');
    assert(emu._pruneUserdataBackup(d) === true, '应清理掉 .bak');
    assert(!fs.existsSync(`${img}.bak`), '.bak 应被删除');
  });

  console.log('\n[engine.repairNetwork] 修网失败绝不自动 -wipe-data');
  await test('修网失败：不调用 forceWipeOnNextStart，保留数据，返回 needsDataReset', async () => {
    const rt = new Runtime(TMP);
    let wipeCalled = false;
    let coldBootCalled = false;
    rt.emulator.running = () => true;                 // 视作已在跑，跳过初始 ensure
    rt.emulator.repairWifi = async () => false;       // Wi-Fi 修复失败
    rt.emulator.forceColdBootOnNextStart = () => { coldBootCalled = true; };
    rt.emulator.forceWipeOnNextStart = () => { wipeCalled = true; };  // 🔴 绝不能被调用
    rt.emulator.saveSnapshotNow = async () => true;
    rt.ensure = async () => ({ ok: true });
    rt.waitForNetwork = async () => ({ ok: false });  // 怎么都连不上网
    rt.stop = async () => {};
    rt.adbPath = () => 'adb';

    const r = await rt.repairNetwork({ onLog: () => {} });

    assert(wipeCalled === false, '🔴 修网失败绝不允许自动清数据');
    assert(coldBootCalled === true, '应走到冷启动这一步（非破坏性）');
    assert(r && r.ok === false, '仍没网应返回 ok:false');
    assert(r.wiped === false, '必须明确标记未清数据');
    assert(r.needsDataReset === true, '应提示由用户显式决定是否重置');
  });

  console.log(`\n${results.join('\n')}`);
  console.log(`\nuserdata 完整性回归：${passed} 通过，${failed} 失败`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  if (failed > 0) process.exit(1);
})();
