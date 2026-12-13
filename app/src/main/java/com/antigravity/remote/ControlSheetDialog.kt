package com.antigravity.remote

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.view.LayoutInflater
import android.widget.EditText
import android.widget.Toast
import com.antigravity.remote.databinding.DialogControlSheetBinding
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder

/**
 * 全中文底部控制台：集中管理导航、直达链接、汉化开关、常驻通知、桌面模式、防息屏等能力。
 */
class ControlSheetDialog(
    private val context: Context,
    private val currentUrl: String,
    private val statusBadgeText: String,
    private val prefs: AppPrefs,
    private val callbacks: Callbacks
) {
    interface Callbacks {
        fun onBack()
        fun onRefresh()
        fun onGoHome()
        fun onLoadCustomUrl(url: String)
        fun onZhCnToggled(enabled: Boolean)
        fun onKeepAliveToggled(enabled: Boolean)
        fun onTaskAlertToggled(enabled: Boolean)
        fun onTestTaskAlert()
        fun onRequestBatteryWhitelist()
        fun onUpdateDict()
        fun onCheckUpdate()
        fun onDesktopModeToggled(enabled: Boolean)
        fun onKeepScreenOnToggled(enabled: Boolean)
        fun onToggleFabVisibility()
        fun onClearDataAndRelogin()
    }

    fun show() {
        val dialog = BottomSheetDialog(context, R.style.Theme_AntigravityRemote_BottomSheet)
        val binding = DialogControlSheetBinding.inflate(LayoutInflater.from(context))
        dialog.setContentView(binding.root)

        binding.tvCurrentUrl.text = currentUrl
        binding.tvKernelBadge.text = statusBadgeText

        // 初始化开关状态
        binding.switchZhCn.isChecked = prefs.zhCnEnabled
        binding.switchKeepAlive.isChecked = prefs.keepAliveEnabled
        binding.switchTaskAlert.isChecked = prefs.taskAlertEnabled
        binding.switchDesktopMode.isChecked = prefs.desktopMode
        binding.switchKeepScreenOn.isChecked = prefs.keepScreenOn
        binding.btnHideFab.text = if (prefs.fabHidden) "显示悬浮球" else "隐藏悬浮球"

        binding.btnBack.setOnClickListener {
            dialog.dismiss()
            callbacks.onBack()
        }

        binding.btnRefresh.setOnClickListener {
            dialog.dismiss()
            callbacks.onRefresh()
        }

        binding.btnHome.setOnClickListener {
            dialog.dismiss()
            callbacks.onGoHome()
        }

        binding.btnCopyLink.setOnClickListener {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Antigravity URL", currentUrl))
            Toast.makeText(context, "已复制当前链接", Toast.LENGTH_SHORT).show()
            dialog.dismiss()
        }

        binding.btnOpenLink.setOnClickListener {
            dialog.dismiss()
            showOpenLinkDialog()
        }

        binding.btnUpdateDict.setOnClickListener {
            dialog.dismiss()
            callbacks.onUpdateDict()
        }

        binding.btnCheckUpdate.setOnClickListener {
            dialog.dismiss()
            callbacks.onCheckUpdate()
        }

        binding.switchZhCn.setOnCheckedChangeListener { _, isChecked ->
            prefs.zhCnEnabled = isChecked
            callbacks.onZhCnToggled(isChecked)
        }

        binding.switchKeepAlive.setOnCheckedChangeListener { _, isChecked ->
            prefs.keepAliveEnabled = isChecked
            callbacks.onKeepAliveToggled(isChecked)
        }

        binding.switchTaskAlert.setOnCheckedChangeListener { _, isChecked ->
            prefs.taskAlertEnabled = isChecked
            callbacks.onTaskAlertToggled(isChecked)
        }

        binding.btnTestAlert.setOnClickListener {
            callbacks.onTestTaskAlert()
        }

        binding.btnBatteryOptimize.setOnClickListener {
            dialog.dismiss()
            callbacks.onRequestBatteryWhitelist()
        }

        binding.switchDesktopMode.setOnCheckedChangeListener { _, isChecked ->
            prefs.desktopMode = isChecked
            callbacks.onDesktopModeToggled(isChecked)
        }

        binding.switchKeepScreenOn.setOnCheckedChangeListener { _, isChecked ->
            prefs.keepScreenOn = isChecked
            callbacks.onKeepScreenOnToggled(isChecked)
        }

        binding.btnHideFab.setOnClickListener {
            dialog.dismiss()
            callbacks.onToggleFabVisibility()
        }

        binding.btnClearData.setOnClickListener {
            dialog.dismiss()
            MaterialAlertDialogBuilder(context)
                .setTitle("清除缓存并重新登录")
                .setMessage("这将清除当前的登录态与网站缓存，随后重新打开登录页面。确认继续吗？")
                .setNegativeButton("取消", null)
                .setPositiveButton("确认清除") { _, _ ->
                    callbacks.onClearDataAndRelogin()
                }
                .show()
        }

        dialog.show()
    }

    private fun showOpenLinkDialog() {
        val input = EditText(context).apply {
            hint = "粘贴 https://antigravity.google.com/r/... 链接"
            setPadding(48, 32, 48, 24)
            isSingleLine = true
        }

        // 若剪贴板里已有 antigravity 链接则自动预填
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clipText = cm.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()?.trim()
        if (!clipText.isNullOrBlank() && clipText.startsWith("http")) {
            input.setText(clipText)
            input.setSelection(clipText.length)
        }

        MaterialAlertDialogBuilder(context)
            .setTitle("打开直达会话链接")
            .setMessage("支持 CLI /remote-control 生成的会话链接或自定义网址")
            .setView(input)
            .setNegativeButton("取消", null)
            .setPositiveButton("前往") { _, _ ->
                var url = input.text.toString().trim()
                if (url.isNotEmpty()) {
                    if (!url.startsWith("http://") && !url.startsWith("https://")) {
                        url = "https://$url"
                    }
                    callbacks.onLoadCustomUrl(url)
                }
            }
            .show()
    }
}
