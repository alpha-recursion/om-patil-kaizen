package com.ompatil.cityexplorar;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import java.util.HashSet;
import java.util.Set;

// App blocking during focus, the gentle kind: when an app on your list
// comes to the front while a focus runs, the focus screen (GuardActivity) goes over it with Back to
// focus / Open anyway. It only looks at which app is in front, never at what's on screen.
// Turned on once in Settings → Accessibility, or over adb:
//   adb shell settings put secure enabled_accessibility_services com.ompatil.cityexplorar/com.ompatil.cityexplorar.FocusGuard
//   adb shell settings put secure accessibility_enabled 1
public class FocusGuard extends AccessibilityService {

    static SharedPreferences p(Context c) {
        return c.getSharedPreferences("focusguard", Context.MODE_PRIVATE);
    }

    // The page says until when a focus runs (0: none; null: unchanged) and which apps to keep away
    // (null: unchanged).
    static void set(Context c, Long until, Set<String> blocked) {
        SharedPreferences.Editor e = p(c).edit();
        if (until != null) e.putLong("until", until);
        if (until != null && until == 0) e.remove("allowed"); // "Open anyway" lasts for one focus
        if (blocked != null) e.putStringSet("blocked", blocked);
        e.apply();
    }

    static Set<String> blocked(Context c) {
        return new HashSet<>(p(c).getStringSet("blocked", new HashSet<>()));
    }

    static boolean enabled(Context c) {
        String on = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        return on != null && on.contains(c.getPackageName() + "/" + FocusGuard.class.getName());
    }

    // "Open anyway": that app is let through for the rest of this focus, and the page is told.
    static void allow(Context c, String pkg) {
        Set<String> allowed = new HashSet<>(p(c).getStringSet("allowed", new HashSet<>()));
        allowed.add(pkg);
        Set<String> escapes = new HashSet<>(p(c).getStringSet("escapes", new HashSet<>()));
        escapes.add(System.currentTimeMillis() + "|" + pkg);
        p(c).edit().putStringSet("allowed", allowed).putStringSet("escapes", escapes).apply();
    }

    // Opened-anyway apps since the page last asked: ["time|package", ...].
    static Set<String> takeEscapes(Context c) {
        Set<String> out = new HashSet<>(p(c).getStringSet("escapes", new HashSet<>()));
        p(c).edit().remove("escapes").apply();
        return out;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent e) {
        if (e.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED || e.getPackageName() == null) return;
        String pkg = e.getPackageName().toString();
        long until = p(this).getLong("until", 0);
        if (until <= System.currentTimeMillis()) return;
        if (!p(this).getStringSet("blocked", new HashSet<>()).contains(pkg)) return;
        if (p(this).getStringSet("allowed", new HashSet<>()).contains(pkg)) return;
        startActivity(new Intent(this, GuardActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("pkg", pkg)
            .putExtra("until", until));
    }

    @Override
    public void onInterrupt() {}
}
