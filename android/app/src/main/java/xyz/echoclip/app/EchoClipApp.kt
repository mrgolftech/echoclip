// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.app.Application
import androidx.appcompat.app.AppCompatDelegate

class EchoClipApp : Application() {
    override fun onCreate() {
        super.onCreate()
        AppCompatDelegate.setDefaultNightMode(ThemePrefs.resolveNightMode(this))
    }
}
