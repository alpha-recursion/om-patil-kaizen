package com.ompatil.cityexplorar;

import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.widget.Chronometer;
import android.widget.TextView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class FocusNotificationTest {
    private Context c;
    private long end;
    @Before public void setup() throws Exception {
        c = InstrumentationRegistry.getInstrumentation().getTargetContext();
        org.junit.Assume.assumeTrue("Run with -PisolatedNotificationTest", c.getPackageName().endsWith(".notificationtest"));
        c.getSharedPreferences("focus-notification", 0).edit().clear().commit();
        end = System.currentTimeMillis() + 25 * 60000;
        FocusNotification.update(c, state());
    }
    private JSONObject state() throws Exception {
        return new JSONObject().put("sessionId", "test-session").put("started", true).put("until", end)
            .put("full", 25 * 60000).put("left", 25 * 60000).put("mode", "focus")
            .put("title", "Deep work").put("soundLabel", "Rain");
    }
    private JSONObject saved() throws Exception {
        return new JSONObject(c.getSharedPreferences("focus-notification", 0).getString("state", "{}"));
    }
    private void action(String type, String session) {
        new FocusNotification().onReceive(c, new Intent(c, FocusNotification.class).setAction(type).putExtra("sessionId", session));
    }
    @After public void cleanup() {
        if (c == null || !c.getPackageName().endsWith(".notificationtest")) return;
        FocusSound.stop(c);
        Focus.cancelAlarms(c);
        c.getSystemService(android.app.NotificationManager.class).cancel(FocusNotification.ID);
        c.getSharedPreferences("focus-notification", 0).edit().clear().commit();
    }
    @Test public void nativeActionsSurviveSuspendedPage() throws Exception {
        action("pause", "test-session");
        long remaining = saved().getLong("left");
        assertEquals(0, saved().getLong("until"));
        assertTrue(remaining > 24 * 60000);
        FocusNotification.update(c, state()); // a stale JS call cannot overwrite the pause
        assertEquals(0, saved().getLong("until"));
        action("pause", "test-session"); // duplicate button tap
        assertEquals(1, FocusNotification.actions(c).length());
        action("resume", "test-session");
        assertTrue(Math.abs(saved().getLong("until") - System.currentTimeMillis() - remaining) < 1000);
        action("end", "old-session");
        assertTrue(saved().getBoolean("started"));
        action("end", "test-session");
        assertFalse(saved().getBoolean("started"));
        JSONArray journal = FocusNotification.actions(c);
        assertEquals(3, journal.length());
        FocusNotification.acknowledge(c, journal.getJSONObject(1).getLong("id"));
        assertEquals(1, FocusNotification.actions(c).length());
        FocusNotification.acknowledge(c, journal.getJSONObject(2).getLong("id"));
        assertFalse(FocusNotification.pending(c));
    }
    @Test public void expiredNotificationCannotControlNextPeriod() throws Exception {
        FocusNotification.update(c, state().put("until", System.currentTimeMillis() - 1));
        action("pause", "test-session");
        assertEquals(0, FocusNotification.actions(c).length());
    }
    @Test public void playbackRejectsStaleStartsAfterPauseAndEnd() throws Exception {
        assertTrue(FocusNotification.matchesPlayback(c, end));
        action("pause", "test-session");
        assertFalse(FocusNotification.matchesPlayback(c, end));
        action("resume", "test-session");
        long resumed = saved().getLong("until");
        assertTrue(FocusNotification.matchesPlayback(c, resumed));
        action("end", "test-session");
        assertFalse(FocusNotification.matchesPlayback(c, resumed));
    }
    @Test public void pausedPageSyncPreservesResumeAlarmPlan() throws Exception {
        JSONArray alarms = new JSONArray().put(new JSONObject().put("at", end).put("title", "Focus done").put("text", "Break time").put("dndOff", true));
        FocusNotification.rememberAlarms(c, alarms);
        action("pause", "test-session");
        long pausedAt = saved().getLong("pausedAt");
        long left = saved().getLong("left");
        FocusNotification.acknowledge(c, FocusNotification.actions(c).getJSONObject(0).getLong("id"));
        FocusNotification.update(c, state().put("until", 0).put("left", left));
        FocusNotification.clearAlarmPlanIfFinished(c);
        assertEquals(pausedAt, saved().getLong("pausedAt"));
        action("resume", "test-session");
        JSONArray shifted = new JSONArray(c.getSharedPreferences("focus-notification", 0).getString("alarms", "[]"));
        assertEquals(1, shifted.length());
        assertEquals(saved().getLong("until"), shifted.getJSONObject(0).getLong("at"));
    }
    @Test public void renderLayoutsInLightDarkAndLargeType() throws Exception {
        for (boolean dark : new boolean[]{false, true}) {
            for (boolean large : new boolean[]{false, true}) {
                Configuration cfg = new Configuration(c.getResources().getConfiguration());
                cfg.uiMode = (cfg.uiMode & ~Configuration.UI_MODE_NIGHT_MASK) | (dark ? Configuration.UI_MODE_NIGHT_YES : Configuration.UI_MODE_NIGHT_NO);
                cfg.fontScale = large ? 1.3f : 1f;
                Context themed = c.createConfigurationContext(cfg);
                Notification note = FocusNotification.build(themed);
                for (boolean expanded : new boolean[]{false, true}) {
                    String name = (dark ? "dark" : "light") + (large ? "-large" : "") + (expanded ? "-expanded" : "-compact");
                    render(themed, expanded ? note.bigContentView : note.contentView, name, expanded, !large);
                }
            }
        }
        action("pause", "test-session");
        render(c, FocusNotification.build(c).bigContentView, "paused-expanded", true, true);
    }
    private void render(Context ctx, android.widget.RemoteViews remote, String name, boolean expanded, boolean standard) throws Exception {
        final Throwable[] failure = new Throwable[1];
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            try {
                View view = remote.apply(ctx, null);
                float density = ctx.getResources().getDisplayMetrics().density;
                int width = Math.round(320 * density);
                view.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                view.layout(0, 0, width, view.getMeasuredHeight());
                assertTrue(view.getMeasuredHeight() > 0);
                // Android's decorated template includes the system header around our content.
                assertTrue(name + " exceeds notification height", view.getMeasuredHeight() / density < (expanded ? 252 : standard ? 72 : 96));
                assertEquals("Deep work", ((TextView)view.findViewById(R.id.focus_note_title)).getText().toString());
                if (expanded) {
                    assertTrue(view.findViewById(R.id.focus_note_toggle).hasOnClickListeners());
                    assertTrue(view.findViewById(R.id.focus_note_end).hasOnClickListeners());
                }
                Bitmap bitmap = Bitmap.createBitmap(width, view.getMeasuredHeight(), Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bitmap);
                boolean dark = (ctx.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
                canvas.drawColor(dark ? 0xff302e2b : 0xfff1ede7);
                view.draw(canvas);
                java.io.File directory = new java.io.File(c.getExternalFilesDir(null), "notification-previews");
                directory.mkdirs();
                try (java.io.FileOutputStream out = new java.io.FileOutputStream(new java.io.File(directory, name + ".png"))) { bitmap.compress(Bitmap.CompressFormat.PNG, 100, out); }
            } catch (Throwable t) { failure[0] = t; }
        });
        if (failure[0] != null) throw new AssertionError(name, failure[0]);
    }
}
