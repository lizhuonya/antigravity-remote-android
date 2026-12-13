package com.antigravity.remote

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.OpenableColumns
import android.provider.Settings
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.MimeTypeMap
import android.widget.EditText
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.antigravity.remote.databinding.ActivityMainBinding
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.PromptDelegate
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.StorageController
import org.mozilla.geckoview.WebNotification
import org.mozilla.geckoview.WebNotificationDelegate
import kotlin.math.abs

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var prefs: AppPrefs
    private lateinit var geckoSession: GeckoSession
    private lateinit var translatorBridge: TranslatorBridge

    private var currentUrl: String = AppPrefs.DEFAULT_URL
    private var canGoBack: Boolean = false
    private var lastBackPressTime: Long = 0L
    @Volatile
    private var sessionNeedsRecovery: Boolean = false

    // 待回调的网页文件上传请求
    private var pendingFilePrompt: PromptDelegate.FilePrompt? = null
    private var pendingFileResult: GeckoResult<PromptDelegate.PromptResponse>? = null
    private val fileIoExecutor = Executors.newSingleThreadExecutor()

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val prompt = pendingFilePrompt
            val geckoResult = pendingFileResult
            pendingFilePrompt = null
            pendingFileResult = null

            if (prompt == null || geckoResult == null) return@registerForActivityResult

            if (result.resultCode == Activity.RESULT_OK && result.data != null) {
                val data = result.data!!
                val sourceUris = mutableListOf<Uri>()
                val clipData = data.clipData
                if (clipData != null && clipData.itemCount > 0) {
                    for (i in 0 until clipData.itemCount) {
                        clipData.getItemAt(i)?.uri?.let { sourceUris.add(it) }
                    }
                } else {
                    data.data?.let { sourceUris.add(it) }
                }

                if (sourceUris.isEmpty()) {
                    geckoResult.complete(prompt.dismiss())
                    return@registerForActivityResult
                }

                // 将 SAF content:// URI 拷贝为本地私有缓存 file:// URI，彻底解决 GeckoView 子进程无法读取 content:// 的问题
                fileIoExecutor.execute {
                    val localFileUris = copyUrisToUploadCache(sourceUris)
                    runOnUiThread {
                        if (localFileUris.isEmpty()) {
                            Toast.makeText(this, "读取所选文件失败，请重试", Toast.LENGTH_SHORT).show()
                            geckoResult.complete(prompt.dismiss())
                        } else if (localFileUris.size == 1) {
                            geckoResult.complete(prompt.confirm(this, localFileUris[0]))
                        } else {
                            geckoResult.complete(prompt.confirm(this, localFileUris.toTypedArray()))
                        }
                    }
                }
            } else {
                geckoResult.complete(prompt.dismiss())
            }
        }

    private fun copyUrisToUploadCache(sourceUris: List<Uri>): List<Uri> {
        val uploadDir = File(cacheDir, "gecko_uploads").apply { mkdirs() }
        // 清理 24 小时前的历史上传缓存
        val expireBefore = System.currentTimeMillis() - 24L * 60 * 60 * 1000
        uploadDir.listFiles()?.forEach { old ->
            if (old.lastModified() < expireBefore) {
                old.delete()
            }
        }

        val resultUris = mutableListOf<Uri>()
        for ((idx, uri) in sourceUris.withIndex()) {
            try {
                val displayName = resolveDisplayName(uri, idx)
                val safeName = displayName.replace(Regex("[\\\\/:*?\"<>|]"), "_")
                val targetFile = File(uploadDir, "${System.currentTimeMillis()}_${idx}_$safeName")
                contentResolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(targetFile).use { output ->
                        input.copyTo(output, bufferSize = 32 * 1024)
                    }
                } ?: continue

                if (targetFile.exists() && targetFile.length() > 0L) {
                    resultUris.add(Uri.fromFile(targetFile))
                }
            } catch (_: Exception) {
                // 单个文件异常时继续尝试其余文件
            }
        }
        return resultUris
    }

    private fun resolveDisplayName(uri: Uri, index: Int): String {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val colIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (colIdx >= 0) {
                    val name = cursor.getString(colIdx)
                    if (!name.isNullOrBlank()) return name
                }
            }
        }
        val mime = contentResolver.getType(uri)
        val ext = if (!mime.isNullOrBlank()) {
            MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
        } else {
            null
        }
        return if (!ext.isNullOrBlank()) "upload_$index.$ext" else "upload_$index.bin"
    }

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted && prefs.keepAliveEnabled) {
                RemoteKeepAliveService.start(this)
            } else if (!granted) {
                Toast.makeText(
                    this,
                    "未授予通知权限，状态栏常驻通知将暂不显示",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        prefs = AppPrefs(this)
        setupEdgeToEdge()
        applyActiveTheme(pushToWeb = false)
        applyScreenOnFlag(prefs.keepScreenOn)
        setupFloatingButton()
        setupBackNavigation()

        val runtime = getOrCreateRuntime()
        applyActiveTheme(pushToWeb = false)
        TaskAlertNotifier.ensureChannel(this)
        runtime.webNotificationDelegate = object : WebNotificationDelegate {
            override fun onShowNotification(notification: WebNotification) {
                val title = notification.title?.takeIf { it.isNotBlank() } ?: "反重力远程控制"
                val body = notification.text?.takeIf { it.isNotBlank() } ?: "代理任务状态已更新，点击查看"
                TaskAlertNotifier.notifyTaskEvent(
                    context = applicationContext,
                    title = title,
                    body = body,
                    dedupKey = "web_notif"
                )
            }
        }

        translatorBridge = TranslatorBridge(applicationContext, prefs, prefs.zhCnEnabled) { event, pageTitle, body ->
            val cleanTitle = when (event) {
                "APPROVAL" -> "反重力 · 需要你的审批确认"
                else -> "反重力 · 会话任务已完成"
            }
            val cleanBody = if (pageTitle.isNotBlank() && !pageTitle.equals("Antigravity", true)) {
                "[$pageTitle] $body"
            } else {
                body
            }
            TaskAlertNotifier.notifyTaskEvent(
                context = applicationContext,
                title = cleanTitle,
                body = cleanBody,
                dedupKey = "state_$event"
            )
        }
        setupGeckoSession(runtime)

        val initialUrl = extractTargetUrl(intent) ?: prefs.lastUrl.ifBlank { AppPrefs.DEFAULT_URL }
        currentUrl = initialUrl

        // 先确保内置汉化扩展注册完成，再加载网页，保证首屏 100% 注入生效
        translatorBridge.install(runtime) {
            runOnUiThread {
                geckoSession.loadUri(initialUrl)
            }
        }

        if (prefs.keepAliveEnabled || prefs.taskAlertEnabled) {
            ensureNotificationPermissionAndService()
        }

        // 启动时自动清理已安装完成或过期的本地安装包缓存，释放存储空间
        AppUpdater.cleanupObsoleteCache(this)

        // 启动后延迟 4 秒静默检查一次 GitHub 新版本与新版汉化词典（无更新不打扰）
        binding.rootContainer.postDelayed({
            if (!isFinishing && !isDestroyed) {
                AppUpdater.checkForUpdate(this, silent = true)
                if (prefs.zhCnEnabled) {
                    ZhDictUpdater.checkAndUpdate(this, prefs, translatorBridge, silent = true)
                }
            }
        }, 4000L)
    }

    override fun onResume() {
        super.onResume()
        isAppInForeground = true
        TaskAlertNotifier.clearAll(this)
        applyActiveTheme(pushToWeb = ::translatorBridge.isInitialized)
        if (::geckoSession.isInitialized) {
            if (!geckoSession.isOpen || sessionNeedsRecovery) {
                recoverGeckoSession(showToast = false)
            } else {
                geckoSession.setPriorityHint(GeckoSession.PRIORITY_HIGH)
                geckoSession.setActive(true)
                binding.geckoView.requestLayout()
            }
        }
    }

    override fun onPause() {
        super.onPause()
        isAppInForeground = false
        // 保持后台渲染与长连接活跃，确保切到别的软件或锁屏时能持续监测任务完成并弹出声音通知
        if (::geckoSession.isInitialized && (prefs.keepAliveEnabled || prefs.taskAlertEnabled)) {
            geckoSession.setPriorityHint(GeckoSession.PRIORITY_HIGH)
            geckoSession.setActive(true)
        }
    }

    override fun onStop() {
        super.onStop()
        isAppInForeground = false
        if (::geckoSession.isInitialized && (prefs.keepAliveEnabled || prefs.taskAlertEnabled)) {
            geckoSession.setPriorityHint(GeckoSession.PRIORITY_HIGH)
            geckoSession.setActive(true)
        }
    }

    private fun recoverGeckoSession(showToast: Boolean) {
        sessionNeedsRecovery = false
        val runtime = getOrCreateRuntime()
        val targetUrl = currentUrl.ifBlank { prefs.lastUrl.ifBlank { AppPrefs.DEFAULT_URL } }
        try {
            if (!geckoSession.isOpen) {
                geckoSession.open(runtime)
            }
            geckoSession.setPriorityHint(GeckoSession.PRIORITY_HIGH)
            geckoSession.setActive(true)
            runtime.webExtensionController.setTabActive(geckoSession, true)
            binding.geckoView.releaseSession()
            binding.geckoView.setSession(geckoSession)
            geckoSession.loadUri(targetUrl)
            if (showToast && isAppInForeground) {
                Toast.makeText(this, "后台连接已被系统回收，已自动恢复页面", Toast.LENGTH_SHORT).show()
            }
        } catch (_: Exception) {
            // 极端情况下重建全新 Session
            setupGeckoSession(runtime)
            geckoSession.loadUri(targetUrl)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        when (intent.action) {
            ACTION_REFRESH_FROM_NOTIFICATION -> {
                geckoSession.reload()
                Toast.makeText(this, "正在刷新远程连接...", Toast.LENGTH_SHORT).show()
            }
            ACTION_OPEN_FROM_NOTIFICATION -> {
                if (prefs.fabHidden) {
                    openControlSheet()
                }
            }
            else -> {
                val deepUrl = extractTargetUrl(intent)
                if (!deepUrl.isNullOrBlank()) {
                    currentUrl = deepUrl
                    geckoSession.loadUri(deepUrl)
                }
            }
        }
    }

    private fun extractTargetUrl(intent: Intent?): String? {
        if (intent?.action == Intent.ACTION_VIEW) {
            val data = intent.dataString
            if (!data.isNullOrBlank() && (data.startsWith("https://") || data.startsWith("http://"))) {
                return data
            }
        }
        return null
    }

    private fun setupEdgeToEdge() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false

        ViewCompat.setOnApplyWindowInsetsListener(binding.rootContainer) { view, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomInset = maxOf(sysBars.bottom, ime.bottom)
            view.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomInset)
            insets
        }
    }

    private fun getOrCreateRuntime(): GeckoRuntime {
        sharedRuntime?.let { return it }
        val settings = GeckoRuntimeSettings.Builder()
            .preferredColorScheme(GeckoRuntimeSettings.COLOR_SCHEME_DARK)
            .locales(arrayOf("zh-CN", "zh", "en-US"))
            .javaScriptEnabled(true)
            .automaticFontSizeAdjustment(true)
            .consoleOutput(false)
            .build()
        return GeckoRuntime.create(applicationContext, settings).also {
            sharedRuntime = it
        }
    }

    private fun setupGeckoSession(runtime: GeckoRuntime) {
        val sessionSettings = GeckoSessionSettings.Builder()
            .usePrivateMode(false)
            .userAgentMode(
                if (prefs.desktopMode) {
                    GeckoSessionSettings.USER_AGENT_MODE_DESKTOP
                } else {
                    GeckoSessionSettings.USER_AGENT_MODE_MOBILE
                }
            )
            .viewportMode(
                if (prefs.desktopMode) {
                    GeckoSessionSettings.VIEWPORT_MODE_DESKTOP
                } else {
                    GeckoSessionSettings.VIEWPORT_MODE_MOBILE
                }
            )
            .build()

        geckoSession = GeckoSession(sessionSettings)

        geckoSession.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onLocationChange(
                session: GeckoSession,
                url: String?,
                perms: MutableList<GeckoSession.PermissionDelegate.ContentPermission>,
                hasUserGesture: Boolean
            ) {
                if (!url.isNullOrBlank() && url.startsWith("http")) {
                    currentUrl = url
                    if (url.contains("antigravity.google")) {
                        prefs.lastUrl = url
                    }
                }
            }

            override fun onCanGoBack(session: GeckoSession, canGoBack: Boolean) {
                this@MainActivity.canGoBack = canGoBack
            }

            override fun onLoadRequest(
                session: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest
            ): GeckoResult<AllowOrDeny> {
                return GeckoResult.fromValue(AllowOrDeny.ALLOW)
            }

            override fun onNewSession(
                session: GeckoSession,
                uri: String
            ): GeckoResult<GeckoSession> {
                if (uri.isNotBlank()) {
                    session.loadUri(uri)
                }
                return GeckoResult.fromValue(null)
            }
        }

        geckoSession.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onProgressChange(session: GeckoSession, progress: Int) {
                runOnUiThread {
                    if (progress in 1..99) {
                        binding.progressBar.visibility = View.VISIBLE
                        binding.progressBar.progress = progress
                    } else {
                        binding.progressBar.visibility = View.GONE
                    }
                }
            }

            override fun onPageStop(session: GeckoSession, success: Boolean) {
                runOnUiThread {
                    binding.progressBar.visibility = View.GONE
                }
            }
        }

        geckoSession.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onTitleChange(session: GeckoSession, title: String?) {
                val cleanTitle = title?.trim()
                if (!cleanTitle.isNullOrEmpty()) {
                    RemoteKeepAliveService.updateStatus(
                        this@MainActivity,
                        "当前页面：$cleanTitle"
                    )
                }
            }

            override fun onKill(session: GeckoSession) {
                // Android 回收了 GeckoView 渲染子进程：自动标记并立即恢复，防止切回后永久黑屏
                sessionNeedsRecovery = true
                runOnUiThread {
                    recoverGeckoSession(showToast = true)
                }
            }

            override fun onCrash(session: GeckoSession) {
                sessionNeedsRecovery = true
                runOnUiThread {
                    recoverGeckoSession(showToast = true)
                }
            }
        }

        geckoSession.permissionDelegate = object : GeckoSession.PermissionDelegate {
            override fun onContentPermissionRequest(
                session: GeckoSession,
                perm: GeckoSession.PermissionDelegate.ContentPermission
            ): GeckoResult<Int> {
                return GeckoResult.fromValue(
                    GeckoSession.PermissionDelegate.ContentPermission.VALUE_ALLOW
                )
            }
        }

        // 完整实现 PromptDelegate：支持手机文件/图片上传 + 原生提示/确认/输入/下拉选择弹窗
        geckoSession.promptDelegate = object : PromptDelegate {
            override fun onFilePrompt(
                session: GeckoSession,
                prompt: PromptDelegate.FilePrompt
            ): GeckoResult<PromptDelegate.PromptResponse> {
                // 若存在未完成的前置请求先安全取消
                pendingFilePrompt?.let { oldPrompt ->
                    pendingFileResult?.complete(oldPrompt.dismiss())
                }

                val result = GeckoResult<PromptDelegate.PromptResponse>()
                pendingFilePrompt = prompt
                pendingFileResult = result

                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    if (prompt.type == PromptDelegate.FilePrompt.Type.MULTIPLE) {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }

                    val mimes = prompt.mimeTypes
                        ?.map { it.trim() }
                        ?.filter { it.isNotEmpty() && it.contains("/") }
                        ?.distinct()
                        ?: emptyList()

                    when {
                        mimes.isEmpty() || mimes.contains("*/*") -> {
                            type = "*/*"
                        }
                        mimes.size == 1 -> {
                            type = mimes[0]
                        }
                        else -> {
                            type = "*/*"
                            putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
                        }
                    }
                }

                try {
                    fileChooserLauncher.launch(Intent.createChooser(intent, "选择要上传的文件或图片"))
                } catch (e: Exception) {
                    pendingFilePrompt = null
                    pendingFileResult = null
                    Toast.makeText(this@MainActivity, "无法打开系统文件选择器", Toast.LENGTH_SHORT).show()
                    result.complete(prompt.dismiss())
                }
                return result
            }

            override fun onAlertPrompt(
                session: GeckoSession,
                prompt: PromptDelegate.AlertPrompt
            ): GeckoResult<PromptDelegate.PromptResponse> {
                val result = GeckoResult<PromptDelegate.PromptResponse>()
                runOnUiThread {
                    MaterialAlertDialogBuilder(this@MainActivity)
                        .setTitle(prompt.title ?: "提示")
                        .setMessage(prompt.message ?: "")
                        .setPositiveButton("确定") { _, _ -> result.complete(prompt.dismiss()) }
                        .setOnCancelListener { result.complete(prompt.dismiss()) }
                        .show()
                }
                return result
            }

            override fun onButtonPrompt(
                session: GeckoSession,
                prompt: PromptDelegate.ButtonPrompt
            ): GeckoResult<PromptDelegate.PromptResponse> {
                val result = GeckoResult<PromptDelegate.PromptResponse>()
                runOnUiThread {
                    MaterialAlertDialogBuilder(this@MainActivity)
                        .setTitle(prompt.title ?: "确认操作")
                        .setMessage(prompt.message ?: "")
                        .setPositiveButton("确定") { _, _ ->
                            result.complete(prompt.confirm(PromptDelegate.ButtonPrompt.Type.POSITIVE))
                        }
                        .setNegativeButton("取消") { _, _ ->
                            result.complete(prompt.confirm(PromptDelegate.ButtonPrompt.Type.NEGATIVE))
                        }
                        .setOnCancelListener { result.complete(prompt.dismiss()) }
                        .show()
                }
                return result
            }

            override fun onTextPrompt(
                session: GeckoSession,
                prompt: PromptDelegate.TextPrompt
            ): GeckoResult<PromptDelegate.PromptResponse> {
                val result = GeckoResult<PromptDelegate.PromptResponse>()
                runOnUiThread {
                    val input = EditText(this@MainActivity).apply {
                        setText(prompt.defaultValue ?: "")
                        setSelection(text.length)
                        setPadding(48, 32, 48, 24)
                    }
                    MaterialAlertDialogBuilder(this@MainActivity)
                        .setTitle(prompt.title ?: "请输入")
                        .setMessage(prompt.message ?: "")
                        .setView(input)
                        .setPositiveButton("确定") { _, _ ->
                            result.complete(prompt.confirm(input.text.toString()))
                        }
                        .setNegativeButton("取消") { _, _ ->
                            result.complete(prompt.dismiss())
                        }
                        .setOnCancelListener { result.complete(prompt.dismiss()) }
                        .show()
                }
                return result
            }

            override fun onChoicePrompt(
                session: GeckoSession,
                prompt: PromptDelegate.ChoicePrompt
            ): GeckoResult<PromptDelegate.PromptResponse> {
                val result = GeckoResult<PromptDelegate.PromptResponse>()
                val choices = prompt.choices
                val labels = choices.map { it.label }.toTypedArray()
                runOnUiThread {
                    MaterialAlertDialogBuilder(this@MainActivity)
                        .setTitle(prompt.title ?: "请选择")
                        .setItems(labels) { _, which ->
                            result.complete(prompt.confirm(choices[which]))
                        }
                        .setNegativeButton("取消") { _, _ -> result.complete(prompt.dismiss()) }
                        .setOnCancelListener { result.complete(prompt.dismiss()) }
                        .show()
                }
                return result
            }
        }

        geckoSession.open(runtime)
        geckoSession.setPriorityHint(GeckoSession.PRIORITY_HIGH)
        geckoSession.setActive(true)
        runtime.webExtensionController.setTabActive(geckoSession, true)
        binding.geckoView.setSession(geckoSession)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupFloatingButton() {
        val fab = binding.fabMenu
        fab.visibility = if (prefs.fabHidden) View.GONE else View.VISIBLE

        var downRawX = 0f
        var downRawY = 0f
        var dX = 0f
        var dY = 0f
        var isDragging = false

        fab.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    dX = v.x - event.rawX
                    dY = v.y - event.rawY
                    isDragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val movedX = abs(event.rawX - downRawX)
                    val movedY = abs(event.rawY - downRawY)
                    if (movedX > 12f || movedY > 12f) {
                        isDragging = true
                        val parent = binding.rootContainer
                        val newX = (event.rawX + dX).coerceIn(
                            0f,
                            (parent.width - v.width).toFloat().coerceAtLeast(0f)
                        )
                        val newY = (event.rawY + dY).coerceIn(
                            0f,
                            (parent.height - v.height).toFloat().coerceAtLeast(0f)
                        )
                        v.x = newX
                        v.y = newY
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!isDragging) {
                        openControlSheet()
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (canGoBack) {
                    geckoSession.goBack()
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressTime < 2000L) {
                    finish()
                } else {
                    lastBackPressTime = now
                    Toast.makeText(
                        this@MainActivity,
                        getString(R.string.exit_confirm_toast),
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        })
    }

    private fun openControlSheet() {
        ControlSheetDialog(
            context = this,
            currentUrl = currentUrl,
            statusBadgeText = translatorBridge.statusSummary,
            prefs = prefs,
            callbacks = object : ControlSheetDialog.Callbacks {
                override fun onBack() {
                    if (canGoBack) {
                        geckoSession.goBack()
                    } else {
                        Toast.makeText(this@MainActivity, "已在第一页", Toast.LENGTH_SHORT).show()
                    }
                }

                override fun onRefresh() {
                    geckoSession.reload()
                }

                override fun onGoHome() {
                    currentUrl = AppPrefs.DEFAULT_URL
                    prefs.lastUrl = AppPrefs.DEFAULT_URL
                    geckoSession.loadUri(AppPrefs.DEFAULT_URL)
                }

                override fun onLoadCustomUrl(url: String) {
                    currentUrl = url
                    geckoSession.loadUri(url)
                }

                override fun onThemeChanged(themeId: String) {
                    applyActiveTheme(pushToWeb = true)
                }

                override fun onFontScaleChanged(fontScaleMode: String) {
                    applyFontScale(fontScaleMode)
                    if (::translatorBridge.isInitialized) {
                        translatorBridge.pushCurrentTheme()
                    }
                }

                override fun onZhCnToggled(enabled: Boolean) {
                    translatorBridge.setEnabled(enabled)
                    Toast.makeText(
                        this@MainActivity,
                        if (enabled) "已开启网页实时汉化" else "已切换回英文原版界面",
                        Toast.LENGTH_SHORT
                    ).show()
                }

                override fun onKeepAliveToggled(enabled: Boolean) {
                    if (enabled) {
                        ensureNotificationPermissionAndService()
                    } else {
                        RemoteKeepAliveService.stop(this@MainActivity)
                        Toast.makeText(this@MainActivity, "已关闭状态栏常驻通知", Toast.LENGTH_SHORT).show()
                    }
                }

                override fun onTaskAlertToggled(enabled: Boolean) {
                    if (enabled) {
                        ensureNotificationPermissionAndService()
                        Toast.makeText(
                            this@MainActivity,
                            "已开启后台完成/审批声音提醒",
                            Toast.LENGTH_SHORT
                        ).show()
                    } else {
                        Toast.makeText(this@MainActivity, "已关闭会话完成声音提醒", Toast.LENGTH_SHORT).show()
                    }
                }

                override fun onTestTaskAlert() {
                    ensureNotificationPermissionAndService()
                    TaskAlertNotifier.notifyTaskEvent(
                        context = this@MainActivity,
                        title = "反重力 · 会话任务已完成（测试）",
                        body = "当你切到其他软件时，代理干完活或等待审批就会这样响铃提醒你",
                        dedupKey = "test_${System.currentTimeMillis()}",
                        forceInForeground = true
                    )
                }

                override fun onRequestBatteryWhitelist() {
                    requestIgnoreBatteryOptimizations()
                }

                override fun onUpdateDict() {
                    ZhDictUpdater.checkAndUpdate(this@MainActivity, prefs, translatorBridge, silent = false)
                }

                override fun onCheckUpdate() {
                    AppUpdater.checkForUpdate(this@MainActivity, silent = false)
                }

                override fun onDesktopModeToggled(enabled: Boolean) {
                    geckoSession.settings.userAgentMode = if (enabled) {
                        GeckoSessionSettings.USER_AGENT_MODE_DESKTOP
                    } else {
                        GeckoSessionSettings.USER_AGENT_MODE_MOBILE
                    }
                    geckoSession.settings.viewportMode = if (enabled) {
                        GeckoSessionSettings.VIEWPORT_MODE_DESKTOP
                    } else {
                        GeckoSessionSettings.VIEWPORT_MODE_MOBILE
                    }
                    geckoSession.reload()
                    Toast.makeText(
                        this@MainActivity,
                        if (enabled) "已切换为桌面端宽屏视图" else "已切换为移动端自适应视图",
                        Toast.LENGTH_SHORT
                    ).show()
                }

                override fun onKeepScreenOnToggled(enabled: Boolean) {
                    applyScreenOnFlag(enabled)
                }

                override fun onToggleFabVisibility() {
                    val nextHidden = !prefs.fabHidden
                    prefs.fabHidden = nextHidden
                    binding.fabMenu.visibility = if (nextHidden) View.GONE else View.VISIBLE
                    Toast.makeText(
                        this@MainActivity,
                        if (nextHidden) "悬浮球已隐藏，可从通知栏再次打开控制台" else "悬浮球已恢复显示",
                        Toast.LENGTH_SHORT
                    ).show()
                }

                override fun onClearDataAndRelogin() {
                    val runtime = getOrCreateRuntime()
                    runtime.storageController.clearData(StorageController.ClearFlags.ALL)
                        .accept {
                            runOnUiThread {
                                currentUrl = AppPrefs.DEFAULT_URL
                                prefs.lastUrl = AppPrefs.DEFAULT_URL
                                geckoSession.loadUri(AppPrefs.DEFAULT_URL)
                                Toast.makeText(
                                    this@MainActivity,
                                    "已清除缓存与登录态，正在重新打开首页",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                }
            }
        ).show()
    }

    private fun ensureNotificationPermissionAndService() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
        }
        if (prefs.keepAliveEnabled) {
            RemoteKeepAliveService.start(this)
        }
    }

    @SuppressLint("BatteryLife")
    private fun requestIgnoreBatteryOptimizations() {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) {
            Toast.makeText(this, "已开启后台无限制，无需重复设置", Toast.LENGTH_SHORT).show()
            return
        }
        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        } catch (_: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            } catch (_: Exception) {
                Toast.makeText(this, "请在系统设置中将本应用省电策略设为「无限制」", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun applyFontScale(mode: String = prefs.fontScaleMode) {
        val runtime = sharedRuntime ?: return
        val factor = when (mode) {
            AppThemeManager.FONT_COMPACT -> 0.84f
            AppThemeManager.FONT_COMFORTABLE -> 1.18f
            else -> 1.0f
        }
        try {
            runtime.settings.automaticFontSizeAdjustment = false
            runtime.settings.fontSizeFactor = factor
        } catch (_: Exception) {}
    }

    private fun applyActiveTheme(pushToWeb: Boolean) {
        val palette = AppThemeManager.resolve(this, prefs.themeId)
        AppThemeManager.applyToWindow(this, palette)
        binding.rootContainer.setBackgroundColor(palette.windowBg)
        applyFontScale(prefs.fontScaleMode)
        // 使用 GeckoView 引擎原生 preferredColorScheme 驱动网页官方深/浅色模式，零破坏性
        sharedRuntime?.let { runtime ->
            try {
                runtime.settings.preferredColorScheme = if (palette.isLight) {
                    GeckoRuntimeSettings.COLOR_SCHEME_LIGHT
                } else {
                    GeckoRuntimeSettings.COLOR_SCHEME_DARK
                }
            } catch (_: Exception) {}
        }
        if (pushToWeb && ::translatorBridge.isInitialized) {
            translatorBridge.pushCurrentTheme()
        }
    }

    private fun applyScreenOnFlag(enabled: Boolean) {
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        fileIoExecutor.shutdownNow()
        binding.geckoView.releaseSession()
        geckoSession.close()
    }

    companion object {
        const val ACTION_OPEN_FROM_NOTIFICATION = "com.antigravity.remote.action.OPEN_FROM_NOTIF"
        const val ACTION_REFRESH_FROM_NOTIFICATION = "com.antigravity.remote.action.REFRESH_FROM_NOTIF"
        const val ACTION_OPEN_FROM_ALERT = "com.antigravity.remote.action.OPEN_FROM_ALERT"

        @Volatile
        var isAppInForeground: Boolean = false

        @Volatile
        private var sharedRuntime: GeckoRuntime? = null
    }
}
