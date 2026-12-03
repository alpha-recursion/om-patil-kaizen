package com.ompatil.cityexplorar;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.util.Locale;

// Runs only during a recorded ride or walk (RidePlugin.rideState): being a
// foreground service with a notification is what lets the position (RidePlugin) keep coming with
// the screen off or another app in front. While recording, the notification shows how it is going,
// with Pause/Resume and Finish, which are handed to the app (RidePlugin "rideAction").
// While recording it also writes each reading to files/live itself: when the app is closed (swiped
// away) the recording carries on here, and the app reads the file back when it opens again
// (RidePlugin.liveRide). With the app gone, Pause and Finish are written there too.
public class RideService extends Service {

    private static final String CHANNEL = "ride";
    static final String ACTION_PAUSE = "com.ompatil.cityexplorar.PAUSE";
    static final String ACTION_FINISH = "com.ompatil.cityexplorar.FINISH";
    // What the notification shows; set by the app (RidePlugin.rideState).
    static String state = "off"; // off | recording | paused
    static String text = "Following your ride";
    static String kind = "ride"; // ride | walk
    static boolean held = false; // paused by hand (not just standing still): nothing is written
    static boolean running = false, started = false; // asked to run; has come up as a foreground service
    static long stepTotal = -1; // the step counter chip's running total, sent with each reading; -1: none

    private LocationManager lm;
    private long keptAt = 0;
    private final LocationListener gps = new LocationListener() {
        @Override
        public void onLocationChanged(Location l) {
            if (!("recording".equals(state) || "paused".equals(state) && !held) || l.getAccuracy() > 50 || l.getTime() - keptAt < 2000) return;
            keptAt = l.getTime();
            float speed = l.hasSpeed() ? l.getSpeed() : -1;
            append(RideService.this, String.format(Locale.ROOT, "%d,%.6f,%.6f,%.0f,%.1f,%.0f%n", l.getTime(), l.getLatitude(), l.getLongitude(), l.getAccuracy(), speed, l.hasBearing() ? l.getBearing() : -1f));
        }
        @Override public void onProviderEnabled(String provider) {}
        @Override public void onProviderDisabled(String provider) {}
        @Override public void onStatusChanged(String provider, int status, android.os.Bundle extras) {}
    };

    private static File live(Context c) { return new File(c.getFilesDir(), "live"); }

    private static synchronized void append(Context c, String line) {
        try {
            Files.write(live(c).toPath(), line.getBytes(StandardCharsets.UTF_8), StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException ignored) {
        }
    }

    // The readings written so far, and the file emptied.
    static synchronized String takeLive(Context c) {
        String rows = readLive(c);
        live(c).delete();
        return rows;
    }

    static synchronized String readLive(Context c) {
        File f = live(c);
        try {
            return f.exists() ? new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : "";
        } catch (IOException e) {
            return "";
        }
    }

    private final SensorEventListener steps = new SensorEventListener() {
        @Override public void onSensorChanged(SensorEvent e) { stepTotal = (long) e.values[0]; }
        @Override public void onAccuracyChanged(Sensor s, int accuracy) {}
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_PAUSE.equals(action) || ACTION_FINISH.equals(action)) {
            RidePlugin p = RidePlugin.instance;
            boolean pause = ACTION_PAUSE.equals(action);
            if (p != null) {
                p.onRideAction(pause ? "pause" : "finish");
            } else { // the app is closed: noted for when it opens
                append(this, (pause ? "P," : "F,") + System.currentTimeMillis() + "\n");
                if (pause) {
                    held = !held;
                    state = held ? "paused" : "recording";
                    refresh(this);
                } else {
                    state = "off";
                    stopSelf();
                }
            }
            return START_NOT_STICKY;
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Ride", NotificationManager.IMPORTANCE_LOW));
        }
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
        try {
            ServiceCompat.startForeground(this, 1, build(this), type);
        } catch (RuntimeException e) { // Android allows location only from an app on screen
            stopSelf();
            return START_NOT_STICKY;
        }
        started = true;
        if ("off".equals(state)) { // turned off again before it got here
            stopSelf();
            return START_NOT_STICKY;
        }

        if (lm == null) {
            lm = getSystemService(LocationManager.class);
            try {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, gps, Looper.getMainLooper());
            } catch (SecurityException ignored) {
            }
        }

        SensorManager sm = getSystemService(SensorManager.class);
        Sensor counter = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        if (counter != null && StepReader.granted(this)) {
            sm.unregisterListener(steps);
            sm.registerListener(steps, counter, SensorManager.SENSOR_DELAY_NORMAL);
        }
        return START_NOT_STICKY;
    }

    // The notification for the current state: Pause/Resume and Finish while a ride is recorded.
    static Notification build(Context c) {
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE);
        boolean isWalk = "walk".equals(kind);
        String title;
        if ("recording".equals(state)) title = isWalk ? "Recording your walk" : "Recording your ride";
        else if ("paused".equals(state)) title = isWalk ? "Walk paused" : "Ride paused";
        else title = "Kaizen";
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(tap)
            .setOnlyAlertOnce(true)
            .setOngoing(true);
        if ("recording".equals(state) || "paused".equals(state)) {
            int f = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pause = PendingIntent.getService(c, 1, new Intent(c, RideService.class).setAction(ACTION_PAUSE), f);
            PendingIntent finish = PendingIntent.getService(c, 2, new Intent(c, RideService.class).setAction(ACTION_FINISH), f);
            b.addAction(0, "paused".equals(state) ? "Resume" : "Pause", pause);
            b.addAction(0, "Finish", finish);
        }
        return b.build();
    }

    // Show the app's latest ride state in the notification, if the service is running.
    static void refresh(Context c) {
        if (!running) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(1, build(c));
    }

    @Override
    public void onDestroy() {
        running = started = false;
        stepTotal = -1;
        if (lm != null) lm.removeUpdates(gps);
        SensorManager sm = getSystemService(SensorManager.class);
        if (sm != null) sm.unregisterListener(steps);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
