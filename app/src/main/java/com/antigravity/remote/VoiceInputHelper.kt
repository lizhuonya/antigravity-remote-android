package com.antigravity.remote

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import com.google.android.material.dialog.MaterialAlertDialogBuilder

/**
 * 手机原生语音输入双引擎助手：
 * 1) 优先调用系统 RecognizerIntent 语音弹窗（兼容国产 ROM 讯飞/搜狗/小爱及 Google 语音，自带波纹与离线标点）。
 * 2) 无系统弹窗时自动降级为应用内 SpeechRecognizer + 跟随主题的轻量聆听弹窗。
 */
class VoiceInputHelper(
    private val activity: Activity,
    private val prefs: AppPrefs,
    private val launchRecognizerIntent: (Intent) -> Unit,
    private val requestAudioPermission: (onGranted: () -> Unit) -> Unit,
    private val onTextRecognized: (String) -> Unit
) {
    private var speechRecognizer: SpeechRecognizer? = null
    private var listeningDialog: AlertDialog? = null
    private var statusView: TextView? = null
    private var previewView: TextView? = null
    private var lastPartialText: String = ""
    private var delivered: Boolean = false

    fun start() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "zh-CN")
            putExtra(RecognizerIntent.EXTRA_PROMPT, "请说话，说完自动填入输入框")
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        }

        val canLaunchIntent = intent.resolveActivity(activity.packageManager) != null
        if (canLaunchIntent) {
            try {
                launchRecognizerIntent(intent)
                return
            } catch (_: ActivityNotFoundException) {
                // 继续尝试应用内 SpeechRecognizer 兜底
            } catch (_: Exception) {
                // 继续尝试应用内 SpeechRecognizer 兜底
            }
        }

        startInAppRecognizerWithPermission()
    }

    fun handleActivityResult(resultCode: Int, data: Intent?) {
        if (resultCode != Activity.RESULT_OK || data == null) return
        val results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
        val text = results?.firstOrNull()?.trim().orEmpty()
        if (text.isNotEmpty()) {
            onTextRecognized(text)
        }
    }

    private fun startInAppRecognizerWithPermission() {
        if (!SpeechRecognizer.isRecognitionAvailable(activity)) {
            Toast.makeText(
                activity,
                "未检测到系统语音识别服务，可直接点击键盘上的语音键输入",
                Toast.LENGTH_LONG
            ).show()
            return
        }

        val granted = ContextCompat.checkSelfPermission(
            activity,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            startInAppRecognizer()
        } else {
            requestAudioPermission {
                startInAppRecognizer()
            }
        }
    }

    private fun dp(v: Float): Int = (v * activity.resources.displayMetrics.density).toInt()

    private fun startInAppRecognizer() {
        release()
        lastPartialText = ""
        delivered = false

        val palette = AppThemeManager.resolve(activity, prefs.themeId)
        val container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(22f), dp(22f), dp(22f), dp(14f))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(18f).toFloat()
                setColor(palette.sheetGlassBg)
                setStroke(dp(1f).coerceAtLeast(1), palette.sheetStroke)
            }
        }

        val title = TextView(activity).apply {
            text = "正在聆听..."
            textSize = 16f
            setTextColor(palette.accent)
            paint.isFakeBoldText = true
            gravity = Gravity.CENTER
        }
        statusView = title

        val preview = TextView(activity).apply {
            text = "请直接说话，说完自动填入网页输入框"
            textSize = 14f
            setTextColor(palette.textSecondary)
            gravity = Gravity.CENTER
            setPadding(0, dp(14f), 0, dp(6f))
            minLines = 2
        }
        previewView = preview

        container.addView(title)
        container.addView(preview)

        val dialog = MaterialAlertDialogBuilder(activity)
            .setView(container)
            .setPositiveButton("填入") { _, _ ->
                if (!delivered && lastPartialText.isNotBlank()) {
                    delivered = true
                    onTextRecognized(lastPartialText.trim())
                }
                release()
            }
            .setNegativeButton("取消") { _, _ ->
                delivered = true
                release()
            }
            .setOnCancelListener {
                delivered = true
                release()
            }
            .create()
        listeningDialog = dialog
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
        dialog.show()

        val recognizer = try {
            SpeechRecognizer.createSpeechRecognizer(activity)
        } catch (_: Exception) {
            release()
            Toast.makeText(activity, "启动语音识别失败，请改用键盘语音输入", Toast.LENGTH_SHORT).show()
            return
        }
        speechRecognizer = recognizer

        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                statusView?.text = "请开始说话..."
            }

            override fun onBeginningOfSpeech() {
                statusView?.text = "正在识别..."
            }

            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit

            override fun onEndOfSpeech() {
                statusView?.text = "正在整理文字..."
            }

            override fun onPartialResults(partialResults: Bundle?) {
                val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = matches?.firstOrNull()?.trim().orEmpty()
                if (text.isNotEmpty()) {
                    lastPartialText = text
                    previewView?.setTextColor(palette.textPrimary)
                    previewView?.text = text
                }
            }

            override fun onResults(results: Bundle?) {
                val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val finalText = matches?.firstOrNull()?.trim().orEmpty().ifBlank { lastPartialText.trim() }
                if (!delivered && finalText.isNotEmpty()) {
                    delivered = true
                    onTextRecognized(finalText)
                }
                release()
            }

            override fun onError(error: Int) {
                if (delivered) {
                    release()
                    return
                }
                if (lastPartialText.isNotBlank()) {
                    delivered = true
                    onTextRecognized(lastPartialText.trim())
                    release()
                    return
                }
                val msg = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH -> "未听清内容，请再试一次"
                    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "未检测到说话"
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "语音识别网络超时"
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "请先授予麦克风权限"
                    else -> "语音识别暂不可用"
                }
                Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
                release()
            }

            override fun onEvent(eventType: Int, params: Bundle?) = Unit
        })

        val listenIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "zh-CN")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        try {
            recognizer.startListening(listenIntent)
        } catch (_: Exception) {
            release()
            Toast.makeText(activity, "无法启动麦克风，请重试", Toast.LENGTH_SHORT).show()
        }
    }

    fun release() {
        try {
            listeningDialog?.dismiss()
        } catch (_: Exception) {}
        listeningDialog = null
        statusView = null
        previewView = null
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {}
        speechRecognizer = null
    }
}
