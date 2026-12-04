package com.ompatil.cityexplorar;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import org.json.JSONArray;
import org.json.JSONObject;

/** Native notification state and a durable action journal for a suspended WebView. */
public class FocusNotification extends BroadcastReceiver {
    static final int ID = 6;
    static final String CHANNEL = "focus-sound";
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("focus-notification", 0); }
    private static JSONObject read(Context c, String key) {
        try { return new JSONObject(prefs(c).getString(key, "{}")); }
        catch (Exception e) { return new JSONObject(); }
    }
    static synchronized JSONArray actions(Context c) {
        try { return new JSONArray(prefs(c).getString("actions", "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }
    static synchronized boolean pending(Context c) { return actions(c).length() > 0; }
    static synchronized boolean matchesPlayback(Context c, long until) {
        JSONObject s = read(c, "state");
        return s.optBoolean("started") && s.optLong("until") == until && until > System.currentTimeMillis();
    }
    static synchronized void acknowledge(Context c, long through) {
        JSONArray rest = new JSONArray(), list = actions(c);
        for (int n = 0; n < list.length(); n++) {
            JSONObject a = list.optJSONObject(n);
            if (a != null && a.optLong("id") > through) rest.put(a);
        }
        prefs(c).edit().putString("actions", rest.toString()).commit();
    }
    static synchronized void update(Context c, JSONObject state) {
        if (pending(c)) return; // never overwrite an unconsumed notification action
        JSONObject previous = read(c, "state");
        if (state.optBoolean("started") && state.optLong("until") == 0 && state.optString("sessionId").equals(previous.optString("sessionId"))) {
            try {
                long pausedAt = previous.optLong("until") > 0 ? previous.optLong("until") - state.optLong("left") : previous.optLong("pausedAt", System.currentTimeMillis());
                state.put("pausedAt", pausedAt);
            } catch (org.json.JSONException ignored) {}
        }
        prefs(c).edit().putString("state", state.toString()).apply();
        JSONArray mix = state.optJSONArray("volumes");
        if (mix != null) {
            float[] levels = new float[9];
            for (int n = 0; n < levels.length; n++) levels[n] = (float) mix.optDouble(n, 0);
            rememberVolumes(c, levels);
        }
        refresh(c);
    }
    static synchronized void clearAlarmPlanIfFinished(Context c) {
        JSONObject state = read(c, "state");
        if (!state.optBoolean("started") || state.optBoolean("flow")) rememberAlarms(c, new JSONArray());
    }
    static synchronized void rememberAlarms(Context c, JSONArray alarms) {
        prefs(c).edit().putString("alarms", alarms.toString()).apply();
    }
    static synchronized void rememberVolumes(Context c, float[] volumes) {
        JSONArray list = new JSONArray();
        for (float v : volumes) list.put(Float.valueOf(!Float.isNaN(v) && !Float.isInfinite(v) ? Math.max(0, Math.min(1, v)) : 0));
        prefs(c).edit().putString("volumes", list.toString()).apply();
    }
    private static float[] volumes(Context c) {
        float[] v = new float[9];
        try {
            JSONArray list = new JSONArray(prefs(c).getString("volumes", "[]"));
            for (int n = 0; n < v.length; n++) v[n] = (float) list.optDouble(n, 0);
        } catch (Exception ignored) {}
        return v;
    }
    static synchronized void refresh(Context c) {
        JSONObject s = read(c, "state");
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (!s.optBoolean("started") || (s.optLong("until") > 0 && s.optLong("until") <= System.currentTimeMillis())) {
            nm.cancel(ID);
            return;
        }
        nm.notify(ID, build(c));
    }
    static synchronized Notification build(Context c) {
        JSONObject s = read(c, "state");
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Focus companion", NotificationManager.IMPORTANCE_LOW);
            channel.setSound(null, null);
            c.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("open", "focus");
        PendingIntent tap = PendingIntent.getActivity(c, 61, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        boolean running = s.optLong("until") > 0;
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_focus).setContentTitle(s.optString("title", "Focus"))
            .setContentText(status(s)).setContentIntent(tap).setOngoing(running)
            .setSilent(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS).setPriority(NotificationCompat.PRIORITY_LOW)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(layout(c, s)); // compact only: no taller expanded view
        if (running) b.setTimeoutAfter(Math.max(1, s.optLong("until") - System.currentTimeMillis()));
        return b.build();
    }
    private static String status(JSONObject s) {
        if (s.optLong("until") == 0) return "Paused";
        return s.optBoolean("muted") && audible(s) ? "Muted" : s.optString("soundLabel", "Quiet focus");
    }
    // Something to mute: the mix the page sent has a sound turned up.
    private static boolean audible(JSONObject s) {
        JSONArray mix = s.optJSONArray("volumes");
        for (int n = 0; mix != null && n < mix.length(); n++) if (mix.optDouble(n, 0) > 0) return true;
        return false;
    }
    // The cassette's label colour per mode, as on the focus screen (src/focus/tab.js TAPE).
    private static int labelColour(String mode) {
        return "short".equals(mode) ? 0xFF2B2B2B : "long".equals(mode) ? 0xFF26406E : 0xFFDC0010;
    }
    private static RemoteViews layout(Context c, JSONObject s) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.focus_notification);
        v.setTextViewText(R.id.focus_note_title, s.optString("title", "Focus"));
        v.setTextViewText(R.id.focus_note_status, status(s));
        long until = s.optLong("until"), full = s.optLong("full", 1500000);
        long left = until > 0 ? Math.max(0, until - System.currentTimeMillis()) : s.optLong("left", full);
        long display = s.optBoolean("flow") ? Math.max(0, full - left) : left;
        boolean live = until > 0 && (s.optBoolean("flow") || Build.VERSION.SDK_INT >= 24);
        v.setInt(R.id.focus_note_label, "setColorFilter", labelColour(s.optString("mode", "focus")));
        v.setViewVisibility(R.id.focus_note_reels, until > 0 ? View.VISIBLE : View.GONE); // the reels turn only while running
        v.setViewVisibility(R.id.focus_note_reels_still, until > 0 ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.focus_note_clock, live ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.focus_note_time, live ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.focus_note_time, String.format(java.util.Locale.getDefault(), "%d:%02d", (display + 999) / 60000, ((display + 999) / 1000) % 60));
        if (until > 0 && !live) v.setTextViewText(R.id.focus_note_time, android.text.format.DateFormat.getTimeFormat(c).format(new java.util.Date(until)));
        if (live) {
            long base = SystemClock.elapsedRealtime() + (s.optBoolean("flow") ? -display : left);
            v.setChronometer(R.id.focus_note_clock, base, null, true);
            if (Build.VERSION.SDK_INT >= 24) v.setChronometerCountDown(R.id.focus_note_clock, !s.optBoolean("flow"));
        }
        boolean mute = s.optBoolean("muted");
        v.setViewVisibility(R.id.focus_note_mute, audible(s) ? View.VISIBLE : View.GONE);
        v.setImageViewResource(R.id.focus_note_mute, mute ? R.drawable.ic_sound_off : R.drawable.ic_sound_on);
        v.setContentDescription(R.id.focus_note_mute, mute ? "Unmute" : "Mute");
        v.setOnClickPendingIntent(R.id.focus_note_mute, action(c, s, mute ? "unmute" : "mute"));
        v.setImageViewResource(R.id.focus_note_toggle, until > 0 ? R.drawable.ic_note_pause : R.drawable.ic_note_play);
        v.setContentDescription(R.id.focus_note_toggle, until > 0 ? "Pause" : "Resume");
        v.setOnClickPendingIntent(R.id.focus_note_toggle, action(c, s, until > 0 ? "pause" : "resume"));
        v.setOnClickPendingIntent(R.id.focus_note_end, action(c, s, "end"));
        return v;
    }
    private static PendingIntent action(Context c, JSONObject s, String action) {
        Intent i = new Intent(c, FocusNotification.class).setAction(action)
            .setData(Uri.parse("kaizen://focus/" + s.optString("sessionId") + "/" + action))
            .putExtra("sessionId", s.optString("sessionId"));
        return PendingIntent.getBroadcast(c, 70, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    private static void playMix(Context c, JSONObject s) {
        if (s.optBoolean("muted")) return;
        float[] v = volumes(c);
        boolean audible = false;
        for (float volume : v) audible |= volume > 0;
        if (audible) FocusSound.start(c, v, s.optLong("until"), s.optString("title"));
    }
    @Override public void onReceive(Context c, Intent i) { act(c, i); }
    private static synchronized void act(Context c, Intent i) {
        JSONObject s = read(c, "state");
        String type = i.getAction();
        long now = System.currentTimeMillis(), until = s.optLong("until");
        if (!s.optBoolean("started") || !s.optString("sessionId").equals(i.getStringExtra("sessionId"))) return;
        if (until > 0 && until <= now) { refresh(c); return; }
        boolean mute = "mute".equals(type);
        if (!("pause".equals(type) && until > 0 || "resume".equals(type) && until == 0 || "end".equals(type) || mute || "unmute".equals(type))) return;
        try {
            if (mute || "unmute".equals(type)) {
                s.put("muted", mute);
            } else if ("pause".equals(type)) {
                s.put("left", until - now).put("until", 0).put("pausedAt", now);
            } else if ("resume".equals(type)) {
                s.put("until", now + s.optLong("left"));
            } else s.put("started", false).put("until", 0);
            JSONArray list = actions(c);
            long id = prefs(c).getLong("sequence", 0) + 1;
            String source = prefs(c).getString("source", null);
            if (source == null) source = java.util.UUID.randomUUID().toString();
            list.put(new JSONObject().put("id", id).put("source", source).put("type", type).put("at", now).put("sessionId", s.optString("sessionId")));
            prefs(c).edit().putString("state", s.toString()).putString("actions", list.toString()).putLong("sequence", id).putString("source", source).commit();
            if (mute || "unmute".equals(type)) {
                if (mute) FocusSound.stop(c);
                else if (until > 0) playMix(c, s);
                refresh(c);
                return;
            }
            Focus.cancelAlarms(c);
            Focus.clearNote(c);
            boolean running = "resume".equals(type);
            Focus.dnd(c, running && s.optBoolean("dnd"));
            FocusGuard.set(c, running && s.optBoolean("guard") ? s.optLong("until") : 0L, null);
            if (running) {
                JSONArray alarms = new JSONArray(prefs(c).getString("alarms", "[]"));
                long delay = now - s.optLong("pausedAt", now);
                for (int n = 0; n < alarms.length(); n++) {
                    JSONObject a = alarms.getJSONObject(n);
                    a.put("at", a.getLong("at") + delay);
                    Focus.schedule(c, n, a.getLong("at"), a.optString("title"), a.optString("text"), a.optBoolean("dndOff"));
                }
                rememberAlarms(c, alarms);
                playMix(c, s);
            } else FocusSound.stop(c);
            refresh(c);
        } catch (org.json.JSONException e) { android.util.Log.e("FocusNotification", "Invalid session", e); }
    }
}
