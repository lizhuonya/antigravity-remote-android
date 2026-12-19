package com.antigravity.remote

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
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
 * - 查询最新 Release 与 update_manifest.json
 * - 若命中本机已装 APK 的增量补丁（AGYDLT01），仅下载几 MB 补丁在本地极速合成新版 APK
 * - 任意环节校验/合成失败自动无缝回落为完整 APK 下载，绝不阻塞升级
 * - 通过 FileProvider 一键拉起系统安装器覆盖升级
 */
object AppUpdater {
    private const val REPO = "lizhuonya/antigravity-remote-android"
    private const val LATEST_API = "https://api.github.com/repos/$REPO/releases/latest"
    private val ioExecutor = Executors.newSingleThreadExecutor()

    data class DeltaPatchInfo(
        val fromVersion: String,
        val fromSha256: String,
        val patchName: String,
        val patchDownloadUrl: String,
        val patchSizeBytes: Long,
        val patchSha256: String,
        val targetApkSha256: String,
        val targetApkSizeBytes: Long
    )

    data class ReleaseInfo(
        val tagName: String,
        val versionName: String,
        val title: String,
        val notes: String,
        val apkName: String,
        val downloadUrl: String,
        val sizeBytes: Long,
        val apkSha256: String,
        val htmlUrl: String,
        val matchedPatch: DeltaPatchInfo? = null,
        val cachedApkFile: File? = null,
        val deltaFallbackHint: String = ""
    )

    /**
     * 启动时自动清理已安装完成或已过时的本地安装包缓存，避免长期占用手机存储。
     */
    fun cleanupObsoleteCache(activity: Activity) {
        ioExecutor.execute {
            try {
                val updateDir = File(activity.cacheDir, "updates")
                if (!updateDir.exists()) return@execute
                val currentVer = getCurrentVersionName(activity)
                val apkRegex = Regex("""AntigravityRemote-v([0-9.]+)\.apk""", RegexOption.IGNORE_CASE)
                updateDir.listFiles()?.forEach { file ->
                    if (!file.isFile) return@forEach
                    val m = apkRegex.matchEntire(file.name)
                    if (m == null) {
                        // 清理残留的 .agydelta 或临时文件
                        file.delete()
                    } else {
                        val fileVer = m.groupValues[1]
                        // 当前已装版本 >= 缓存包版本时，说明已安装成功，自动删除释放空间
                        if (!isNewerVersion(fileVer, currentVer)) {
                            file.delete()
                        }
                    }
                }
            } catch (_: Exception) {}
        }
    }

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
                val baseApk = File(activity.applicationInfo.sourceDir)
                val updateDir = File(activity.cacheDir, "updates")
                val release = fetchLatestRelease(baseApk, updateDir)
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

    private fun fetchLatestRelease(baseApk: File, updateDir: File): ReleaseInfo? {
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
            var manifestUrl = ""
            var manifestApiUrl = ""
            val assetUrlMap = mutableMapOf<String, String>()

            for (i in 0 until assets.length()) {
                val asset = assets.optJSONObject(i) ?: continue
                val name = asset.optString("name", "")
                val url = asset.optString("browser_download_url", "")
                if (name.isNotEmpty() && url.isNotEmpty()) {
                    assetUrlMap[name] = url
                }
                if (name.endsWith(".apk", ignoreCase = true) && downloadUrl.isEmpty()) {
                    apkName = name
                    downloadUrl = url
                    sizeBytes = asset.optLong("size", 0L)
                } else if (name.equals("update_manifest.json", ignoreCase = true)) {
                    manifestUrl = url
                    manifestApiUrl = asset.optString("url", "")
                }
            }
            if (downloadUrl.isEmpty()) return null

            val versionName = tag.removePrefix("v").removePrefix("V")
            var apkSha256 = ""
            var matchedPatch: DeltaPatchInfo? = null
            var deltaFallbackHint = ""

            // 解析 update_manifest.json：获取整包 SHA-256 并匹配本机增量补丁（含重试与 API 兜底）
            if (manifestUrl.isNotEmpty() || manifestApiUrl.isNotEmpty()) {
                val manifestResult = tryParseManifest(manifestUrl, manifestApiUrl, baseApk, assetUrlMap)
                apkSha256 = manifestResult.targetSha
                matchedPatch = manifestResult.patch
                deltaFallbackHint = manifestResult.fallbackHint
            }

            // 检查本地是否已有完整下载/合成好、且校验通过的最新版 APK（避免用户取消安装后重复下载）
            val cachedApk = findValidCachedApk(updateDir, versionName, sizeBytes, apkSha256)

            return ReleaseInfo(
                tagName = tag,
                versionName = versionName,
                title = json.optString("name", tag).ifBlank { tag },
                notes = json.optString("body", "").ifBlank { "包含体验优化与问题修复。" },
                apkName = apkName,
                downloadUrl = downloadUrl,
                sizeBytes = sizeBytes,
                apkSha256 = apkSha256,
                htmlUrl = json.optString("html_url", "https://github.com/$REPO/releases/latest"),
                matchedPatch = matchedPatch,
                cachedApkFile = cachedApk,
                deltaFallbackHint = deltaFallbackHint
            )
        } finally {
            conn.disconnect()
        }
    }

    private fun findValidCachedApk(
        updateDir: File,
        versionName: String,
        expectedSize: Long,
        expectedSha256: String
    ): File? {
        val candidate = File(updateDir, "AntigravityRemote-v$versionName.apk")
        if (!candidate.exists() || !candidate.isFile) return null
        if (expectedSize > 0L && candidate.length() != expectedSize) return null
        if (expectedSha256.isNotBlank()) {
            val actualSha = try {
                DeltaPatcher.sha256Hex(candidate)
            } catch (_: Exception) {
                return null
            }
            if (!actualSha.equals(expectedSha256, ignoreCase = true)) return null
        }
        return candidate
    }

    private data class ManifestParseResult(
        val targetSha: String,
        val patch: DeltaPatchInfo?,
        val fallbackHint: String = ""
    )

    private fun fetchManifestWithRetry(downloadUrl: String, apiUrl: String): String {
        var lastError: Exception? = null
        if (downloadUrl.isNotEmpty()) {
            repeat(2) { attempt ->
                try {
                    return fetchTextWithRedirects(downloadUrl)
                } catch (e: Exception) {
                    lastError = e
                    if (attempt == 0) {
                        try { Thread.sleep(600L) } catch (_: InterruptedException) {}
                    }
                }
            }
        }
        if (apiUrl.isNotEmpty()) {
            try {
                return fetchTextWithRedirects(apiUrl, accept = "application/octet-stream")
            } catch (e: Exception) {
                lastError = e
            }
        }
        throw lastError ?: RuntimeException("增量清单为空")
    }

    private fun tryParseManifest(
        manifestUrl: String,
        manifestApiUrl: String,
        baseApk: File,
        assetUrlMap: Map<String, String>
    ): ManifestParseResult {
        return try {
            val text = fetchManifestWithRetry(manifestUrl, manifestApiUrl)
            val manifest = JSONObject(text)
            val targetSha = manifest.optString("apkSha256", "")
            val targetSize = manifest.optLong("apkSize", 0L)
            val patches = manifest.optJSONArray("patches")
            if (targetSha.isBlank() || targetSize <= 0L || patches == null || patches.length() == 0) {
                return ManifestParseResult(targetSha, null, "（当前版本未提供增量补丁，将下载整包）")
            }
            if (!baseApk.exists() || !baseApk.canRead()) {
                return ManifestParseResult(targetSha, null, "（无法读取本机基准包，将下载整包）")
            }

            val localSha = DeltaPatcher.sha256Hex(baseApk)
            for (i in 0 until patches.length()) {
                val p = patches.optJSONObject(i) ?: continue
                val fromSha = p.optString("fromSha256", "")
                if (fromSha.equals(localSha, ignoreCase = true)) {
                    val patchName = p.optString("name", "")
                    val patchUrl = assetUrlMap[patchName] ?: continue
                    val patchSize = p.optLong("size", 0L)
                    val patchSha = p.optString("sha256", "")
                    if (patchSize <= 0L || patchSha.isBlank()) continue
                    return ManifestParseResult(
                        targetSha = targetSha,
                        patch = DeltaPatchInfo(
                            fromVersion = p.optString("fromVersion", ""),
                            fromSha256 = fromSha,
                            patchName = patchName,
                            patchDownloadUrl = patchUrl,
                            patchSizeBytes = patchSize,
                            patchSha256 = patchSha,
                            targetApkSha256 = targetSha,
                            targetApkSizeBytes = targetSize
                        )
                    )
                }
            }
            ManifestParseResult(targetSha, null, "（本机包校验与增量基线不一致，将下载整包）")
        } catch (_: Exception) {
            ManifestParseResult("", null, "（未命中增量补丁：清单拉取超时，已回退整包）")
        }
    }

    private fun dp(context: Context, value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics
        ).toInt()
    }

    private fun roundedDrawable(
        context: Context,
        fillColor: Int,
        strokeColor: Int = Color.TRANSPARENT,
        radiusDp: Float = 16f,
        strokeWidthDp: Float = 1f
    ): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                radiusDp,
                context.resources.displayMetrics
            )
            setColor(fillColor)
            if (strokeColor != Color.TRANSPARENT && strokeWidthDp > 0f) {
                val strokePx = TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_DIP,
                    strokeWidthDp,
                    context.resources.displayMetrics
                ).toInt().coerceAtLeast(1)
                setStroke(strokePx, strokeColor)
            }
        }
    }

    private fun rippleRoundedDrawable(
        context: Context,
        fillColor: Int,
        strokeColor: Int = Color.TRANSPARENT,
        radiusDp: Float = 22f,
        strokeWidthDp: Float = 1f,
        rippleColor: Int
    ): RippleDrawable {
        val content = roundedDrawable(context, fillColor, strokeColor, radiusDp, strokeWidthDp)
        val mask = roundedDrawable(context, Color.WHITE, Color.TRANSPARENT, radiusDp, 0f)
        return RippleDrawable(ColorStateList.valueOf(rippleColor), content, mask)
    }

    private class MaxHeightScrollView(
        context: Context,
        private val maxHeightPx: Int
    ) : ScrollView(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val clampedHeightSpec = View.MeasureSpec.makeMeasureSpec(maxHeightPx, View.MeasureSpec.AT_MOST)
            super.onMeasure(widthMeasureSpec, clampedHeightSpec)
        }
    }

    private fun appendInlineFormatted(
        sb: SpannableStringBuilder,
        text: String
    ) {
        val cleaned = text.replace("`", "")
        var idx = 0
        while (idx < cleaned.length) {
            val start = cleaned.indexOf("**", idx)
            if (start < 0) {
                sb.append(cleaned.substring(idx))
                break
            }
            val end = cleaned.indexOf("**", start + 2)
            if (end < 0) {
                sb.append(cleaned.substring(idx))
                break
            }
            sb.append(cleaned.substring(idx, start))
            val boldStart = sb.length
            sb.append(cleaned.substring(start + 2, end))
            if (sb.length > boldStart) {
                sb.setSpan(
                    StyleSpan(Typeface.BOLD),
                    boldStart,
                    sb.length,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
            }
            idx = end + 2
        }
    }

    private fun formatReleaseNotes(
        raw: String,
        palette: AppThemeManager.ThemePalette
    ): CharSequence {
        val sb = SpannableStringBuilder()
        val lines = raw.replace("\r\n", "\n").split('\n')
        var lastWasBlank = true
        for (rawLine in lines) {
            val trimmedEnd = rawLine.trimEnd()
            val trimmed = trimmedEnd.trim()
            if (trimmed.isEmpty()) {
                if (!lastWasBlank && sb.isNotEmpty()) {
                    sb.append('\n')
                    lastWasBlank = true
                }
                continue
            }
            if (sb.isNotEmpty() && !lastWasBlank) {
                sb.append('\n')
            }
            when {
                trimmed.startsWith("#") -> {
                    val headingText = trimmed.trimStart('#').trim()
                    if (headingText.isNotEmpty()) {
                        if (sb.isNotEmpty() && sb[sb.length - 1] != '\n') {
                            sb.append('\n')
                        } else if (sb.length >= 2 && sb[sb.length - 1] == '\n' && sb[sb.length - 2] != '\n') {
                            sb.append('\n')
                        }
                        val hStart = sb.length
                        appendInlineFormatted(sb, headingText)
                        if (sb.length > hStart) {
                            sb.setSpan(
                                StyleSpan(Typeface.BOLD),
                                hStart,
                                sb.length,
                                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                            )
                            sb.setSpan(
                                ForegroundColorSpan(palette.accent),
                                hStart,
                                sb.length,
                                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                            )
                        }
                        lastWasBlank = false
                    }
                }
                trimmedEnd.startsWith("  - ") || trimmedEnd.startsWith("  * ") || trimmedEnd.startsWith("\t- ") -> {
                    val itemText = trimmed.removePrefix("-").removePrefix("*").trim()
                    sb.append("  ◦ ")
                    appendInlineFormatted(sb, itemText)
                    lastWasBlank = false
                }
                trimmed.startsWith("- ") || trimmed.startsWith("* ") -> {
                    val itemText = trimmed.substring(2).trim()
                    sb.append("• ")
                    appendInlineFormatted(sb, itemText)
                    lastWasBlank = false
                }
                else -> {
                    appendInlineFormatted(sb, trimmed)
                    lastWasBlank = false
                }
            }
        }
        return if (sb.isEmpty()) "包含体验优化与问题修复。" else sb
    }

    private fun extractReleaseSubtitle(currentVer: String, release: ReleaseInfo): String {
        val base = "v$currentVer → v${release.versionName}"
        val cleanedTitle = release.title.trim()
            .removePrefix("v${release.versionName}")
            .removePrefix("V${release.versionName}")
            .removePrefix(release.tagName)
            .trim()
            .trimStart('-', '—', '·', ':', '：')
            .trim()
        return if (cleanedTitle.isNotEmpty() && !cleanedTitle.equals(release.versionName, ignoreCase = true)) {
            "$base · $cleanedTitle"
        } else {
            base
        }
    }

    private fun showUpdateDialog(activity: Activity, currentVer: String, release: ReleaseInfo) {
        val palette = AppThemeManager.resolve(activity, AppPrefs(activity).themeId)
        val fullMb = if (release.sizeBytes > 0) {
            String.format("%.1f MB", release.sizeBytes / (1024.0 * 1024.0))
        } else {
            "未知大小"
        }
        val cachedApk = release.cachedApkFile
        val patch = release.matchedPatch
        val isHighlighted = cachedApk != null || patch != null
        val badgeText = when {
            cachedApk != null -> "✅ 安装包已就绪（$fullMb），无需重复下载"
            patch != null -> {
                val patchMb = String.format("%.2f MB", patch.patchSizeBytes / (1024.0 * 1024.0))
                val savedPct = if (release.sizeBytes > 0) {
                    (100 - (patch.patchSizeBytes * 100 / release.sizeBytes)).coerceIn(1, 99)
                } else {
                    90
                }
                "⚡ 极速增量更新 · $patchMb（省流 $savedPct%）"
            }
            else -> "📦 完整安装包 · $fullMb"
        }

        val positiveLabel = when {
            cachedApk != null -> "直接安装"
            patch != null -> "极速增量升级"
            else -> "立即下载安装"
        }

        val rippleNeutral = if (palette.isLight) Color.argb(32, 0, 0, 0) else Color.argb(48, 255, 255, 255)
        val rippleAccent = if (palette.isLight) Color.argb(48, 255, 255, 255) else Color.argb(56, 0, 0, 0)

        val rootCard = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            val pad = dp(activity, 20)
            setPadding(pad, pad, pad, pad)
            background = roundedDrawable(activity, palette.sheetGlassBg, palette.sheetStroke, radiusDp = 24f, strokeWidthDp = 1f)
        }

        // 1. 顶部标题行
        val headerRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        val titleView = TextView(activity).apply {
            text = "发现新版本"
            setTextColor(palette.textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val browserLink = TextView(activity).apply {
            text = "浏览器查看 ↗"
            setTextColor(palette.accent)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(dp(activity, 8), dp(activity, 4), dp(activity, 4), dp(activity, 4))
            background = rippleRoundedDrawable(activity, Color.TRANSPARENT, radiusDp = 10f, rippleColor = rippleNeutral)
            isClickable = true
            isFocusable = true
            setOnClickListener {
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release.htmlUrl)))
                } catch (_: Exception) {}
            }
        }
        headerRow.addView(titleView)
        headerRow.addView(browserLink)
        rootCard.addView(headerRow)

        // 2. 版本副标题
        val subtitleView = TextView(activity).apply {
            text = extractReleaseSubtitle(currentVer, release)
            setTextColor(palette.textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 6)
            }
        }
        rootCard.addView(subtitleView)

        // 3. 升级方式信息胶囊
        val badgeView = TextView(activity).apply {
            text = badgeText
            setTextColor(if (isHighlighted) palette.accent else palette.textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            if (isHighlighted) typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(activity, 12), dp(activity, 9), dp(activity, 12), dp(activity, 9))
            background = roundedDrawable(
                activity,
                if (isHighlighted) palette.pillSelectedBg else palette.pillBg,
                palette.cardStroke,
                radiusDp = 12f,
                strokeWidthDp = 1f
            )
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 12)
            }
        }
        rootCard.addView(badgeView)

        if (cachedApk == null && patch == null && release.deltaFallbackHint.isNotBlank()) {
            val hintView = TextView(activity).apply {
                text = release.deltaFallbackHint
                setTextColor(palette.textSecondary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(activity, 2), 0, dp(activity, 2), 0)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply {
                    topMargin = dp(activity, 6)
                }
            }
            rootCard.addView(hintView)
        }

        // 4. 中间限高可滚动更新日志区
        val notesCard = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedDrawable(activity, palette.cardBg, palette.cardStroke, radiusDp = 14f, strokeWidthDp = 1f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 12)
            }
        }
        val maxNotesHeight = (activity.resources.displayMetrics.heightPixels * 0.42f).toInt()
        val scrollView = MaxHeightScrollView(activity, maxNotesHeight).apply {
            isVerticalScrollBarEnabled = true
            isScrollbarFadingEnabled = false
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        val notesView = TextView(activity).apply {
            text = formatReleaseNotes(release.notes.trim(), palette)
            setTextColor(palette.textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setLineSpacing(0f, 1.35f)
            setPadding(dp(activity, 14), dp(activity, 12), dp(activity, 14), dp(activity, 12))
        }
        scrollView.addView(notesView)
        notesCard.addView(scrollView)
        rootCard.addView(notesCard)

        // 5. 底部固定操作栏
        val buttonRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 16)
            }
        }

        val dialog = MaterialAlertDialogBuilder(activity)
            .setView(rootCard)
            .create()

        val btnLater = TextView(activity).apply {
            text = "稍后再说"
            setTextColor(palette.textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            background = rippleRoundedDrawable(
                activity,
                palette.pillBg,
                palette.cardStroke,
                radiusDp = 22f,
                strokeWidthDp = 1f,
                rippleColor = rippleNeutral
            )
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(0, dp(activity, 44), 1f)
            setOnClickListener {
                dialog.dismiss()
            }
        }

        val spacer = View(activity).apply {
            layoutParams = LinearLayout.LayoutParams(dp(activity, 10), 1)
        }

        val btnAction = TextView(activity).apply {
            text = positiveLabel
            setTextColor(palette.onAccent)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            background = rippleRoundedDrawable(
                activity,
                palette.accent,
                radiusDp = 22f,
                strokeWidthDp = 0f,
                rippleColor = rippleAccent
            )
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(0, dp(activity, 44), 1.35f)
            setOnClickListener {
                dialog.dismiss()
                if (cachedApk != null && cachedApk.exists()) {
                    installApk(activity, cachedApk)
                } else {
                    startDownloadAndInstall(activity, release)
                }
            }
        }

        buttonRow.addView(btnLater)
        buttonRow.addView(spacer)
        buttonRow.addView(btnAction)
        rootCard.addView(buttonRow)

        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            val targetWidth = (activity.resources.displayMetrics.widthPixels * 0.90f)
                .toInt()
                .coerceAtMost(dp(activity, 420))
            setLayout(targetWidth, WindowManager.LayoutParams.WRAP_CONTENT)
        }
    }

    private fun startDownloadAndInstall(activity: Activity, release: ReleaseInfo) {
        val cancelled = AtomicBoolean(false)
        val palette = AppThemeManager.resolve(activity, AppPrefs(activity).themeId)
        val rippleNeutral = if (palette.isLight) Color.argb(32, 0, 0, 0) else Color.argb(48, 255, 255, 255)

        val rootCard = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            val pad = dp(activity, 20)
            setPadding(pad, pad, pad, pad)
            background = roundedDrawable(activity, palette.sheetGlassBg, palette.sheetStroke, radiusDp = 24f, strokeWidthDp = 1f)
        }
        val titleView = TextView(activity).apply {
            text = "正在更新至 v${release.versionName}"
            setTextColor(palette.textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            typeface = Typeface.DEFAULT_BOLD
        }
        val progressBar = ProgressBar(
            activity,
            null,
            android.R.attr.progressBarStyleHorizontal
        ).apply {
            max = 100
            progress = 0
            isIndeterminate = false
            progressTintList = ColorStateList.valueOf(palette.accent)
            indeterminateTintList = ColorStateList.valueOf(palette.accent)
            progressBackgroundTintList = ColorStateList.valueOf(palette.pillBg)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 18)
            }
        }
        val statusText = TextView(activity).apply {
            text = "正在连接 GitHub..."
            setTextColor(palette.textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            gravity = Gravity.CENTER_HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 10)
            }
        }

        val progressDialog = MaterialAlertDialogBuilder(activity)
            .setView(rootCard)
            .setCancelable(false)
            .create()

        val btnRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 18)
            }
        }
        val btnCancel = TextView(activity).apply {
            text = "取消"
            setTextColor(palette.textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(activity, 24), 0, dp(activity, 24), 0)
            background = rippleRoundedDrawable(
                activity,
                palette.pillBg,
                palette.cardStroke,
                radiusDp = 20f,
                strokeWidthDp = 1f,
                rippleColor = rippleNeutral
            )
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 40))
            setOnClickListener {
                cancelled.set(true)
                progressDialog.dismiss()
            }
        }
        btnRow.addView(btnCancel)

        rootCard.addView(titleView)
        rootCard.addView(progressBar)
        rootCard.addView(statusText)
        rootCard.addView(btnRow)

        progressDialog.show()
        progressDialog.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            val targetWidth = (activity.resources.displayMetrics.widthPixels * 0.90f)
                .toInt()
                .coerceAtMost(dp(activity, 420))
            setLayout(targetWidth, WindowManager.LayoutParams.WRAP_CONTENT)
        }

        ioExecutor.execute {
            val updateDir = File(activity.cacheDir, "updates").apply { mkdirs() }
            updateDir.listFiles()?.forEach { it.delete() }
            val targetApk = File(updateDir, "AntigravityRemote-v${release.versionName}.apk")

            try {
                val patch = release.matchedPatch
                var deltaSucceeded = false

                // 优先走极速增量补丁路径，确保磁盘空间足够（补丁 + 目标整包 + 20MB 余量）
                if (patch != null && updateDir.usableSpace > patch.patchSizeBytes + patch.targetApkSizeBytes + 20L * 1024 * 1024) {
                    val patchFile = File(updateDir, patch.patchName)
                    try {
                        downloadFile(
                            activity = activity,
                            url = patch.patchDownloadUrl,
                            dest = patchFile,
                            expectedSize = patch.patchSizeBytes,
                            labelPrefix = "增量补丁下载中",
                            progressBar = progressBar,
                            statusText = statusText,
                            cancelled = cancelled
                        )
                        if (cancelled.get()) {
                            patchFile.delete()
                            return@execute
                        }

                        activity.runOnUiThread {
                            progressBar.isIndeterminate = true
                            statusText.text = "正在校验补丁完整性..."
                        }
                        val actualPatchSha = DeltaPatcher.sha256Hex(patchFile)
                        if (!actualPatchSha.equals(patch.patchSha256, ignoreCase = true)) {
                            throw IllegalStateException("补丁 SHA-256 校验未通过")
                        }

                        activity.runOnUiThread {
                            progressBar.isIndeterminate = false
                            progressBar.progress = 0
                            statusText.text = "正在本地极速合成新版 APK..."
                        }
                        val baseApk = File(activity.applicationInfo.sourceDir)
                        DeltaPatcher.applyPatch(
                            baseApk = baseApk,
                            patchFile = patchFile,
                            outApk = targetApk,
                            expectedTargetSha256 = patch.targetApkSha256,
                            expectedTargetSize = patch.targetApkSizeBytes
                        ) { written, total ->
                            val pct = if (total > 0) ((written * 100) / total).toInt().coerceIn(0, 100) else 0
                            activity.runOnUiThread {
                                progressBar.progress = pct
                                statusText.text = "正在本地合成新版 APK（$pct%）..."
                            }
                        }
                        patchFile.delete()
                        deltaSucceeded = true
                    } catch (_: Exception) {
                        // 任何补丁异常立即清理并无缝回落到完整 APK 下载
                        patchFile.delete()
                        targetApk.delete()
                        if (cancelled.get()) return@execute
                        activity.runOnUiThread {
                            progressBar.isIndeterminate = false
                            progressBar.progress = 0
                            statusText.text = "增量补丁未通过校验，自动切换整包下载..."
                        }
                    }
                }

                if (!deltaSucceeded) {
                    downloadFile(
                        activity = activity,
                        url = release.downloadUrl,
                        dest = targetApk,
                        expectedSize = release.sizeBytes,
                        labelPrefix = "整包下载中",
                        progressBar = progressBar,
                        statusText = statusText,
                        cancelled = cancelled
                    )
                    if (cancelled.get()) {
                        targetApk.delete()
                        return@execute
                    }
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
                            "更新失败：${e.message ?: "请检查网络/代理"}",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
        }
    }

    private fun downloadFile(
        activity: Activity,
        url: String,
        dest: File,
        expectedSize: Long,
        labelPrefix: String,
        progressBar: ProgressBar,
        statusText: TextView,
        cancelled: AtomicBoolean
    ) {
        val conn = openWithRedirects(url)
        try {
            val total = if (conn.contentLengthLong > 0L) conn.contentLengthLong else expectedSize
            var downloaded = 0L
            var lastUiUpdate = 0L

            conn.inputStream.use { input ->
                FileOutputStream(dest).use { output ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        if (cancelled.get()) return
                        val read = input.read(buf)
                        if (read == -1) break
                        output.write(buf, 0, read)
                        downloaded += read

                        val now = System.currentTimeMillis()
                        if (now - lastUiUpdate >= 160) {
                            lastUiUpdate = now
                            val pct = if (total > 0) ((downloaded * 100) / total).toInt().coerceIn(0, 100) else 0
                            val dlMb = downloaded / (1024.0 * 1024.0)
                            val totalMb = total / (1024.0 * 1024.0)
                            activity.runOnUiThread {
                                if (total > 0) {
                                    progressBar.isIndeterminate = false
                                    progressBar.progress = pct
                                    statusText.text = String.format("%s：%.2f / %.2f MB（%d%%）", labelPrefix, dlMb, totalMb, pct)
                                } else {
                                    progressBar.isIndeterminate = true
                                    statusText.text = String.format("%s：%.2f MB...", labelPrefix, dlMb)
                                }
                            }
                        }
                    }
                }
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun fetchTextWithRedirects(startUrl: String, accept: String? = null): String {
        val conn = openWithRedirects(startUrl, accept)
        return try {
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun openWithRedirects(startUrl: String, accept: String? = null): HttpURLConnection {
        var url = startUrl
        repeat(6) {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "AntigravityRemote-Android")
                if (!accept.isNullOrBlank()) {
                    setRequestProperty("Accept", accept)
                }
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            MaterialAlertDialogBuilder(activity)
                .setTitle("需要允许安装更新")
                .setMessage("新版本已就绪，请先开启「允许安装未知应用」权限，开启后再次点击「检查更新」即可安装。")
                .setNegativeButton("取消", null)
                .setPositiveButton("去开启") { _, _ ->
                    val intent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}")
                    )
                    activity.startActivity(intent)
                }
                .show()
            return
        }

        try {
            val apkUri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(intent)
        } catch (e: Exception) {
            Toast.makeText(activity, "拉起系统安装器失败：${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    private fun isNewerVersion(remote: String, local: String): Boolean {
        val r = remote.split(".").map { it.toIntOrNull() ?: 0 }
        val l = local.split(".").map { it.toIntOrNull() ?: 0 }
        val maxLen = maxOf(r.size, l.size)
        for (i in 0 until maxLen) {
            val rv = r.getOrElse(i) { 0 }
            val lv = l.getOrElse(i) { 0 }
            if (rv != lv) return rv > lv
        }
        return false
    }
}
