package com.ompatil.cityexplorar;

import android.Manifest;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import com.google.android.gms.location.ActivityRecognition;
import com.google.android.gms.location.ActivityTransition;
import com.google.android.gms.location.ActivityTransitionEvent;
import com.google.android.gms.location.ActivityTransitionRequest;
import com.google.android.gms.location.ActivityTransitionResult;
import com.google.android.gms.location.DetectedActivity;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;

// What the phone thinks you're doing, written to a small log with the battery level and the time.
// Feeling a vehicle or a bike starts a trip recording itself (AutoRide.java). The phone reports a
// motorbike as a vehicle, so a car or bus starts one too: you mark each trip on Home.
public class Motion extends BroadcastReceiver {
    private static final String PREFS = "motion", ON = "on";
    private static final int MAX_BYTES = 64 * 1024;

    static boolean on(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ON, true);
    }

    static void set(Context c, boolean on) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ON, on).apply();
        if (on) {
            start(c);
        } else {
            ActivityRecognition.getClient(c).removeActivityTransitionUpdates(pending(c));
            write(c, "off");
        }
    }

    // Asked again at each app start, restart and update: the request doesn't outlive those.
    static void start(Context c) {
        if (!on(c) || ContextCompat.checkSelfPermission(c, Manifest.permission.ACTIVITY_RECOGNITION) != PackageManager.PERMISSION_GRANTED) return;
        List<ActivityTransition> list = new ArrayList<>();
        for (int type : new int[] { DetectedActivity.IN_VEHICLE, DetectedActivity.ON_BICYCLE, DetectedActivity.WALKING, DetectedActivity.STILL }) {
            for (int edge : new int[] { ActivityTransition.ACTIVITY_TRANSITION_ENTER, ActivityTransition.ACTIVITY_TRANSITION_EXIT }) {
                list.add(new ActivityTransition.Builder().setActivityType(type).setActivityTransition(edge).build());
            }
        }
        ActivityRecognition.getClient(c).requestActivityTransitionUpdates(new ActivityTransitionRequest(list), pending(c))
            .addOnSuccessListener((v) -> { if (!log(c).exists()) write(c, "started"); })
            .addOnFailureListener((e) -> write(c, "failed " + e.getMessage()));
    }

    private static PendingIntent pending(Context c) {
        int mutable = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0; // Play services adds the result to it
        return PendingIntent.getBroadcast(c, 0, new Intent(c, Motion.class), PendingIntent.FLAG_UPDATE_CURRENT | mutable);
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        if (!ActivityTransitionResult.hasResult(intent)) return;
        ActivityTransitionResult result = ActivityTransitionResult.extractResult(intent);
        if (result == null) return;
        long now = System.currentTimeMillis(), bootNanos = SystemClock.elapsedRealtimeNanos();
        for (ActivityTransitionEvent e : result.getTransitionEvents()) {
            long at = now - (bootNanos - e.getElapsedRealTimeNanos()) / 1000000;
            boolean enter = e.getTransitionType() == ActivityTransition.ACTIVITY_TRANSITION_ENTER;
            write(c, at, name(e.getActivityType()) + (enter ? " start" : " end"));
            if (enter && (e.getActivityType() == DetectedActivity.IN_VEHICLE || e.getActivityType() == DetectedActivity.ON_BICYCLE)) AutoRide.begin(c);
        }
    }

    private static String name(int type) {
        switch (type) {
            case DetectedActivity.IN_VEHICLE: return "vehicle";
            case DetectedActivity.ON_BICYCLE: return "bicycle";
            case DetectedActivity.WALKING: return "walking";
            case DetectedActivity.STILL: return "still";
            default: return "other";
        }
    }

    private static File log(Context c) { return new File(c.getFilesDir(), "motion-log.txt"); }

    static void write(Context c, String what) { write(c, System.currentTimeMillis(), what); }

    private static synchronized void write(Context c, long at, String what) {
        BatteryManager bm = c.getSystemService(BatteryManager.class);
        int battery = bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        File f = log(c);
        try {
            if (f.length() > MAX_BYTES) f.delete(); // weeks of events: start again rather than grow
            Files.write(f.toPath(), (at + "\t" + what + "\t" + battery + "\n").getBytes(StandardCharsets.UTF_8), StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException ignored) {
        }
    }

    static String read(Context c) {
        try {
            return log(c).exists() ? new String(Files.readAllBytes(log(c).toPath()), StandardCharsets.UTF_8) : "";
        } catch (IOException e) {
            return "";
        }
    }

    static void clear(Context c) { log(c).delete(); }
}
