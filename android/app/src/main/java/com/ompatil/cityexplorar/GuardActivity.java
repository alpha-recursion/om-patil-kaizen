package com.ompatil.cityexplorar;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.Locale;

// The gentle block (FocusGuard): over a blocked app, "You're focusing · 18:42 left", with Back to
// focus (opens Kaizen's focus view) and Open anyway (that app is let through for this focus, and the
// focus report counts it). Plain views, no WebView, so it shows at once.
public class GuardActivity extends Activity {

    private final Handler tick = new Handler(Looper.getMainLooper());
    private TextView left;
    private long until;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        String pkg = getIntent().getStringExtra("pkg");
        until = getIntent().getLongExtra("until", 0);
        String app = pkg;
        try {
            PackageManager pm = getPackageManager();
            app = pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (Exception ignored) {}

        float dp = getResources().getDisplayMetrics().density;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding((int) (32 * dp), 0, (int) (32 * dp), 0);
        box.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0xFF0B1530, 0xFF23406E }));

        TextView title = text("You're focusing", 28, true);
        left = text("", 64, true);
        TextView sub = text(app + " can wait until the focus ends.", 16, false);
        sub.setAlpha(0.8f);
        Button back = button("Back to focus", true, dp);
        back.setOnClickListener(v -> {
            startActivity(new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("open", "focus"));
            finish();
        });
        String finalPkg = pkg;
        Button anyway = button("Open anyway", false, dp);
        anyway.setOnClickListener(v -> {
            FocusGuard.allow(this, finalPkg);
            Intent launch = getPackageManager().getLaunchIntentForPackage(finalPkg);
            if (launch != null) startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            finish();
        });
        box.addView(title);
        box.addView(left);
        box.addView(sub);
        box.addView(back);
        box.addView(anyway);
        setContentView(box);
        show();
    }

    private TextView text(String s, int sp, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(Color.WHITE);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        t.setPadding(0, 0, 0, 24);
        return t;
    }

    private Button button(String s, boolean main, float dp) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTextColor(main ? 0xFF10182C : Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(28 * dp);
        bg.setColor(main ? Color.WHITE : 0x33FFFFFF);
        b.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, (int) (52 * dp));
        lp.topMargin = (int) (12 * dp);
        b.setLayoutParams(lp);
        return b;
    }

    private void show() {
        long ms = until - System.currentTimeMillis();
        if (ms <= 0) {
            finish(); // the focus is over: let the app be
            return;
        }
        long s = (ms + 999) / 1000;
        left.setText(String.format(Locale.ROOT, "%02d:%02d", s / 60, s % 60));
        tick.postDelayed(this::show, 1000);
    }

    // Back (the system gesture) also means "back to focus", not into the blocked app.
    @Override
    public void onBackPressed() {
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("open", "focus"));
        finish();
    }

    @Override
    protected void onDestroy() {
        tick.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
