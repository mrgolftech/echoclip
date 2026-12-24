// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import androidx.appcompat.app.AppCompatDelegate

object ThemePrefs {
    private const val PREFS_NAME = "echoclip_prefs"
    private const val KEY_MODE = "theme_mode"
    private const val KEY_IS_DARK = "theme_is_dark"

    fun save(context: Context, mode: String?, isDark: Boolean) {
        val normalized = when (mode?.lowercase()) {
            "dark" -> "dark"
            "light" -> "light"
            "system" -> "system"
            else -> if (isDark) "dark" else "light"
        }
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_MODE, normalized)
            .putBoolean(KEY_IS_DARK, isDark)
            .apply()
        applyOsNightMode(context, normalized)
    }

    fun getMode(context: Context): String {
        return context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_MODE, "system") ?: "system"
    }

    fun resolveIsDark(context: Context): Boolean {
        return when (getMode(context)) {
            "dark" -> true
            "light" -> false
            else -> {
                val uiMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
                uiMode == Configuration.UI_MODE_NIGHT_YES
            }
        }
    }

    fun resolveNightMode(context: Context): Int {
        return when (getMode(context)) {
            "dark" -> AppCompatDelegate.MODE_NIGHT_YES
            "light" -> AppCompatDelegate.MODE_NIGHT_NO
            else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        }
    }

    /**
     * On Android 12+ (API 31+), UiModeManager.setApplicationNightMode persists the
     * app-level night mode in the OS so even the pre-process system splash screen
     * matches the user's in-app theme on next cold start.
     */
    fun applyOsNightMode(context: Context, mode: String = getMode(context)) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            runCatching {
                val uiModeManager = context.applicationContext.getSystemService(UiModeManager::class.java)
                val target = when (mode) {
                    "dark" -> UiModeManager.MODE_NIGHT_YES
                    "light" -> UiModeManager.MODE_NIGHT_NO
                    else -> UiModeManager.MODE_NIGHT_AUTO
                }
                uiModeManager?.setApplicationNightMode(target)
            }
        }
    }
}
