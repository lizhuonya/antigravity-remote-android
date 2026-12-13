package com.antigravity.remote

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.MessageDigest

/**
 * AGYDLT01 增量补丁流式合成器（纯 Kotlin，零 Native 依赖，借鉴 dsh-Go DSHDLT01 协议）：
 * 利用当前已安装的旧 APK + 几 MB 差分补丁，在本地流式拼出逐字节一致的新版 APK，
 * 并在合成完成后严格校验长度与 SHA-256。
 */
object DeltaPatcher {
    private val MAGIC = "AGYDLT01".toByteArray(Charsets.US_ASCII)
    private const val OP_END = 0
    private const val OP_COPY = 1
    private const val OP_DATA = 2
    private const val BUF_SIZE = 512 * 1024 // 512 KiB 流式缓冲，低内存不 OOM

    fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { fis ->
            val buf = ByteArray(BUF_SIZE)
            while (true) {
                val n = fis.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().toHexString()
    }

    fun applyPatch(
        baseApk: File,
        patchFile: File,
        outApk: File,
        expectedTargetSha256: String,
        expectedTargetSize: Long,
        onProgress: ((writtenBytes: Long, totalBytes: Long) -> Unit)? = null
    ) {
        if (!baseApk.exists() || !baseApk.canRead()) {
            throw IllegalStateException("无法读取当前已安装的旧安装包")
        }
        val actualBaseSha = sha256Hex(baseApk)

        val mdOut = MessageDigest.getInstance("SHA-256")
        var written = 0L
        var lastCallbackAt = 0L
        val buf = ByteArray(BUF_SIZE)

        try {
            RandomAccessFile(baseApk, "r").use { raf ->
                DataInputStream(BufferedInputStream(FileInputStream(patchFile), BUF_SIZE)).use { dis ->
                    val magic = ByteArray(8)
                    dis.readFully(magic)
                    if (!magic.contentEquals(MAGIC)) {
                        throw IllegalArgumentException("补丁格式标识不匹配")
                    }

                    val headerBaseSha = ByteArray(32).also { dis.readFully(it) }.toHexString()
                    val headerTargetSha = ByteArray(32).also { dis.readFully(it) }.toHexString()
                    val headerTargetSize = dis.readLong()

                    if (!actualBaseSha.equals(headerBaseSha, ignoreCase = true)) {
                        throw IllegalStateException("本机安装包校验不匹配")
                    }
                    if (!headerTargetSha.equals(expectedTargetSha256, ignoreCase = true) ||
                        headerTargetSize != expectedTargetSize
                    ) {
                        throw IllegalStateException("补丁目标信息与发布清单不一致")
                    }

                    BufferedOutputStream(FileOutputStream(outApk), BUF_SIZE).use { bos ->
                        while (true) {
                            val op = dis.readUnsignedByte()
                            when (op) {
                                OP_END -> break
                                OP_COPY -> {
                                    val offset = dis.readLong()
                                    var remaining = dis.readLong()
                                    if (offset < 0 || remaining < 0 || written + remaining > headerTargetSize) {
                                        throw IllegalStateException("COPY 指令越界")
                                    }
                                    raf.seek(offset)
                                    while (remaining > 0) {
                                        val toRead = minOf(buf.size.toLong(), remaining).toInt()
                                        val read = raf.read(buf, 0, toRead)
                                        if (read <= 0) throw IllegalStateException("读取旧包越界")
                                        bos.write(buf, 0, read)
                                        mdOut.update(buf, 0, read)
                                        written += read
                                        remaining -= read
                                        val now = System.currentTimeMillis()
                                        if (now - lastCallbackAt >= 120) {
                                            lastCallbackAt = now
                                            onProgress?.invoke(written, headerTargetSize)
                                        }
                                    }
                                }
                                OP_DATA -> {
                                    var remaining = dis.readLong()
                                    if (remaining < 0 || written + remaining > headerTargetSize) {
                                        throw IllegalStateException("DATA 指令越界")
                                    }
                                    while (remaining > 0) {
                                        val toRead = minOf(buf.size.toLong(), remaining).toInt()
                                        dis.readFully(buf, 0, toRead)
                                        bos.write(buf, 0, toRead)
                                        mdOut.update(buf, 0, toRead)
                                        written += toRead
                                        remaining -= toRead
                                        val now = System.currentTimeMillis()
                                        if (now - lastCallbackAt >= 120) {
                                            lastCallbackAt = now
                                            onProgress?.invoke(written, headerTargetSize)
                                        }
                                    }
                                }
                                else -> throw IllegalStateException("未知补丁指令：$op")
                            }
                        }
                        bos.flush()
                    }

                    if (written != headerTargetSize) {
                        throw IllegalStateException("合成长度不匹配：$written != $headerTargetSize")
                    }
                    val actualTargetSha = mdOut.digest().toHexString()
                    if (!actualTargetSha.equals(headerTargetSha, ignoreCase = true)) {
                        throw IllegalStateException("合成安装包 SHA-256 校验失败")
                    }
                    onProgress?.invoke(written, headerTargetSize)
                }
            }
        } catch (e: Exception) {
            if (outApk.exists()) outApk.delete()
            throw e
        }
    }

    private fun ByteArray.toHexString(): String {
        val sb = StringBuilder(size * 2)
        for (b in this) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }
}
