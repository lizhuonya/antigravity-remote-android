package com.antigravity.remote

import android.content.Context
import android.content.SharedPreferences

class AppPrefs(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("antigravity_remote_prefs", Context.MODE_PRIVATE)

    var zhCnEnabled: Boolean
        get() = prefs.getBoolean(KEY_ZH_CN, true)
        set(value) = prefs.edit().putBoolean(KEY_ZH_CN, value).apply()

    var keepAliveEnabled: Boolean
        get() = prefs.getBoolean(KEY_KEEP_ALIVE, true)
        set(value) = prefs.edit().putBoolean(KEY_KEEP_ALIVE, value).apply()

    var taskAlertEnabled: Boolean
        get() = prefs.getBoolean(KEY_TASK_ALERT, true)
        set(value) = prefs.edit().putBoolean(KEY_TASK_ALERT, value).apply()

    var desktopMode: Boolean
        get() = prefs.getBoolean(KEY_DESKTOP_MODE, false)
        set(value) = prefs.edit().putBoolean(KEY_DESKTOP_MODE, value).apply()

    var keepScreenOn: Boolean
        get() = prefs.getBoolean(KEY_KEEP_SCREEN_ON, false)
        set(value) = prefs.edit().putBoolean(KEY_KEEP_SCREEN_ON, value).apply()

    var fabHidden: Boolean
        get() = prefs.getBoolean(KEY_FAB_HIDDEN, false)
        set(value) = prefs.edit().putBoolean(KEY_FAB_HIDDEN, value).apply()

    var fabDockLeft: Boolean
        get() = prefs.getBoolean(KEY_FAB_DOCK_LEFT, false)
        set(value) = prefs.edit().putBoolean(KEY_FAB_DOCK_LEFT, value).apply()

    var fabYRatio: Float
        get() = prefs.getFloat(KEY_FAB_Y_RATIO, 0.50f).coerceIn(0.08f, 0.88f)
        set(value) = prefs.edit().putFloat(KEY_FAB_Y_RATIO, value.coerceIn(0.08f, 0.88f)).apply()

    var fabAutoEdgeDock: Boolean
        get() = prefs.getBoolean(KEY_FAB_AUTO_EDGE_DOCK, true)
        set(value) = prefs.edit().putBoolean(KEY_FAB_AUTO_EDGE_DOCK, value).apply()

    var fabFreeXRatio: Float
        get() = prefs.getFloat(KEY_FAB_FREE_X_RATIO, -1f)
        set(value) = prefs.edit().putFloat(KEY_FAB_FREE_X_RATIO, value).apply()

    var lastUrl: String
        get() = prefs.getString(KEY_LAST_URL, DEFAULT_URL) ?: DEFAULT_URL
        set(value) = prefs.edit().putString(KEY_LAST_URL, value).apply()

    var zhDictVersion: String
        get() = prefs.getString(KEY_ZH_DICT_VERSION, BUILTIN_ZH_DICT_VERSION) ?: BUILTIN_ZH_DICT_VERSION
        set(value) = prefs.edit().putString(KEY_ZH_DICT_VERSION, value).apply()

    var themeId: String
        get() = prefs.getString(KEY_THEME_ID, AppThemeManager.THEME_DSH_MIST) ?: AppThemeManager.THEME_DSH_MIST
        set(value) = prefs.edit().putString(KEY_THEME_ID, value).apply()

    var fontScaleMode: String
        get() = prefs.getString(KEY_FONT_SCALE, AppThemeManager.FONT_STANDARD) ?: AppThemeManager.FONT_STANDARD
        set(value) = prefs.edit().putString(KEY_FONT_SCALE, value).apply()

    companion object {
        const val DEFAULT_URL = "https://antigravity.google.com"
        const val BUILTIN_ZH_DICT_VERSION = "v1.24.0"
        private const val KEY_ZH_CN = "zh_cn_enabled"
        private const val KEY_KEEP_ALIVE = "keep_alive_enabled"
        private const val KEY_TASK_ALERT = "task_alert_enabled"
        private const val KEY_DESKTOP_MODE = "desktop_mode"
        private const val KEY_KEEP_SCREEN_ON = "keep_screen_on"
        private const val KEY_FAB_HIDDEN = "fab_hidden"
        private const val KEY_FAB_DOCK_LEFT = "fab_dock_left"
        private const val KEY_FAB_Y_RATIO = "fab_y_ratio"
        private const val KEY_FAB_AUTO_EDGE_DOCK = "fab_auto_edge_dock"
        private const val KEY_FAB_FREE_X_RATIO = "fab_free_x_ratio"
        private const val KEY_LAST_URL = "last_url"
        private const val KEY_ZH_DICT_VERSION = "zh_dict_version"
        private const val KEY_THEME_ID = "theme_id"
        private const val KEY_FONT_SCALE = "font_scale_mode"
    }
}
