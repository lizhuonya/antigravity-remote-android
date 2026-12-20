package com.antigravity.remote

import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONObject
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.WebExtension
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * 负责加载内置的网页实时汉化 WebExtension，并与之进行开关状态同步和状态诊断。
 */
class TranslatorBridge(
    private val appContext: android.content.Context,
    private val prefs: AppPrefs,
    private var enabled: Boolean,
    private val onTaskEvent: ((event: String, title: String, body: String) -> Unit)? = null
) {
    private var nativePort: WebExtension.Port? = null
    private var installed = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val voiceSeq = AtomicInteger(0)
    private val pendingVoiceCallbacks = ConcurrentHashMap<String, (Boolean) -> Unit>()

    @Volatile
    var statusSummary: String = "汉化引擎初始化中"
        private set

    fun install(runtime: GeckoRuntime, onReady: (() -> Unit)? = null) {
        if (installed) {
            pushState(enabled)
            onReady?.invoke()
            return
        }

        // 使用 installBuiltIn 确保每次覆盖更新 APK 后都加载最新内置扩展，不沿用旧 Profile 缓存
        runtime.webExtensionController
            .installBuiltIn(EXTENSION_LOCATION)
            .accept(
                { extension ->
                    installed = true
                    if (extension != null) {
                        statusSummary = "汉化已挂载 v${extension.metaData.version}"
                        extension.setMessageDelegate(
                            object : WebExtension.MessageDelegate {
                                override fun onConnect(port: WebExtension.Port) {
                                    nativePort = port
                                    statusSummary = "汉化已连接"
                                    port.setDelegate(object : WebExtension.PortDelegate {
                                        override fun onPortMessage(
                                            message: Any,
                                            port: WebExtension.Port
                                        ) {
                                            if (message is JSONObject) {
                                                val type = message.optString("type")
                                                if (type == "STATS") {
                                                    val dictSize = message.optInt("dictSize", 0)
                                                    val count = message.optInt("count", 0)
                                                    val dictVer = prefs.zhDictVersion
                                                    statusSummary = if (enabled) {
                                                        if (dictSize > 0) "汉化 $dictVer · ${dictSize}词" else "汉化生效中 · $count"
                                                    } else {
                                                        "汉化已暂停"
                                                    }
                                                } else if (type == "TASK_EVENT") {
                                                    val event = message.optString("event", "COMPLETED")
                                                    val title = message.optString("title", "反重力远程控制")
                                                    val body = message.optString("body", "会话任务已完成，点击查看")
                                                    onTaskEvent?.invoke(event, title, body)
                                                } else if (type == "AGENT_RUNTIME_STATE") {
                                                    val working = message.optBoolean("working", false)
                                                    val title = message.optString("title", "")
                                                    RemoteKeepAliveService.updateAgentWorking(appContext, working, title)
                                                } else if (type == "VOICE_TEXT_RESULT") {
                                                    val reqId = message.optString("requestId", "")
                                                    val handled = message.optBoolean("handled", false)
                                                    if (reqId.isNotEmpty()) {
                                                        val cb = pendingVoiceCallbacks.remove(reqId)
                                                        if (cb != null) {
                                                            mainHandler.post { cb(handled) }
                                                        }
                                                    }
                                                } else if (type == "READY") {
                                                    pushState(enabled)
                                                    pushCurrentTheme()
                                                    val extVer = message.optString("hotDictVersion", "")
                                                    syncLocalOverrideIfNeeded(extVer)
                                                }
                                            }
                                        }

                                        override fun onDisconnect(port: WebExtension.Port) {
                                            if (nativePort == port) {
                                                nativePort = null
                                            }
                                        }
                                    })
                                    pushState(enabled)
                                }
                            },
                            NATIVE_APP_NAME
                        )
                        Log.i(TAG, "Built-in ZH-CN translator extension installed: ${extension.id}")
                    } else {
                        statusSummary = "汉化挂载返回空"
                    }
                    onReady?.invoke()
                },
                { error ->
                    installed = false
                    val msg = error?.message ?: error?.javaClass?.simpleName ?: "未知错误"
                    statusSummary = "汉化失败：$msg"
                    Log.e(TAG, "Failed to install ZH-CN translator extension", error)
                    onReady?.invoke()
                }
            )
    }

    fun setEnabled(newEnabled: Boolean) {
        enabled = newEnabled
        if (!newEnabled) {
            statusSummary = "汉化已暂停"
        }
        pushState(newEnabled)
    }

    fun pushCurrentTheme() {
        val port = nativePort ?: return
        try {
            val palette = AppThemeManager.resolve(appContext, prefs.themeId)
            val payload = JSONObject().apply {
                put("type", "SET_THEME")
                put("theme", AppThemeManager.toWebPayload(palette, prefs.fontScaleMode))
            }
            port.postMessage(payload)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to push theme to extension", e)
        }
    }

    fun pushHotDict(version: String, dictJson: String) {
        val port = nativePort ?: return
        try {
            val payload = JSONObject().apply {
                put("type", "APPLY_HOT_DICT")
                put("version", version)
                put("dictJson", dictJson)
            }
            port.postMessage(payload)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to push hot dict to extension", e)
        }
    }

    /**
     * 将手机原生语音识别结果精准注入网页当前可见输入框。
     * 若 750ms 内未收到任何 frame 的处理确认（如登录页无输入框），自动回调 false 供剪贴板兜底。
     */
    fun insertVoiceText(text: String, onResult: (handled: Boolean) -> Unit) {
        val cleanText = text.trim()
        val port = nativePort
        if (cleanText.isEmpty() || port == null) {
            mainHandler.post { onResult(false) }
            return
        }
        val reqId = "voice_${System.currentTimeMillis()}_${voiceSeq.incrementAndGet()}"
        pendingVoiceCallbacks[reqId] = onResult
        try {
            val payload = JSONObject().apply {
                put("type", "INSERT_VOICE_TEXT")
                put("requestId", reqId)
                put("text", cleanText)
            }
            port.postMessage(payload)
            mainHandler.postDelayed({
                val timeoutCb = pendingVoiceCallbacks.remove(reqId)
                if (timeoutCb != null) {
                    timeoutCb(false)
                }
            }, 750L)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to send voice text to extension", e)
            pendingVoiceCallbacks.remove(reqId)
            mainHandler.post { onResult(false) }
        }
    }

    private fun syncLocalOverrideIfNeeded(extLoadedVersion: String) {
        val override = ZhDictUpdater.loadLocalOverride(appContext, prefs) ?: return
        if (override.version != extLoadedVersion) {
            pushHotDict(override.version, override.jsonText)
        }
    }

    private fun pushState(state: Boolean) {
        val port = nativePort ?: return
        try {
            val payload = JSONObject().apply {
                put("type", "SET_ENABLED")
                put("enabled", state)
            }
            port.postMessage(payload)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to post translator state", e)
        }
    }

    companion object {
        private const val TAG = "TranslatorBridge"
        private const val EXTENSION_LOCATION = "resource://android/assets/extensions/zh_cn_translator/"
        private const val NATIVE_APP_NAME = "antigravity_translator"
    }
}
