package com.antigravity.remote

import android.util.Log
import org.json.JSONObject
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.WebExtension

/**
 * 负责加载内置的网页实时汉化 WebExtension，并与之进行开关状态同步。
 */
class TranslatorBridge(private var enabled: Boolean) {
    private var nativePort: WebExtension.Port? = null
    private var installed = false

    fun install(runtime: GeckoRuntime, onReady: (() -> Unit)? = null) {
        if (installed) {
            pushState(enabled)
            onReady?.invoke()
            return
        }

        runtime.webExtensionController
            .ensureBuiltIn(EXTENSION_LOCATION, EXTENSION_ID)
            .accept(
                { extension ->
                    installed = true
                    if (extension != null) {
                        extension.setMessageDelegate(
                            object : WebExtension.MessageDelegate {
                                override fun onConnect(port: WebExtension.Port) {
                                    nativePort = port
                                    port.setDelegate(object : WebExtension.PortDelegate {
                                        override fun onPortMessage(
                                            message: Any,
                                            port: WebExtension.Port
                                        ) {
                                            pushState(enabled)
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
                        Log.i(TAG, "Built-in ZH-CN translator extension installed")
                    }
                    onReady?.invoke()
                },
                { error ->
                    installed = false
                    Log.e(TAG, "Failed to install ZH-CN translator extension", error)
                    onReady?.invoke()
                }
            )
    }

    fun setEnabled(newEnabled: Boolean) {
        enabled = newEnabled
        pushState(newEnabled)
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
        private const val EXTENSION_ID = "zh-cn-translator@antigravity.remote"
        private const val NATIVE_APP_NAME = "antigravity_translator"
    }
}
