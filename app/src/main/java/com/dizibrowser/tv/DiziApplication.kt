package com.dizibrowser.tv

import android.app.Application

class DiziApplication : Application() {

    companion object {
        const val REAL_PACKAGE_NAME = "com.dizibrowser.tv"
        const val SPOOFED_BROWSER_PACKAGE = "com.tcl.browser"

        @Volatile
        var spoofPackageNameForWebView: Boolean = false

        fun resolvePackageName(defaultPkg: String): String {
            if (!spoofPackageNameForWebView) return defaultPkg
            return try {
                val trace = Throwable().stackTrace
                for (el in trace) {
                    val cls = el.className
                    val method = el.methodName
                    if (cls.contains("PackageManager") ||
                        cls.contains("WebViewFactory") ||
                        cls.contains("FileProvider") ||
                        cls.contains("AppUpdater") ||
                        method == "getCurrentVersionCode" ||
                        method == "getCurrentVersionName"
                    ) {
                        return defaultPkg
                    }
                }
                for (el in trace) {
                    val cls = el.className
                    val method = el.methodName
                    if (cls == "com.dizibrowser.tv.DiziApplication" ||
                        cls == "com.dizibrowser.tv.DiziApplication\$Companion" ||
                        cls == "com.dizibrowser.tv.MainActivity" ||
                        cls == "android.content.ContextWrapper" ||
                        cls == "android.content.Context" ||
                        cls == "android.view.ContextThemeWrapper" ||
                        cls == "android.app.Activity" ||
                        cls == "java.lang.Thread"
                    ) {
                        continue
                    }
                    if (cls.contains("AwSettings") ||
                        method.contains("AllowListHeader") ||
                        cls.startsWith("WV.") ||
                        cls.startsWith("org.chromium.") ||
                        cls.startsWith("com.android.webview.") ||
                        cls.startsWith("com.google.android.webview.")
                    ) {
                        return SPOOFED_BROWSER_PACKAGE
                    }
                    if (cls.startsWith("android.app.") ||
                        cls.startsWith("android.os.") ||
                        cls.startsWith("android.view.") ||
                        cls.startsWith("android.content.") ||
                        cls.startsWith("androidx.") ||
                        cls.startsWith("com.dizibrowser.tv.")
                    ) {
                        return defaultPkg
                    }
                    return SPOOFED_BROWSER_PACKAGE
                }
                defaultPkg
            } catch (_: Exception) {
                defaultPkg
            }
        }
    }

    override fun getPackageName(): String {
        return resolvePackageName(super.getPackageName())
    }
}
