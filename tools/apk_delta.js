#!/usr/bin/env node
/**
 * AGYDLT01 APK 增量补丁生成与合成工具（Node.js 零依赖标准库实现，与 DeltaPatcher.kt / apk_delta.py 完全互通）
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MAGIC = Buffer.from("AGYDLT01", "ascii");
const OP_END = 0x00;
const OP_COPY = 0x01;
const OP_DATA = 0x02;
const BUF_SIZE = 1024 * 1024; // 1 MiB

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.allocUnsafe(BUF_SIZE);
  try {
    let pos = 0;
    while (true) {
      const n = fs.readSync(fd, buf, 0, BUF_SIZE, pos);
      if (n <= 0) break;
      hash.update(buf.subarray(0, n));
      pos += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest();
}

/**
 * 解析 ZIP 中央目录与本地文件头，返回 Map<entryName, { dataStart, dataSize, crc, method }>
 */
function readZipEntrySpans(apkPath) {
  const stat = fs.statSync(apkPath);
  const fileSize = stat.size;
  const fd = fs.openSync(apkPath, "r");
  try {
    const tailSize = Math.min(fileSize, 65557);
    const tail = Buffer.allocUnsafe(tailSize);
    fs.readSync(fd, tail, 0, tailSize, fileSize - tailSize);

    // 从后往前找 EOCD (0x06054b50)
    let eocdPos = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        const commentLen = tail.readUInt16LE(i + 20);
        if (i + 22 + commentLen === tailSize) {
          eocdPos = i;
          break;
        }
      }
    }
    if (eocdPos < 0) {
      throw new Error(`Cannot find ZIP EOCD in ${apkPath}`);
    }

    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);
    const cdBuf = Buffer.allocUnsafe(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    const spans = new Map();
    const lfhBuf = Buffer.allocUnsafe(30);
    let p = 0;
    while (p + 46 <= cdSize) {
      if (cdBuf.readUInt32LE(p) !== 0x02014b50) break;
      const method = cdBuf.readUInt16LE(p + 10);
      const crc = cdBuf.readUInt32LE(p + 16);
      const compSize = cdBuf.readUInt32LE(p + 20);
      const nameLen = cdBuf.readUInt16LE(p + 28);
      const extraLen = cdBuf.readUInt16LE(p + 30);
      const commentLen = cdBuf.readUInt16LE(p + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(p + 42);
      const name = cdBuf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
      p += 46 + nameLen + extraLen + commentLen;

      if (compSize <= 0) continue;
      fs.readSync(fd, lfhBuf, 0, 30, localHeaderOffset);
      if (lfhBuf.readUInt32LE(0) !== 0x04034b50) continue;
      const lfhNameLen = lfhBuf.readUInt16LE(26);
      const lfhExtraLen = lfhBuf.readUInt16LE(28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      spans.set(name, { dataStart, dataSize: compSize, crc, method });
    }
    return spans;
  } finally {
    fs.closeSync(fd);
  }
}

function bytesEqual(fd1, off1, fd2, off2, length, b1, b2) {
  let rem = length;
  let p1 = off1;
  let p2 = off2;
  while (rem > 0) {
    const n = Math.min(b1.length, rem);
    const r1 = fs.readSync(fd1, b1, 0, n, p1);
    const r2 = fs.readSync(fd2, b2, 0, n, p2);
    if (r1 !== n || r2 !== n || !b1.subarray(0, n).equals(b2.subarray(0, n))) {
      return false;
    }
    p1 += n;
    p2 += n;
    rem -= n;
  }
  return true;
}

function writeU64BE(buf, offset, value) {
  buf.writeBigUInt64BE(BigInt(value), offset);
}

function makePatch(basePath, newPath, outPath) {
  const baseSha = sha256File(basePath);
  const newSha = sha256File(newPath);
  const newSize = fs.statSync(newPath).size;

  const baseSpans = readZipEntrySpans(basePath);
  const newSpans = readZipEntrySpans(newPath);

  const copyRegions = [];
  const fb = fs.openSync(basePath, "r");
  const fn = fs.openSync(newPath, "r");
  const b1 = Buffer.allocUnsafe(BUF_SIZE);
  const b2 = Buffer.allocUnsafe(BUF_SIZE);
  try {
    for (const [name, n] of newSpans.entries()) {
      const b = baseSpans.get(name);
      if (!b) continue;
      if (b.dataSize === n.dataSize && b.crc === n.crc && b.method === n.method) {
        if (bytesEqual(fb, b.dataStart, fn, n.dataStart, n.dataSize, b1, b2)) {
          copyRegions.push({ nOff: n.dataStart, len: n.dataSize, bOff: b.dataStart });
        }
      }
    }
  } finally {
    fs.closeSync(fb);
    fs.closeSync(fn);
  }

  copyRegions.sort((a, b) => a.nOff - b.nOff);

  const rawOps = [];
  let cursor = 0;
  for (const r of copyRegions) {
    if (r.nOff < cursor) continue;
    if (r.nOff > cursor) {
      rawOps.push({ op: OP_DATA, off: cursor, len: r.nOff - cursor });
    }
    rawOps.push({ op: OP_COPY, off: r.bOff, len: r.len });
    cursor = r.nOff + r.len;
  }
  if (cursor < newSize) {
    rawOps.push({ op: OP_DATA, off: cursor, len: newSize - cursor });
  }

  const mergedOps = [];
  for (const item of rawOps) {
    if (item.len <= 0) continue;
    const prev = mergedOps[mergedOps.length - 1];
    if (prev && prev.op === item.op && prev.off + prev.len === item.off) {
      prev.len += item.len;
    } else {
      mergedOps.push({ ...item });
    }
  }

  const tmpOut = outPath + ".tmp";
  const fnRead = fs.openSync(newPath, "r");
  const fout = fs.openSync(tmpOut, "w");
  const copyBuf = Buffer.allocUnsafe(BUF_SIZE);
  try {
    const header = Buffer.allocUnsafe(80);
    MAGIC.copy(header, 0);
    baseSha.copy(header, 8);
    newSha.copy(header, 40);
    writeU64BE(header, 72, newSize);
    fs.writeSync(fout, header);

    const copyHeader = Buffer.allocUnsafe(17);
    const dataHeader = Buffer.allocUnsafe(9);
    for (const item of mergedOps) {
      if (item.op === OP_COPY) {
        copyHeader[0] = OP_COPY;
        writeU64BE(copyHeader, 1, item.off);
        writeU64BE(copyHeader, 9, item.len);
        fs.writeSync(fout, copyHeader);
      } else {
        dataHeader[0] = OP_DATA;
        writeU64BE(dataHeader, 1, item.len);
        fs.writeSync(fout, dataHeader);
        let rem = item.len;
        let pos = item.off;
        while (rem > 0) {
          const n = Math.min(BUF_SIZE, rem);
          const r = fs.readSync(fnRead, copyBuf, 0, n, pos);
          if (r !== n) throw new Error("Unexpected EOF reading new APK");
          fs.writeSync(fout, copyBuf, 0, n);
          pos += n;
          rem -= n;
        }
      }
    }
    fs.writeSync(fout, Buffer.from([OP_END]));
  } finally {
    fs.closeSync(fnRead);
    fs.closeSync(fout);
  }

  // 生成后强制回放校验，确保 100% 逐字节还原新 APK
  const verifyPath = outPath + ".verify.apk";
  try {
    applyPatch(basePath, tmpOut, verifyPath);
    if (!sha256File(verifyPath).equals(newSha)) {
      throw new Error("Patch self-verify SHA-256 mismatch");
    }
  } finally {
    if (fs.existsSync(verifyPath)) fs.unlinkSync(verifyPath);
  }

  fs.renameSync(tmpOut, outPath);
  const patchSize = fs.statSync(outPath).size;
  const patchSha = sha256File(outPath).toString("hex");
  return {
    base_sha256: baseSha.toString("hex"),
    new_sha256: newSha.toString("hex"),
    new_size: newSize,
    patch_size: patchSize,
    patch_sha256: patchSha,
    ratio: newSize > 0 ? patchSize / newSize : 1.0,
  };
}

function applyPatch(basePath, patchPath, outPath) {
  const actualBaseSha = sha256File(basePath);
  const hOut = crypto.createHash("sha256");
  const fb = fs.openSync(basePath, "r");
  const fp = fs.openSync(patchPath, "r");
  const fo = fs.openSync(outPath, "w");
  const buf = Buffer.allocUnsafe(BUF_SIZE);
  let pPos = 0;

  function readExact(length) {
    const out = Buffer.allocUnsafe(length);
    const n = fs.readSync(fp, out, 0, length, pPos);
    if (n !== length) throw new Error("Unexpected EOF in patch");
    pPos += n;
    return out;
  }

  try {
    const header = readExact(80);
    if (!header.subarray(0, 8).equals(MAGIC)) throw new Error("Invalid magic");
    const baseSha = header.subarray(8, 40);
    const newSha = header.subarray(40, 72);
    const newSize = Number(header.readBigUInt64BE(72));
    if (!actualBaseSha.equals(baseSha)) throw new Error("Base SHA-256 mismatch");

    let written = 0;
    while (true) {
      const op = readExact(1)[0];
      if (op === OP_END) break;
      if (op === OP_COPY) {
        const args = readExact(16);
        let off = Number(args.readBigUInt64BE(0));
        let rem = Number(args.readBigUInt64BE(8));
        if (written + rem > newSize) throw new Error("Output exceeds target size");
        while (rem > 0) {
          const n = Math.min(BUF_SIZE, rem);
          const r = fs.readSync(fb, buf, 0, n, off);
          if (r !== n) throw new Error("COPY out of bounds");
          fs.writeSync(fo, buf, 0, n);
          hOut.update(buf.subarray(0, n));
          off += n;
          written += n;
          rem -= n;
        }
      } else if (op === OP_DATA) {
        const args = readExact(8);
        let rem = Number(args.readBigUInt64BE(0));
        if (written + rem > newSize) throw new Error("Output exceeds target size");
        while (rem > 0) {
          const n = Math.min(BUF_SIZE, rem);
          const r = fs.readSync(fp, buf, 0, n, pPos);
          if (r !== n) throw new Error("DATA truncated");
          pPos += r;
          fs.writeSync(fo, buf, 0, n);
          hOut.update(buf.subarray(0, n));
          written += n;
          rem -= n;
        }
      } else {
        throw new Error(`Unknown op: ${op}`);
      }
    }
    if (written !== newSize) throw new Error(`Target size mismatch: ${written} != ${newSize}`);
    if (!hOut.digest().equals(newSha)) throw new Error("Target SHA-256 mismatch");
  } finally {
    fs.closeSync(fb);
    fs.closeSync(fp);
    fs.closeSync(fo);
  }
}

function buildManifest(newVersion, newApk, outDir, oldSpecs) {
  fs.mkdirSync(outDir, { recursive: true });
  const newSha = sha256File(newApk).toString("hex");
  const newSize = fs.statSync(newApk).size;
  const apkName = path.basename(newApk);

  const patches = [];
  for (const spec of oldSpecs) {
    const eqIdx = spec.indexOf("=");
    const fromVer = eqIdx >= 0 ? spec.slice(0, eqIdx) : path.basename(spec);
    const oldPath = eqIdx >= 0 ? spec.slice(eqIdx + 1) : spec;
    if (!fs.existsSync(oldPath)) {
      console.log(`[skip] old apk not found: ${oldPath}`);
      continue;
    }
    const patchName = `AntigravityRemote-v${newVersion}-from-${fromVer}-arm64.agydelta`;
    const patchPath = path.join(outDir, patchName);
    const info = makePatch(oldPath, newApk, patchPath);
    const pct = (info.ratio * 100).toFixed(2);
    console.log(
      `[delta] ${fromVer} -> v${newVersion}: ${(info.patch_size / (1024 * 1024)).toFixed(2)} MB (${pct}% of full APK)`
    );
    if (info.ratio >= 0.6) {
      console.log(`[drop] ${patchName} >= 60%, removing`);
      fs.unlinkSync(patchPath);
      continue;
    }
    patches.push({
      fromVersion: fromVer,
      fromSha256: info.base_sha256,
      name: patchName,
      size: info.patch_size,
      sha256: info.patch_sha256,
    });
  }

  const manifest = {
    schema: 1,
    version: newVersion,
    apkName,
    apkSize: newSize,
    apkSha256: newSha,
    patches,
  };
  const manifestPath = path.join(outDir, "update_manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  console.log(`[ok] manifest written: ${manifestPath} (${patches.length} patches)`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "make") {
  console.log(JSON.stringify(makePatch(args[0], args[1], args[2]), null, 2));
} else if (cmd === "apply") {
  applyPatch(args[0], args[1], args[2]);
  console.log("OK");
} else if (cmd === "manifest") {
  buildManifest(args[0], args[1], args[2], args.slice(3));
} else {
  console.error("Usage: node tools/apk_delta.js <make|apply|manifest> ...");
  process.exit(1);
}
