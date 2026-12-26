// Chạy bằng chính ApkStart.exe (ELECTRON_RUN_AS_NODE=1): tải môi trường Android như nút "một chạm"
const path = require('path');
const app = process.argv[2];
const { Provisioner } = require(path.join(app, 'src/core/provision'));
(async () => {
  const p = new Provisioner(app); let last = 0;
  await p.installRuntimePack((x) => { if (Date.now() - last > 15000) { last = Date.now(); console.log(x.percent, x.message); } });
  const env = await p.checkEnv();
  console.log(JSON.stringify({ adb: env.adb, emulator: env.emulator, sysimg: env.sysimg, accel: env.accel }, null, 1));
  console.log('ADB=' + p.paths().adb);
  process.exit(env.emulator.ok && env.sysimg.ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
