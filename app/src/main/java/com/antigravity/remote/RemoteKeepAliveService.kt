package com.antigravity.remote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * 状态栏常驻通知服务：
 * 1. 随时从下拉通知栏一键返回远程控制界面或刷新连接；
 * 2. 提升后台进程优先级，降低切出回复消息时被系统回收的概率。
 */
class RemoteKeepAliveService : Service() {

    private var taskWakeLock: PowerManager.WakeLock? = null
    private lateinit var floatingOverlay: FloatingStatusOverlay

    private var agentState: AgentUiState = AgentUiState.IDLE
    private var workStartedAtMs: Long = 0L
    private var currentSessionTitle: String = ""
    private var stateDetail: String = ""
    private var isAppForeground: Boolean = false
    private var foregroundActive: Boolean = false

    override fun onCreate() {
        super.onCreate()
        isAppForeground = MainActivity.isAppInForeground
        floatingOverlay = FloatingStatusOverlay(this)
        ensureChannel()
    }

    override fun onDestroy() {
        releaseTaskWakeLock()
        if (::floatingOverlay.isInitialized) {
            floatingOverlay.destroy()
        }
        foregroundActive = false
        super.onDestroy()
    }

    private fun acquireTaskWakeLock() {
        try {
            if (taskWakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                taskWakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "AntigravityRemote::AgentWorkingLock"
                ).apply {
                    setReferenceCounted(false)
                }
            }
            // 最长持有 15 分钟自动释放，兼顾锁屏通知必达与省电安全
            taskWakeLock?.acquire(15 * 60 * 1000L)
        } catch (_: Exception) {
            // 忽略极端设备权限限制
        }
    }

    private fun releaseTaskWakeLock() {
        try {
            val wl = taskWakeLock
            if (wl != null && wl.isHeld) {
                wl.release()
            }
        } catch (_: Exception) {
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = AppPrefs(this)
        val startedAsFgs = intent?.getBooleanExtra(EXTRA_AS_FGS, false) == true

        when (intent?.action) {
            ACTION_STOP -> {
                releaseTaskWakeLock()
                agentState = AgentUiState.IDLE
                if (::floatingOverlay.isInitialized) {
                    floatingOverlay.destroy()
                }
                prefs.keepAliveEnabled = false
                foregroundActive = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SET_AGENT_WORKING -> {
                val working = intent.getBooleanExtra(EXTRA_WORKING, false)
                val title = intent.getStringExtra(EXTRA_SESSION_TITLE).orEmpty().trim()
                if (title.isNotEmpty() && !title.equals("Antigravity", ignoreCase = true)) {
                    currentSessionTitle = title
                }
                if (working) {
                    if (agentState != AgentUiState.WORKING) {
                        workStartedAtMs = System.currentTimeMillis()
                    }
                    agentState = AgentUiState.WORKING
                    stateDetail = ""
                    acquireTaskWakeLock()
                } else {
                    releaseTaskWakeLock()
                    if (agentState == AgentUiState.WORKING) {
                        agentState = AgentUiState.IDLE
                    }
                }
                syncStateToUi(prefs, startedAsFgs = startedAsFgs)
            }
            ACTION_NOTIFY_TASK_STATE -> {
                val event = intent.getStringExtra(EXTRA_EVENT).orEmpty()
                val title = intent.getStringExtra(EXTRA_SESSION_TITLE).orEmpty().trim()
                val summary = intent.getStringExtra(EXTRA_STATUS_TEXT).orEmpty().trim()
                if (title.isNotEmpty() && !title.equals("Antigravity", ignoreCase = true)) {
                    currentSessionTitle = title
                }
                stateDetail = summary
                releaseTaskWakeLock()
                agentState = if (event.equals("APPROVAL", ignoreCase = true)) {
                    AgentUiState.APPROVAL
                } else {
                    AgentUiState.COMPLETED
                }
                syncStateToUi(prefs, startedAsFgs = startedAsFgs)
            }
            ACTION_SET_APP_FOREGROUND -> {
                val fg = intent.getBooleanExtra(EXTRA_FOREGROUND, false)
                isAppForeground = fg
                if (fg && (agentState == AgentUiState.COMPLETED || agentState == AgentUiState.APPROVAL)) {
                    agentState = AgentUiState.IDLE
                    stateDetail = ""
                }
                syncStateToUi(prefs, startedAsFgs = startedAsFgs)
            }
            ACTION_SYNC_OVERLAY -> {
                if (::floatingOverlay.isInitialized) {
                    floatingOverlay.refreshTheme()
                }
                syncStateToUi(prefs, startedAsFgs = startedAsFgs)
            }
            ACTION_UPDATE_STATUS -> {
                val statusText = intent.getStringExtra(EXTRA_STATUS_TEXT).orEmpty().trim()
                if (statusText.isNotEmpty() && agentState == AgentUiState.IDLE) {
                    stateDetail = statusText
                }
                syncStateToUi(prefs, startedAsFgs = startedAsFgs)
            }
            else -> {
                val statusText = intent?.getStringExtra(EXTRA_STATUS_TEXT).orEmpty().trim()
                if (statusText.isNotEmpty() && agentState == AgentUiState.IDLE) {
                    stateDetail = statusText
                }
                syncStateToUi(prefs, startedAsFgs = startedAsFgs)
            }
        }
        return START_STICKY
    }

    private fun syncStateToUi(prefs: AppPrefs, startedAsFgs: Boolean) {
        if (::floatingOverlay.isInitialized) {
            floatingOverlay.update(
                state = agentState,
                startedAtMs = workStartedAtMs,
                isAppForeground = isAppForeground,
                enabled = prefs.overlayCapsuleEnabled
            )
        }

        val shouldKeepNotification = prefs.keepAliveEnabled ||
            ((prefs.taskAlertEnabled || prefs.overlayCapsuleEnabled) && agentState != AgentUiState.IDLE)

        if (startedAsFgs || shouldKeepNotification) {
            startOrUpdateForeground(prefs)
        }

        if (!shouldKeepNotification && foregroundActive) {
            foregroundActive = false
            stopForeground(STOP_FOREGROUND_REMOVE)
        }
        if (!shouldKeepNotification && !prefs.overlayCapsuleEnabled) {
            stopSelf()
        }
    }

    private fun startOrUpdateForeground(prefs: AppPrefs) {
        val notification = buildNotification(prefs)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        foregroundActive = true
    }

    private fun buildNotification(prefs: AppPrefs): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            action = MainActivity.ACTION_OPEN_FROM_NOTIFICATION
        }
        val openPending = PendingIntent.getActivity(
            this,
            100,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val refreshIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            action = MainActivity.ACTION_REFRESH_FROM_NOTIFICATION
        }
        val refreshPending = PendingIntent.getActivity(
            this,
            101,
            refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, RemoteKeepAliveService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            102,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val modeHint = when (prefs.alertMode) {
            AppPrefs.ALERT_MODE_APPROVAL_ONLY -> "仅审批提醒"
            AppPrefs.ALERT_MODE_OFF -> "提醒已静音"
            else -> "完成后响铃提醒"
        }

        val (titleText, bodyText) = when (agentState) {
            AgentUiState.WORKING -> {
                val shortTitle = if (currentSessionTitle.isNotBlank()) {
                    "执行中 · ${currentSessionTitle.take(18)}"
                } else {
                    "反重力 · 智能体执行中"
                }
                shortTitle to "正在处理任务 · $modeHint"
            }
            AgentUiState.APPROVAL -> {
                "反重力 · 等待你的审批" to stateDetail.ifBlank { "智能体等待你的确认，点击立即处理" }
            }
            AgentUiState.COMPLETED -> {
                "反重力 · 任务已完成" to stateDetail.take(48).ifBlank { "当前会话任务已完成，点击查看" }
            }
            AgentUiState.IDLE -> {
                getString(R.string.notification_title) to stateDetail.ifBlank { getString(R.string.notification_text_default) }
            }
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(titleText)
            .setContentText(bodyText)
            .setContentIntent(openPending)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(0, getString(R.string.action_open), openPending)
            .addAction(0, getString(R.string.action_refresh), refreshPending)
            .addAction(0, getString(R.string.action_stop), stopPending)

        if (agentState == AgentUiState.WORKING && workStartedAtMs > 0L) {
            builder.setWhen(workStartedAtMs)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setProgress(0, 0, true)
        } else {
            builder.setUsesChronometer(false)
                .setProgress(0, 0, false)
        }

        return builder.build()
    }

    private fun ensureChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.notification_channel_desc)
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "antigravity_remote_keep_alive"
        private const val NOTIFICATION_ID = 10086
        private const val ACTION_STOP = "com.antigravity.remote.action.STOP_SERVICE"
        private const val ACTION_UPDATE_STATUS = "com.antigravity.remote.action.UPDATE_STATUS"
        private const val ACTION_SET_AGENT_WORKING = "com.antigravity.remote.action.SET_AGENT_WORKING"
        private const val ACTION_NOTIFY_TASK_STATE = "com.antigravity.remote.action.NOTIFY_TASK_STATE"
        private const val ACTION_SET_APP_FOREGROUND = "com.antigravity.remote.action.SET_APP_FOREGROUND"
        private const val ACTION_SYNC_OVERLAY = "com.antigravity.remote.action.SYNC_OVERLAY"
        private const val EXTRA_STATUS_TEXT = "extra_status_text"
        private const val EXTRA_WORKING = "extra_working"
        private const val EXTRA_SESSION_TITLE = "extra_session_title"
        private const val EXTRA_EVENT = "extra_event"
        private const val EXTRA_FOREGROUND = "extra_foreground"
        private const val EXTRA_AS_FGS = "extra_as_fgs"

        fun setAgentWorking(context: Context, working: Boolean) {
            updateAgentWorking(context, working, "")
        }

        fun updateAgentWorking(context: Context, working: Boolean, sessionTitle: String = "") {
            val prefs = AppPrefs(context)
            if (!prefs.keepAliveEnabled && !prefs.taskAlertEnabled && !prefs.overlayCapsuleEnabled) return
            val useFgs = working
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_SET_AGENT_WORKING
                putExtra(EXTRA_WORKING, working)
                putExtra(EXTRA_SESSION_TITLE, sessionTitle)
                putExtra(EXTRA_AS_FGS, useFgs)
            }
            try {
                if (useFgs) {
                    ContextCompat.startForegroundService(context, intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
                // 后台限制时安全忽略
            }
        }

        fun notifyTaskState(
            context: Context,
            event: String,
            sessionTitle: String,
            summary: String
        ) {
            val prefs = AppPrefs(context)
            if (!prefs.keepAliveEnabled && !prefs.taskAlertEnabled && !prefs.overlayCapsuleEnabled) return
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_NOTIFY_TASK_STATE
                putExtra(EXTRA_EVENT, event)
                putExtra(EXTRA_SESSION_TITLE, sessionTitle)
                putExtra(EXTRA_STATUS_TEXT, summary)
                putExtra(EXTRA_AS_FGS, false)
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
            }
        }

        fun setAppForeground(context: Context, foreground: Boolean) {
            val prefs = AppPrefs(context)
            if (!prefs.keepAliveEnabled && !prefs.taskAlertEnabled && !prefs.overlayCapsuleEnabled) return
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_SET_APP_FOREGROUND
                putExtra(EXTRA_FOREGROUND, foreground)
                putExtra(EXTRA_AS_FGS, false)
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
            }
        }

        fun syncOverlayPreference(context: Context, force: Boolean = false) {
            val prefs = AppPrefs(context)
            if (!force && !prefs.keepAliveEnabled && !prefs.taskAlertEnabled && !prefs.overlayCapsuleEnabled) return
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_SYNC_OVERLAY
                putExtra(EXTRA_AS_FGS, false)
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
            }
        }

        fun start(context: Context, statusText: String? = null) {
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_UPDATE_STATUS
                putExtra(EXTRA_AS_FGS, true)
                if (!statusText.isNullOrBlank()) {
                    putExtra(EXTRA_STATUS_TEXT, statusText)
                }
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun updateStatus(context: Context, statusText: String) {
            if (!AppPrefs(context).keepAliveEnabled) return
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_UPDATE_STATUS
                putExtra(EXTRA_STATUS_TEXT, statusText)
                putExtra(EXTRA_AS_FGS, false)
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
                // 后台限制时忽略非关键状态刷新
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, RemoteKeepAliveService::class.java))
        }
    }
}
