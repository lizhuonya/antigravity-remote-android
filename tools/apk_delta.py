#!/usr/bin/env python3
"""
AGYDLT01 APK 增量补丁生成与合成工具（借鉴 dsh-Go DSHDLT01 协议，纯标准库实现）

补丁二进制格式（大端序）：
  Header (80 bytes):
    - magic:       8 bytes  b"AGYDLT01"
    - base_sha256: 32 bytes 旧 APK 的 SHA-256
    - new_sha256:  32 bytes 新 APK 的 SHA-256
    - new_size:    8 bytes  u64 新 APK 字节长度
  Ops stream:
    - 0x01 COPY: u64 base_offset + u64 length (从旧 APK 复制)
    - 0x02 DATA: u64 length + <length bytes>  (原样写出)
    - 0x00 END
"""

import hashlib
import json
import os
import struct
import sys
import zipfile

MAGIC = b"AGYDLT01"
OP_END = 0x00
OP_COPY = 0x01
OP_DATA = 0x02
BUF_SIZE = 1024 * 1024  # 1 MiB


def sha256_file(path: str) -> bytes:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(BUF_SIZE)
            if not chunk:
                break
            h.update(chunk)
    return h.digest()


def read_zip_entry_spans(apk_path: str):
    """读取每个 ZIP 条目在文件中的真实压缩数据区 [data_start, data_end)。"""
    spans = {}
    with zipfile.ZipFile(apk_path, "r") as zf, open(apk_path, "rb") as raw:
        for info in zf.infolist():
            header_offset = info.header_offset
            raw.seek(header_offset)
            lfh = raw.read(30)
            if len(lfh) < 30 or lfh[:4] != b"PK\x03\x04":
                continue
            fname_len, extra_len = struct.unpack("<HH", lfh[26:30])
            data_start = header_offset + 30 + fname_len + extra_len
            data_size = info.compress_size
            if data_size <= 0:
                continue
            spans[info.filename] = (
                data_start,
                data_size,
                info.CRC,
                info.compress_type,
            )
    return spans


def bytes_equal(f1, off1: int, f2, off2: int, length: int) -> bool:
    f1.seek(off1)
    f2.seek(off2)
    remaining = length
    while remaining > 0:
        n = min(BUF_SIZE, remaining)
        b1 = f1.read(n)
        b2 = f2.read(n)
        if len(b1) != n or b1 != b2:
            return False
        remaining -= n
    return True


def make_patch(base_path: str, new_path: str, out_path: str) -> dict:
    base_sha = sha256_file(base_path)
    new_sha = sha256_file(new_path)
    new_size = os.path.getsize(new_path)

    base_spans = read_zip_entry_spans(base_path)
    new_spans = read_zip_entry_spans(new_path)

    # 找出新 APK 中所有可从旧 APK 原样 COPY 的区间 (new_start, length, base_start)
    copy_regions = []
    with open(base_path, "rb") as fb, open(new_path, "rb") as fn:
        for name, (n_off, n_len, n_crc, n_method) in new_spans.items():
            b = base_spans.get(name)
            if not b:
                continue
            b_off, b_len, b_crc, b_method = b
            if b_len == n_len and b_crc == n_crc and b_method == n_method:
                if bytes_equal(fb, b_off, fn, n_off, n_len):
                    copy_regions.append((n_off, n_len, b_off))

    copy_regions.sort(key=lambda x: x[0])

    # 过滤掉极罕见的重叠区间，构建按新 APK 顺序排列的 ops 列表
    raw_ops = []
    cursor = 0
    for n_off, n_len, b_off in copy_regions:
        if n_off < cursor:
            continue
        if n_off > cursor:
            raw_ops.append((OP_DATA, cursor, n_off - cursor))
        raw_ops.append((OP_COPY, b_off, n_len))
        cursor = n_off + n_len
    if cursor < new_size:
        raw_ops.append((OP_DATA, cursor, new_size - cursor))

    # 合并相邻同类操作（连续 DATA 或旧 APK 中首尾相接的 COPY）
    merged_ops = []
    for op, off, length in raw_ops:
        if length <= 0:
            continue
        if merged_ops and merged_ops[-1][0] == op:
            prev_op, prev_off, prev_len = merged_ops[-1]
            if prev_off + prev_len == off:
                merged_ops[-1] = (prev_op, prev_off, prev_len + length)
                continue
        merged_ops.append((op, off, length))

    tmp_out = out_path + ".tmp"
    with open(new_path, "rb") as fn, open(tmp_out, "wb") as fout:
        fout.write(MAGIC)
        fout.write(base_sha)
        fout.write(new_sha)
        fout.write(struct.pack(">Q", new_size))

        for op, off, length in merged_ops:
            if op == OP_COPY:
                fout.write(struct.pack(">BQQ", OP_COPY, off, length))
            else:
                fout.write(struct.pack(">BQ", OP_DATA, length))
                fn.seek(off)
                rem = length
                while rem > 0:
                    chunk = fn.read(min(BUF_SIZE, rem))
                    if not chunk:
                        raise RuntimeError("Unexpected EOF while reading new APK")
                    fout.write(chunk)
                    rem -= len(chunk)

        fout.write(struct.pack(">B", OP_END))

    # 写出落盘前强制回放校验，确保 100% 逐字节还原新 APK
    verify_out = out_path + ".verify.apk"
    try:
        apply_patch(base_path, tmp_out, verify_out)
        if sha256_file(verify_out) != new_sha:
            raise RuntimeError("Patch self-verify SHA-256 mismatch")
    finally:
        if os.path.exists(verify_out):
            os.remove(verify_out)

    os.replace(tmp_out, out_path)
    patch_size = os.path.getsize(out_path)
    patch_sha = sha256_file(out_path).hex()
    ratio = (patch_size / new_size) if new_size > 0 else 1.0
    return {
        "base_sha256": base_sha.hex(),
        "new_sha256": new_sha.hex(),
        "new_size": new_size,
        "patch_size": patch_size,
        "patch_sha256": patch_sha,
        "ratio": ratio,
    }


def apply_patch(base_path: str, patch_path: str, out_path: str) -> None:
    actual_base_sha = sha256_file(base_path)
    h_out = hashlib.sha256()
    written = 0

    with open(base_path, "rb") as fb, open(patch_path, "rb") as fp, open(out_path, "wb") as fo:
        header = fp.read(80)
        if len(header) != 80 or header[:8] != MAGIC:
            raise ValueError("Invalid delta patch magic")
        base_sha = header[8:40]
        new_sha = header[40:72]
        (new_size,) = struct.unpack(">Q", header[72:80])

        if actual_base_sha != base_sha:
            raise ValueError("Base APK SHA-256 mismatch")

        while True:
            op_b = fp.read(1)
            if not op_b:
                raise ValueError("Unexpected EOF in patch stream")
            op = op_b[0]
            if op == OP_END:
                break
            elif op == OP_COPY:
                args = fp.read(16)
                if len(args) != 16:
                    raise ValueError("Truncated COPY op")
                off, length = struct.unpack(">QQ", args)
                if written + length > new_size:
                    raise ValueError("Output exceeds target size")
                fb.seek(off)
                rem = length
                while rem > 0:
                    chunk = fb.read(min(BUF_SIZE, rem))
                    if not chunk:
                        raise ValueError("COPY out of base APK bounds")
                    fo.write(chunk)
                    h_out.update(chunk)
                    written += len(chunk)
                    rem -= len(chunk)
            elif op == OP_DATA:
                args = fp.read(8)
                if len(args) != 8:
                    raise ValueError("Truncated DATA op")
                (length,) = struct.unpack(">Q", args)
                if written + length > new_size:
                    raise ValueError("Output exceeds target size")
                rem = length
                while rem > 0:
                    chunk = fp.read(min(BUF_SIZE, rem))
                    if not chunk:
                        raise ValueError("Truncated DATA payload")
                    fo.write(chunk)
                    h_out.update(chunk)
                    written += len(chunk)
                    rem -= len(chunk)
            else:
                raise ValueError(f"Unknown op: {op}")

        if written != new_size:
            raise ValueError(f"Target size mismatch: {written} != {new_size}")
        if h_out.digest() != new_sha:
            raise ValueError("Target SHA-256 mismatch")


def build_manifest(new_version: str, new_apk: str, out_dir: str, old_apks: list):
    os.makedirs(out_dir, exist_ok=True)
    new_sha = sha256_file(new_apk).hex()
    new_size = os.path.getsize(new_apk)
    apk_name = os.path.basename(new_apk)

    patches = []
    for spec in old_apks:
        if "=" in spec:
            from_ver, old_path = spec.split("=", 1)
        else:
            old_path = spec
            from_ver = os.path.basename(old_path)
        if not os.path.exists(old_path):
            print(f"[skip] old apk not found: {old_path}")
            continue

        patch_name = f"AntigravityRemote-v{new_version}-from-{from_ver}-arm64.agydelta"
        patch_path = os.path.join(out_dir, patch_name)
        info = make_patch(old_path, new_apk, patch_path)
        pct = info["ratio"] * 100.0
        print(
            f"[delta] {from_ver} -> v{new_version}: "
            f"{info['patch_size'] / (1024 * 1024):.2f} MB ({pct:.1f}% of full APK)"
        )
        if info["ratio"] >= 0.60:
            print(f"[drop] {patch_name} >= 60% of full APK, removing")
            os.remove(patch_path)
            continue
        patches.append(
            {
                "fromVersion": from_ver,
                "fromSha256": info["base_sha256"],
                "name": patch_name,
                "size": info["patch_size"],
                "sha256": info["patch_sha256"],
            }
        )

    manifest = {
        "schema": 1,
        "version": new_version,
        "apkName": apk_name,
        "apkSize": new_size,
        "apkSha256": new_sha,
        "patches": patches,
    }
    manifest_path = os.path.join(out_dir, "update_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"[ok] manifest written: {manifest_path} ({len(patches)} patches)")


def main():
    if len(sys.argv) < 2:
        print("Usage:")
        print("  apk_delta.py make <base.apk> <new.apk> <out.agydelta>")
        print("  apk_delta.py apply <base.apk> <patch.agydelta> <out.apk>")
        print("  apk_delta.py manifest <new_version> <new.apk> <out_dir> [v1.6.0=old.apk ...]")
        sys.exit(1)

    cmd = sys.argv[1]
    if cmd == "make":
        info = make_patch(sys.argv[2], sys.argv[3], sys.argv[4])
        print(json.dumps(info, indent=2))
    elif cmd == "apply":
        apply_patch(sys.argv[2], sys.argv[3], sys.argv[4])
        print("OK")
    elif cmd == "manifest":
        build_manifest(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5:])
    else:
        raise SystemExit(f"Unknown command: {cmd}")


if __name__ == "__main__":
    main()
