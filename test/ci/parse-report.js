'use strict';
/**
 * CI 用：对一个「合成的」split bundle(.apkm) 跑 ApkStart 真实的解析器
 * （bundle.parseBundle / apk.parseApk），验证包元数据 / ABI / split 识别。
 *
 * 用的是 test/lib/make-apk.js 生成的合成字节（带真实二进制 AndroidManifest），
 * 足以走通解析路径；不涉及任何第三方受版权的 APK。
 *
 *   node test/ci/parse-report.js [reportOut.json]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

require('../../src/core/store').ensureDirs();
const { isBundle, parseBundle } = require('../../src/core/bundle');
const { buildBaseBytes, buildSplitBytes, buildStoredZip, buildApkBytes } = require('../lib/make-apk');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'apkstart-parse-'));
const libEntry = (abi) => ({ name: `lib/${abi}/libnative.so`, data: Buffer.alloc(4096, 1) });

const apkm = path.join(TMP, 'demo.apkm');
fs.writeFileSync(apkm, buildStoredZip([
  { name: 'base.apk', data: buildBaseBytes() },
  { name: 'split_config.arm64_v8a.apk', data: buildSplitBytes('config.arm64_v8a', [libEntry('arm64-v8a')]) },
  { name: 'split_config.x86_64.apk', data: buildSplitBytes('config.x86_64', [libEntry('x86_64')]) },
  { name: 'split_config.xxhdpi.apk', data: buildSplitBytes('config.xxhdpi') },
]));
const plainApk = path.join(TMP, 'plain.apk');
fs.writeFileSync(plainApk, buildApkBytes());

const report = { generatedAt: new Date().toISOString(), input: path.basename(apkm), steps: {} };
const rec = (k, pass, data = {}) => {
  report.steps[k] = { pass, ...data };
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${k} ${JSON.stringify(data)}`);
};

(async () => {
  rec('bundle-detect: .apkm recognised', isBundle(apkm) === true, { isBundle: isBundle(apkm) });
  rec('bundle-detect: plain .apk not a bundle', isBundle(plainApk) === false, { isBundle: isBundle(plainApk) });

  const { meta, files, cleanup } = await parseBundle(apkm);
  try {
    rec('parse: package name', meta.package === 'com.example.test', { package: meta.package });
    rec('parse: version', meta.versionName === '1.2.3' && Number(meta.versionCode) === 7,
      { versionName: meta.versionName, versionCode: meta.versionCode });
    rec('parse: minSdk', (meta.minSdk || 0) >= 21, { minSdk: meta.minSdk });
    const abis = meta.abis || [];
    rec('abi: x86_64 present (emulator-compatible)', abis.includes('x86_64'), { abis });
    rec('abi: arm64-v8a present', abis.includes('arm64-v8a'), { abis });
    rec('split: base + splits selected', Array.isArray(files) && files.length >= 2, { fileCount: (files || []).length });
    report.meta = {
      package: meta.package,
      versionName: meta.versionName,
      versionCode: meta.versionCode,
      minSdk: meta.minSdk,
      abis,
      launchActivity: meta.launchActivity,
      orientation: meta.orientation,
      split: meta.split,
      sizeBytes: meta.sizeBytes,
      fileCount: (files || []).length,
    };
  } finally {
    try { if (typeof cleanup === 'function') cleanup(); } catch (_) { /* ignore */ }
  }

  const allPass = Object.values(report.steps).every((s) => s.pass);
  report.result = allPass ? 'PASS' : 'FAIL';
  const out = process.argv[2] || path.join(process.cwd(), 'parse-report.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`\nparse report -> ${out}  RESULT=${report.result}`);
  process.exit(allPass ? 0 : 1);
})().catch((e) => {
  console.error('ERROR', e && (e.stack || e.message));
  process.exit(1);
});
