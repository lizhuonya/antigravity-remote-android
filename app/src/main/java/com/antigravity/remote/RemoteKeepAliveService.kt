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

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onDestroy() {
        releaseTaskWakeLock()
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
        when (intent?.action) {
            ACTION_STOP -> {
                releaseTaskWakeLock()
                AppPrefs(this).keepAliveEnabled = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SET_AGENT_WORKING -> {
                val working = intent.getBooleanExtra(EXTRA_WORKING, false)
                val statusText = if (working) {
                    acquireTaskWakeLock()
                    "智能体正在执行任务，完成后将响铃提醒"
                } else {
                    releaseTaskWakeLock()
                    getString(R.string.notification_text_default)
                }
                startOrUpdateForeground(statusText)
            }
            ACTION_UPDATE_STATUS -> {
                val statusText = intent.getStringExtra(EXTRA_STATUS_TEXT)
                    ?: getString(R.string.notification_text_default)
                startOrUpdateForeground(statusText)
            }
            else -> {
                val statusText = intent?.getStringExtra(EXTRA_STATUS_TEXT)
                    ?: getString(R.string.notification_text_default)
                startOrUpdateForeground(statusText)
            }
        }
        return START_STICKY
    }

    private fun startOrUpdateForeground(statusText: String) {
        val notification = buildNotification(statusText)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(statusText: String): Notification {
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

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(statusText)
            .setContentIntent(openPending)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(0, getString(R.string.action_open), openPending)
            .addAction(0, getString(R.string.action_refresh), refreshPending)
            .addAction(0, getString(R.string.action_stop), stopPending)
            .build()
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
        private const val EXTRA_STATUS_TEXT = "extra_status_text"
        private const val EXTRA_WORKING = "extra_working"

        fun setAgentWorking(context: Context, working: Boolean) {
            val prefs = AppPrefs(context)
            if (!prefs.keepAliveEnabled && !prefs.taskAlertEnabled) return
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_SET_AGENT_WORKING
                putExtra(EXTRA_WORKING, working)
            }
            try {
                if (working) {
                    ContextCompat.startForegroundService(context, intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
                // 后台限制时安全忽略
            }
        }

        fun start(context: Context, statusText: String? = null) {
            val intent = Intent(context, RemoteKeepAliveService::class.java).apply {
                action = ACTION_UPDATE_STATUS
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
