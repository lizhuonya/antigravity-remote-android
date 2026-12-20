package com.antigravity.remote

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * 会话完成 / 待审批原生高优先级提示通知（带系统提示音、震动与横幅弹窗）。
 */
object TaskAlertNotifier {
    enum class EventKind { COMPLETED, APPROVAL, WEB, TEST }

    private const val CHANNEL_ID = "antigravity_task_alerts_v1"
    private const val CHANNEL_NAME = "会话完成与审批提醒"
    private const val CHANNEL_DESC = "当远程代理任务完成或需要审批时，在后台发出提示音与震动通知"
    private const val DEDUP_WINDOW_MS = 15_000L
    private val APPROVAL_KEYWORD_REGEX = Regex("(审批|确认|approve|permission|allow|review)", RegexOption.IGNORE_CASE)

    private const val NOTIF_ID_TEST = 20001
    private const val NOTIF_ID_COMPLETED = 20101
    private const val NOTIF_ID_APPROVAL = 20102
    private const val NOTIF_ID_WEB = 20103

    @Volatile
    private var lastEventKey: String = ""

    @Volatile
    private var lastEventTime: Long = 0L

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return

        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val channel = NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = CHANNEL_DESC
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 220, 120, 220)
            enableLights(true)
            setSound(soundUri, audioAttrs)
            lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
        }
        manager.createNotificationChannel(channel)
    }

    fun notifyTaskEvent(
        context: Context,
        title: String,
        body: String,
        dedupKey: String = "task_done",
        forceInForeground: Boolean = false,
        kind: EventKind = EventKind.COMPLETED
    ) {
        val effectiveKind = when {
            forceInForeground -> EventKind.TEST
            kind == EventKind.COMPLETED && dedupKey.contains("APPROVAL", ignoreCase = true) -> EventKind.APPROVAL
            kind == EventKind.COMPLETED && dedupKey == "web_notif" -> EventKind.WEB
            else -> kind
        }

        if (!forceInForeground) {
            val alertMode = AppPrefs(context).alertMode
            when (alertMode) {
                AppPrefs.ALERT_MODE_OFF -> return
                AppPrefs.ALERT_MODE_APPROVAL_ONLY -> {
                    val isUrgentApproval = effectiveKind == EventKind.APPROVAL ||
                        (effectiveKind == EventKind.WEB &&
                            (APPROVAL_KEYWORD_REGEX.containsMatchIn(title) ||
                                APPROVAL_KEYWORD_REGEX.containsMatchIn(body)))
                    if (!isUrgentApproval) return
                }
                else -> {}
            }
            if (MainActivity.isAppInForeground) return

            val now = System.currentTimeMillis()
            if (dedupKey == lastEventKey && now - lastEventTime < DEDUP_WINDOW_MS) {
                return
            }
            lastEventKey = dedupKey
            lastEventTime = now
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        ensureChannel(context)

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            action = MainActivity.ACTION_OPEN_FROM_ALERT
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            200,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val vibPattern = if (effectiveKind == EventKind.APPROVAL) {
            longArrayOf(0, 180, 90, 180, 90, 260)
        } else {
            longArrayOf(0, 220, 120, 220)
        }
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setSound(soundUri)
            .setVibrate(vibPattern)
            .setDefaults(NotificationCompat.DEFAULT_LIGHTS or NotificationCompat.DEFAULT_SOUND)

        when (effectiveKind) {
            EventKind.APPROVAL -> builder.addAction(0, "立即处理", pendingIntent)
            EventKind.COMPLETED -> builder.addAction(0, "查看结果", pendingIntent)
            else -> {}
        }

        val notification = builder.build()

        val notifId = when {
            forceInForeground -> NOTIF_ID_TEST
            effectiveKind == EventKind.APPROVAL -> NOTIF_ID_APPROVAL
            effectiveKind == EventKind.WEB -> NOTIF_ID_WEB
            else -> NOTIF_ID_COMPLETED
        }
        try {
            NotificationManagerCompat.from(context).notify(notifId, notification)
        } catch (_: SecurityException) {
            // 权限缺失时安全忽略
        }
    }

    /**
     * 回到 App 前台时自动清理已读提醒，保持状态栏整洁
     */
    fun clearAll(context: Context) {
        val mgr = NotificationManagerCompat.from(context)
        mgr.cancel(NOTIF_ID_COMPLETED)
        mgr.cancel(NOTIF_ID_APPROVAL)
        mgr.cancel(NOTIF_ID_WEB)
    }
}
