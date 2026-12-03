package com.ompatil.cityexplorar;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.util.Locale;

// The daily walking goal: one notification with a happy buzz when today's recorded walks reach it.
// Also the quiet 15-minute alarm that reads the step counter (StepAlarm, StepReader) with Kaizen
// closed. There are no walking reminders.
final class WalkGoal {

    private static final String CHANNEL = "goal";
    private static final int NOTE_ID = 4;
    private static final long CHECK_EVERY = 15 * 60_000L;
    private static final long[] BUZZ = { 0, 60, 80, 90, 80, 140, 80, 260 }; // a rising triple

    private WalkGoal() {}

    // The app's recorded walks came to km today. Reaching the goal: once a day.
    static void onWalked(Context c, double km) {
        String today = StepStore.day(System.currentTimeMillis());
        if (km < StepStore.goalKm(c) || today.equals(StepStore.prefs(c).getString("goalDay", ""))) return;
        StepStore.prefs(c).edit().putString("goalDay", today).apply();
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel g = new NotificationChannel(CHANNEL, "Goal reached", NotificationManager.IMPORTANCE_HIGH);
            g.setSound(null, null);
            g.enableVibration(true);
            g.setVibrationPattern(BUZZ);
            nm.createNotificationChannel(g);
        }
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("open", "today");
        PendingIntent tap = PendingIntent.getActivity(c, 10 + NOTE_ID, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        nm.notify(NOTE_ID, new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_walk)
            .setContentTitle(String.format(Locale.ROOT, "Goal done · %.2f km today", km))
            .setContentText("Nicely walked; see you tomorrow.")
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVibrate(BUZZ)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .build());
    }

    // The next step read, in about 15 minutes.
    static void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(c, 30, new Intent(c, StepAlarm.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + CHECK_EVERY, pi);
    }
}
