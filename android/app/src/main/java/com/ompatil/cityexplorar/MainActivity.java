package com.ompatil.cityexplorar;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Display;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RidePlugin.class); // GPS in the background, screen on, buzz: src/native.js
        registerPlugin(StepsPlugin.class); // all-day steps and the walking goal: src/fitness.js
        registerPlugin(FocusPlugin.class); // the focus timer's end alarms and Do Not Disturb: src/focus/native.js
        registerPlugin(WidgetPlugin.class); // the month widget on the home screen: src/widget.js
        super.onCreate(savedInstanceState);
        screenRate(this, false);
        edgeToEdge();
        // Back closes what's on top in the page (window.__back in src/main.js); with nothing left the
        // app steps aside rather than closing, so a recording carries on.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript("window.__back?.()", (handled) -> {
                    if (!"true".equals(handled)) moveTaskToBack(true);
                });
            }
        });
    }

    // The status bar stays hidden everywhere; a swipe down brings it back for a moment. Android can
    // bring it back after another window, so it's hidden again whenever the app gets the screen.
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.statusBars());
    }

    // The map runs under the camera hole and the gesture bar, which stays see-through.
    // The page keeps its controls clear of them with env(safe-area-inset-*). The keyboard no longer
    // shrinks the window by itself, so the WebView is lifted above it here.
    private void edgeToEdge() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (android.os.Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        getWindow().setAttributes(lp);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(false);
        View web = getBridge().getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(web, (v, insets) -> {
            int ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            ViewGroup.MarginLayoutParams m = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            if (m.bottomMargin != ime) {
                m.bottomMargin = ime;
                v.setLayoutParams(m);
            }
            return ViewCompat.onApplyWindowInsets(v, insets); // the WebView turns them into env(safe-area-inset-*)
        });
    }

    // The map draws at most 60 frames a second (30 while riding), so on a 120 Hz screen it asks for
    // the 60 Hz mode: the display and the WebView's compositor would otherwise do twice the work for
    // the same pictures. The other pages (Home, Health, Focus, Me) ask for the fastest mode, so
    // scrolling and dragging stay smooth (src/native.js screenRate). Same resolution either way;
    // Android may still overrule it (battery saver etc.).
    static void screenRate(Activity a, boolean fast) {
        Display display = a.getWindowManager().getDefaultDisplay();
        Display.Mode now = display.getMode();
        Display.Mode best = null;
        for (Display.Mode m : display.getSupportedModes()) {
            if (m.getPhysicalWidth() != now.getPhysicalWidth() || m.getPhysicalHeight() != now.getPhysicalHeight()) continue;
            if (m.getRefreshRate() < 59f) continue; // never below 60: 30 fps must still divide evenly
            if (best == null || (fast ? m.getRefreshRate() > best.getRefreshRate() : m.getRefreshRate() < best.getRefreshRate())) best = m;
        }
        if (best == null) return;
        WindowManager.LayoutParams lp = a.getWindow().getAttributes();
        lp.preferredDisplayModeId = best.getModeId();
        a.getWindow().setAttributes(lp);
    }
}
