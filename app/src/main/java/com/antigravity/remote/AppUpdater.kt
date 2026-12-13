package com.antigravity.remote

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 直连 GitHub Releases 的应用内自更新模块：
 * - 查询最新 Release 与 APK 资产
 * - 语义化版本比对
 * - 带实时进度条的流式下载（支持取消）
 * - 通过 FileProvider 一键拉起系统安装器覆盖升级
 */
object AppUpdater {
    private const val REPO = "lizhuonya/antigravity-remote-android"
    private const val LATEST_API = "https://api.github.com/repos/$REPO/releases/latest"
    private val ioExecutor = Executors.newSingleThreadExecutor()

    data class ReleaseInfo(
        val tagName: String,
        val versionName: String,
        val title: String,
        val notes: String,
        val apkName: String,
        val downloadUrl: String,
        val sizeBytes: Long,
        val htmlUrl: String
    )

    fun getCurrentVersionName(activity: Activity): String {
        return try {
            val info = activity.packageManager.getPackageInfo(activity.packageName, 0)
            info.versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }
    }

    fun checkForUpdate(activity: Activity, silent: Boolean) {
        if (!silent) {
            Toast.makeText(activity, "正在检查 GitHub 最新版本...", Toast.LENGTH_SHORT).show()
        }

        ioExecutor.execute {
            try {
                val release = fetchLatestRelease()
                val currentVer = getCurrentVersionName(activity)

                activity.runOnUiThread {
                    if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread

                    if (release == null) {
                        if (!silent) {
                            Toast.makeText(activity, "未找到可用的发布版本", Toast.LENGTH_SHORT).show()
                        }
                        return@runOnUiThread
                    }

                    if (isNewerVersion(release.versionName, currentVer)) {
                        showUpdateDialog(activity, currentVer, release)
                    } else if (!silent) {
                        Toast.makeText(
                            activity,
                            "当前已是最新版本（v$currentVer）",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            } catch (e: Exception) {
                activity.runOnUiThread {
                    if (!silent && !activity.isFinishing && !activity.isDestroyed) {
                        Toast.makeText(
                            activity,
                            "检查更新失败：${e.message ?: "网络异常"}",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
        }
    }

    private fun fetchLatestRelease(): ReleaseInfo? {
        val conn = (URL(LATEST_API).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 12_000
            readTimeout = 15_000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "AntigravityRemote-Android")
        }
        try {
            if (conn.responseCode != HttpURLConnection.HTTP_OK) {
                throw RuntimeException("HTTP ${conn.responseCode}")
            }
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(body)
            val tag = json.optString("tag_name", "").trim()
            if (tag.isEmpty()) return null

            val assets = json.optJSONArray("assets") ?: return null
            var apkName = ""
            var downloadUrl = ""
            var sizeBytes = 0L
            for (i in 0 until assets.length()) {
                val asset = assets.optJSONObject(i) ?: continue
                val name = asset.optString("name", "")
                if (name.endsWith(".apk", ignoreCase = true)) {
                    apkName = name
                    downloadUrl = asset.optString("browser_download_url", "")
                    sizeBytes = asset.optLong("size", 0L)
                    break
                }
            }
            if (downloadUrl.isEmpty()) return null

            return ReleaseInfo(
                tagName = tag,
                versionName = tag.removePrefix("v").removePrefix("V"),
                title = json.optString("name", tag).ifBlank { tag },
                notes = json.optString("body", "").ifBlank { "包含体验优化与问题修复。" },
                apkName = apkName,
                downloadUrl = downloadUrl,
                sizeBytes = sizeBytes,
                htmlUrl = json.optString("html_url", "https://github.com/$REPO/releases/latest")
            )
        } finally {
            conn.disconnect()
        }
    }

    private fun showUpdateDialog(activity: Activity, currentVer: String, release: ReleaseInfo) {
        val sizeMb = if (release.sizeBytes > 0) {
            String.format("%.1f MB", release.sizeBytes / (1024.0 * 1024.0))
        } else {
            "未知大小"
        }
        val message = buildString {
            append("当前版本：v$currentVer\n")
            append("最新版本：v${release.versionName}（$sizeMb）\n\n")
            append(release.notes.trim())
        }

        MaterialAlertDialogBuilder(activity)
            .setTitle("发现新版本：${release.title}")
            .setMessage(message)
            .setPositiveButton("立即下载安装") { _, _ ->
                startDownloadAndInstall(activity, release)
            }
            .setNeutralButton("浏览器打开") { _, _ ->
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release.htmlUrl)))
                } catch (_: Exception) {}
            }
            .setNegativeButton("稍后再说", null)
            .show()
    }

    private fun startDownloadAndInstall(activity: Activity, release: ReleaseInfo) {
        val cancelled = AtomicBoolean(false)

        val container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(56, 36, 56, 16)
        }
        val progressBar = ProgressBar(
            activity,
            null,
            android.R.attr.progressBarStyleHorizontal
        ).apply {
            max = 100
            progress = 0
            isIndeterminate = false
        }
        val statusText = TextView(activity).apply {
            text = "正在连接 GitHub 下载..."
            setPadding(0, 20, 0, 0)
            gravity = Gravity.CENTER_HORIZONTAL
        }
        container.addView(progressBar)
        container.addView(statusText)

        val progressDialog = MaterialAlertDialogBuilder(activity)
            .setTitle("正在下载 v${release.versionName}")
            .setView(container)
            .setCancelable(false)
            .setNegativeButton("取消下载") { _, _ ->
                cancelled.set(true)
            }
            .show()

        ioExecutor.execute {
            val updateDir = File(activity.cacheDir, "updates").apply { mkdirs() }
            // 清理历史安装包缓存
            updateDir.listFiles()?.forEach { it.delete() }
            val targetApk = File(updateDir, "AntigravityRemote-v${release.versionName}.apk")

            try {
                val conn = openWithRedirects(release.downloadUrl)
                try {
                    val total = if (conn.contentLengthLong > 0L) conn.contentLengthLong else release.sizeBytes
                    var downloaded = 0L
                    var lastUiUpdate = 0L

                    conn.inputStream.use { input ->
                        FileOutputStream(targetApk).use { output ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                if (cancelled.get()) {
                                    targetApk.delete()
                                    return@execute
                                }
                                val read = input.read(buf)
                                if (read == -1) break
                                output.write(buf, 0, read)
                                downloaded += read

                                val now = System.currentTimeMillis()
                                if (now - lastUiUpdate >= 180) {
                                    lastUiUpdate = now
                                    val pct = if (total > 0) ((downloaded * 100) / total).toInt().coerceIn(0, 100) else 0
                                    val dlMb = downloaded / (1024.0 * 1024.0)
                                    val totalMb = total / (1024.0 * 1024.0)
                                    activity.runOnUiThread {
                                        if (total > 0) {
                                            progressBar.isIndeterminate = false
                                            progressBar.progress = pct
                                            statusText.text = String.format("已下载 %.1f / %.1f MB（%d%%）", dlMb, totalMb, pct)
                                        } else {
                                            progressBar.isIndeterminate = true
                                            statusText.text = String.format("已下载 %.1f MB...", dlMb)
                                        }
                                    }
                                }
                            }
                        }
                    }
                } finally {
                    conn.disconnect()
                }

                if (cancelled.get()) {
                    targetApk.delete()
                    return@execute
                }

                activity.runOnUiThread {
                    if (progressDialog.isShowing) progressDialog.dismiss()
                    installApk(activity, targetApk)
                }
            } catch (e: Exception) {
                targetApk.delete()
                activity.runOnUiThread {
                    if (progressDialog.isShowing) progressDialog.dismiss()
                    if (!cancelled.get() && !activity.isFinishing) {
                        Toast.makeText(
                            activity,
                            "下载失败：${e.message ?: "请检查网络/代理"}",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
        }
    }

    private fun openWithRedirects(startUrl: String): HttpURLConnection {
        var url = startUrl
        repeat(6) {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "AntigravityRemote-Android")
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw RuntimeException("重定向地址为空")
                url = loc
            } else if (code == HttpURLConnection.HTTP_OK) {
                return conn
            } else {
                conn.disconnect()
                throw RuntimeException("HTTP $code")
            }
        }
        throw RuntimeException("重定向次数过多")
    }

    private fun installApk(activity: Activity, apkFile: File) {
        if (!apkFile.exists() || apkFile.length() == 0L) {
            Toast.makeText(activity, "安装包无效，请重试", Toast.LENGTH_SHORT).show()
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            MaterialAlertDialogBuilder(activity)
                .setTitle("需要授予安装权限")
                .setMessage("安装包已下载完成。请先在系统设置中允许「反重力远程控制」安装未知应用，返回后再点击即可完成升级。")
                .setPositiveButton("去开启") { _, _ ->
                    try {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:${activity.packageName}")
                        )
                        activity.startActivity(intent)
                    } catch (_: Exception) {
                        Toast.makeText(activity, "请在系统设置中开启安装未知应用权限", Toast.LENGTH_LONG).show()
                    }
                }
                .setNegativeButton("取消", null)
                .show()
            return
        }

        try {
            val contentUri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(installIntent)
        } catch (e: Exception) {
            Toast.makeText(activity, "拉起安装器失败：${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    private fun isNewerVersion(remote: String, local: String): Boolean {
        val rParts = remote.split(".").map { it.takeWhile { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        val lParts = local.split(".").map { it.takeWhile { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        val maxLen = maxOf(rParts.size, lParts.size)
        for (i in 0 until maxLen) {
            val rv = rParts.getOrElse(i) { 0 }
            val lv = lParts.getOrElse(i) { 0 }
            if (rv != lv) return rv > lv
        }
        return false
    }
}
