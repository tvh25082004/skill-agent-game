'use strict';
/**
 * 拆分安装包（.apks / .xapk / .apkm）解析。
 *
 * 大型游戏（如《部落冲突》）在 APKMirror 等站点上通常是 .apkm：一个 ZIP，里面是
 * base.apk + split_config.<abi>.apk + split_config.<dpi>.apk + 资源分片。
 * 三个容易踩的点，都在这里处理：
 *  - 每个分片都有自己的 AndroidManifest.xml，「第一个能解析的」不一定是 base；
 *  - 原生库在 ABI 分片里，只看 base 会得出「没有原生库」，ARM 判断随之失效；
 *  - bundletool 的 .apks 可能同时带 splits/ 与 standalones/，全塞给
 *    install-multiple 会因分片重名而失败。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { t } = require('./i18n');
const { parseApk } = require('./apk');
const { ZipFile } = require('./zip');

const BUNDLE_RE = /\.(apks|xapk|apkm)$/i;

/** 是不是拆分包：先看扩展名，再看内容（.apkm 被改名成 .apk 也能认出来） */
function isBundle(filePath) {
  if (BUNDLE_RE.test(filePath)) return true;
  let zip = null;
  try {
    zip = new ZipFile(filePath);
    return !zip.has('AndroidManifest.xml') && zip.names().some((n) => /\.apk$/i.test(n));
  } catch (_) {
    return false; // 不是 ZIP：交给 parseApk 报具体原因
  } finally {
    if (zip) zip.close();
  }
}

/** 同名分片只能留一个：优先能原生运行的 ABI，其次 minSdk 更高的变体 */
function variantRank(meta) {
  const abi = meta.abis.includes('x86_64') ? 2 : (meta.abis.includes('arm64-v8a') ? 1 : 0);
  return abi * 1000 + (meta.minSdk || 0);
}

/** 从已解析的分片里选出 base 与真正要安装的文件 */
function selectSplits(parts) {
  const bases = parts.filter((p) => p.meta && !p.meta.split);
  if (!bases.length) return null;
  const score = (p) => (p.meta.launchActivity ? 1e6 : 0)
    + (/(^|\/)base[^/]*\.apk$/i.test(p.name) ? 1e5 : 0) + variantRank(p.meta);
  const base = bases.reduce((a, b) => (score(b) > score(a) ? b : a));

  const bySplit = new Map();
  const chosen = [base];
  for (const p of parts) {
    if (p === base) continue;
    // 解析不了的分片不擅自丢弃，交给系统安装器给出真实错误
    if (!p.meta) { chosen.push(p); continue; }
    if (!p.meta.split || p.meta.package !== base.meta.package) continue;
    const old = bySplit.get(p.meta.split);
    if (!old || variantRank(p.meta) > variantRank(old.meta)) bySplit.set(p.meta.split, p);
  }
  chosen.push(...bySplit.values());
  return { base, chosen };
}

/**
 * 解出分片到纯 ASCII 临时目录（流式落盘：拆分包动辄 2GB+，整包读内存会失败）。
 * 返回 { meta, files, cleanup }；files[0] 一定是 base，meta.abis 是所有分片的并集。
 */
async function parseBundle(filePath) {
  const zip = new ZipFile(filePath);
  const dir = path.join(os.tmpdir(), 'apkstart-bundle', crypto.createHash('sha1')
    .update(filePath).digest('hex').slice(0, 12));
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ } };
  try {
    let names = zip.names().filter((n) => /\.apk$/i.test(n));
    if (names.some((n) => n.startsWith('splits/'))) names = names.filter((n) => n.startsWith('splits/'));
    if (!names.length) throw new Error(t('installer.noSplits'));
    fs.mkdirSync(dir, { recursive: true });

    const parts = [];
    for (let i = 0; i < names.length; i++) {
      const file = path.join(dir, `split-${i}.apk`);
      // eslint-disable-next-line no-await-in-loop
      await zip.pipeTo(names[i], fs.createWriteStream(file));
      let meta = null;
      try { meta = parseApk(file); } catch (_) { /* 见 selectSplits */ }
      parts.push({ name: names[i], file, meta });
    }

    const picked = selectSplits(parts);
    if (!picked) throw new Error(t('installer.baseParseFailed'));
    const { base, chosen } = picked;
    for (const p of parts) {
      if (!chosen.includes(p)) fs.rmSync(p.file, { force: true });
    }

    const meta = { ...base.meta, filePath, sizeBytes: fs.statSync(filePath).size };
    meta.abis = [...new Set(chosen.flatMap((p) => (p.meta ? p.meta.abis : [])))];
    // 图标位图在 dpi 分片里，base 常常只能猜一张；.apkm / .xapk 根目录自带 icon.png
    if (!meta.iconExact && zip.has('icon.png')) {
      try {
        meta.iconPng = zip.read('icon.png');
        meta.iconFile = 'icon.png';
      } catch (_) { /* 保留 base 里猜到的 */ }
    }
    return { meta, files: chosen.map((p) => p.file), cleanup };
  } catch (e) {
    cleanup();
    throw e;
  } finally {
    zip.close();
  }
}

module.exports = { isBundle, parseBundle, selectSplits };
