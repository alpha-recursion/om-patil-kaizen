package com.ompatil.cityexplorar;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;

// The focus timer's phone side: an exact alarm at the end of each period, so
// time's up rings with the screen off or Kaizen frozen, and Do Not Disturb during focus. Each alarm
// posts one notification that goes away by itself; there is no service and nothing stays up.
// Do Not Disturb needs "Do Not Disturb access", granted once over adb:
//   adb shell cmd notification allow_dnd com.ompatil.cityexplorar
final class Focus {

    static final String CHANNEL = "focus";
    static final String QUIET = "focus-quiet"; // for our own alarm sounds (AlarmSound.java): it only buzzes
    static final int NOTE_ID = 5;
    static final String END = "com.ompatil.cityexplorar.FOCUS_END";
    static final int MAX_ALARMS = 2; // this period's end and, when it starts by itself, the next one's
    private static final long NOTE_LASTS = 10 * 60_000L;
    private static final long[] BUZZ = { 0, 300, 150, 300, 150, 600 };

    private Focus() {}

    private static SharedPreferences p(Context c) {
        return c.getSharedPreferences("focus", Context.MODE_PRIVATE);
    }

    // ---------- alarms ----------
    // One alarm per period end (at, title, text); dndOff: put Do Not Disturb back when it rings.
    static void schedule(Context c, int slot, long at, String title, String text, boolean dndOff) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        Intent i = new Intent(c, FocusReceiver.class).setAction(END)
            .putExtra("title", title).putExtra("text", text).putExtra("dndOff", dndOff);
        PendingIntent pi = PendingIntent.getBroadcast(c, 40 + slot, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, null), pi); // USE_EXACT_ALARM
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    static void cancelAlarms(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        for (int slot = 0; slot < MAX_ALARMS; slot++) {
            Intent i = new Intent(c, FocusReceiver.class).setAction(END);
            PendingIntent pi = PendingIntent.getBroadcast(c, 40 + slot, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_NO_CREATE);
            if (pi != null) { am.cancel(pi); pi.cancel(); }
        }
    }

    // ---------- time's up ----------
    // The chosen sound: one of AlarmSound.KINDS, or "phone" (the phone's notification sound).
    static void setSound(Context c, String kind, float volume, int repeats) {
        p(c).edit().putString("alarm", kind).putFloat("alarmVol", volume).putInt("alarmRepeat", repeats).apply();
    }

    // done (may be null) runs once the sound has finished.
    static void ring(Context c, String title, String text, boolean dndOff, Runnable done) {
        if (dndOff) dnd(c, false); // first, so the notification isn't silenced
        String kind = p(c).getString("alarm", "fanfare");
        boolean own = !"phone".equals(kind);
        channel(c);
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("open", "focus");
        PendingIntent tap = PendingIntent.getActivity(c, 50, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, own ? QUIET : CHANNEL)
            .setSmallIcon(R.drawable.ic_focus)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setTimeoutAfter(NOTE_LASTS)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVibrate(BUZZ)
            .setCategory(NotificationCompat.CATEGORY_ALARM);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(NOTE_ID, b.build());
        if (own) AlarmSound.play(c, kind, p(c).getFloat("alarmVol", 0.8f), p(c).getInt("alarmRepeat", 2), done);
        else if (done != null) done.run();
    }

    static void clearNote(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel(NOTE_ID);
    }

    private static void channel(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Focus timer", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).build());
        ch.enableVibration(true);
        ch.setVibrationPattern(BUZZ);
        nm.createNotificationChannel(ch);
        NotificationChannel quiet = new NotificationChannel(QUIET, "Focus timer (app's own sound)", NotificationManager.IMPORTANCE_HIGH);
        quiet.setSound(null, null);
        quiet.enableVibration(true);
        quiet.setVibrationPattern(BUZZ);
        nm.createNotificationChannel(quiet);
    }

    // ---------- Do Not Disturb ----------
    static boolean dndAllowed(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        return nm != null && nm.isNotificationPolicyAccessGranted();
    }

    // On: only if it was off, and remembered, so off puts back only what we turned on (and not if
    // you changed it yourself meanwhile).
    static void dnd(Context c, boolean on) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || !nm.isNotificationPolicyAccessGranted()) return;
        int now = nm.getCurrentInterruptionFilter();
        if (on) {
            if (now != NotificationManager.INTERRUPTION_FILTER_ALL) return;
            nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY);
            p(c).edit().putBoolean("dndOurs", true).apply();
        } else if (p(c).getBoolean("dndOurs", false)) {
            if (now == NotificationManager.INTERRUPTION_FILTER_PRIORITY) nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL);
            p(c).edit().putBoolean("dndOurs", false).apply();
        }
    }
}
