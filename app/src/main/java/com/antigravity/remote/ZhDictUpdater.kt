package com.antigravity.remote

import android.app.Activity
import android.content.Context
import android.widget.Toast
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 汉化词典热更新器：
 * 直连 QingniaoDawn/Antigravity-YiJianHanHua GitHub 最新版本拉取 zh_data.json，
 * 精简并缓存到应用私有目录后，通过 WebExtension 原生通道热推给前端引擎，免重装 APK 即刻生效。
 */
object ZhDictUpdater {
    private const val UPSTREAM_REPO = "QingniaoDawn/Antigravity-YiJianHanHua"
    private const val LATEST_API = "https://api.github.com/repos/$UPSTREAM_REPO/releases/latest"
    private const val OVERRIDE_FILE_NAME = "zh_dict_override.json"
    private val ioExecutor = Executors.newSingleThreadExecutor()

    data class DictOverride(
        val version: String,
        val jsonText: String,
        val exactCount: Int
    )

    fun getOverrideFile(context: Context): File = File(context.filesDir, OVERRIDE_FILE_NAME)

    fun loadLocalOverride(context: Context, prefs: AppPrefs): DictOverride? {
        val file = getOverrideFile(context)
        if (!file.exists() || file.length() < 1024L) return null
        return try {
            val text = file.readText(Charsets.UTF_8)
            val obj = JSONObject(text)
            val exactCount = obj.optJSONObject("exact")?.length() ?: 0
            if (exactCount < 1000) return null
            val version = obj.optString("releaseTag", prefs.zhDictVersion).ifBlank { prefs.zhDictVersion }
            DictOverride(version = version, jsonText = text, exactCount = exactCount)
        } catch (_: Exception) {
            null
        }
    }

    fun checkAndUpdate(
        activity: Activity,
        prefs: AppPrefs,
        translatorBridge: TranslatorBridge,
        silent: Boolean = false
    ) {
        if (!silent) {
            Toast.makeText(activity, "正在检查最新汉化词典...", Toast.LENGTH_SHORT).show()
        }

        ioExecutor.execute {
            try {
                val latestTag = fetchLatestReleaseTag()
                val currentVer = prefs.zhDictVersion
                val hasNewer = isNewerVersion(latestTag, currentVer)

                if (!hasNewer && silent) return@execute

                if (!hasNewer) {
                    activity.runOnUiThread {
                        if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                        MaterialAlertDialogBuilder(activity)
                            .setTitle("汉化词典已是最新")
                            .setMessage("当前生效词典版本：$currentVer\n上游最新版本：$latestTag\n\n是否强制重新同步一次？")
                            .setNegativeButton("取消", null)
                            .setPositiveButton("重新同步") { _, _ ->
                                downloadAndApply(activity, prefs, translatorBridge, latestTag)
                            }
                            .show()
                    }
                    return@execute
                }

                if (silent) {
                    // 静默模式自动热更新，无弹窗打扰
                    downloadAndApply(activity, prefs, translatorBridge, latestTag, silent = true)
                } else {
                    activity.runOnUiThread {
                        if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                        MaterialAlertDialogBuilder(activity)
                            .setTitle("发现新版汉化词典 $latestTag")
                            .setMessage("当前版本：$currentVer → 最新版本：$latestTag\n\n无需重新安装 APK，下载约几百 KB 即可热更新生效。")
                            .setNegativeButton("稍后", null)
                            .setPositiveButton("立即热更新") { _, _ ->
                                downloadAndApply(activity, prefs, translatorBridge, latestTag)
                            }
                            .show()
                    }
                }
            } catch (e: Exception) {
                if (!silent) {
                    activity.runOnUiThread {
                        if (!activity.isFinishing && !activity.isDestroyed) {
                            Toast.makeText(
                                activity,
                                "检查词典失败：${e.message ?: "请检查网络/代理"}",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                }
            }
        }
    }

    private fun downloadAndApply(
        activity: Activity,
        prefs: AppPrefs,
        translatorBridge: TranslatorBridge,
        tag: String,
        silent: Boolean = false
    ) {
        if (!silent) {
            activity.runOnUiThread {
                if (!activity.isFinishing && !activity.isDestroyed) {
                    Toast.makeText(activity, "正在拉取词典 $tag...", Toast.LENGTH_SHORT).show()
                }
            }
        }

        ioExecutor.execute {
            try {
                val rawJson = downloadZhDataJson(tag)
                val full = JSONObject(rawJson)
                val exactObj = full.optJSONObject("exact")
                    ?: throw IllegalStateException("词典格式异常：缺少 exact")
                val exactCount = exactObj.length()
                if (exactCount < 1000) {
                    throw IllegalStateException("词典词条数量异常（$exactCount）")
                }

                val slim = JSONObject().apply {
                    put("version", full.optString("version", tag))
                    put("releaseTag", tag)
                    put("exact", exactObj)
                    put("prefix", full.optJSONObject("prefix") ?: JSONObject())
                    put("core", full.optJSONObject("core") ?: JSONObject())
                    put("regex", full.optJSONArray("regex") ?: JSONArray())
                    put("exempt", full.optJSONArray("exempt") ?: JSONArray())
                    put("mentionCategories", full.optJSONArray("mentionCategories") ?: JSONArray())
                }
                val slimText = slim.toString()

                val targetFile = getOverrideFile(activity.applicationContext)
                val tmpFile = File(activity.applicationContext.filesDir, "$OVERRIDE_FILE_NAME.tmp")
                tmpFile.writeText(slimText, Charsets.UTF_8)
                if (targetFile.exists()) targetFile.delete()
                if (!tmpFile.renameTo(targetFile)) {
                    targetFile.writeText(slimText, Charsets.UTF_8)
                    tmpFile.delete()
                }

                prefs.zhDictVersion = tag
                translatorBridge.pushHotDict(tag, slimText)

                activity.runOnUiThread {
                    if (!activity.isFinishing && !activity.isDestroyed) {
                        val msg = "汉化词典已热更新至 $tag（共 $exactCount 词条，已立即生效）"
                        Toast.makeText(activity, msg, Toast.LENGTH_LONG).show()
                    }
                }
            } catch (e: Exception) {
                if (!silent) {
                    activity.runOnUiThread {
                        if (!activity.isFinishing && !activity.isDestroyed) {
                            Toast.makeText(
                                activity,
                                "词典热更新失败：${e.message ?: "网络异常"}",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                }
            }
        }
    }

    private fun fetchLatestReleaseTag(): String {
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
            val tag = JSONObject(body).optString("tag_name", "").trim()
            if (tag.isEmpty()) throw RuntimeException("未获取到词典版本号")
            return tag
        } finally {
            conn.disconnect()
        }
    }

    private fun downloadZhDataJson(tag: String): String {
        val urls = listOf(
            "https://raw.githubusercontent.com/$UPSTREAM_REPO/$tag/zh_data.json",
            "https://github.com/$UPSTREAM_REPO/raw/$tag/zh_data.json"
        )
        var lastError: Exception? = null
        for (url in urls) {
            try {
                return fetchTextWithRedirects(url)
            } catch (e: Exception) {
                lastError = e
            }
        }
        throw lastError ?: RuntimeException("下载词典失败")
    }

    private fun fetchTextWithRedirects(startUrl: String): String {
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
                return try {
                    conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                } finally {
                    conn.disconnect()
                }
            } else {
                conn.disconnect()
                throw RuntimeException("HTTP $code")
            }
        }
        throw RuntimeException("重定向次数过多")
    }

    private fun isNewerVersion(remote: String, local: String): Boolean {
        val r = remote.removePrefix("v").removePrefix("V").split(".").map { it.toIntOrNull() ?: 0 }
        val l = local.removePrefix("v").removePrefix("V").split(".").map { it.toIntOrNull() ?: 0 }
        val maxLen = maxOf(r.size, l.size)
        for (i in 0 until maxLen) {
            val rv = r.getOrElse(i) { 0 }
            val lv = l.getOrElse(i) { 0 }
            if (rv != lv) return rv > lv
        }
        return false
    }
}
