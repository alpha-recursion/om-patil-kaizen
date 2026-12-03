package com.ompatil.cityexplorar;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

// A trip recorded by itself. Motion.java starts this when the phone feels a vehicle or a bike; the
// app may be closed, so the readings go straight to a file here, and the app turns the file into a
// ride only when you mark it (src/detected.js). The notification shows only during the trip. A trip
// that never reaches vehicle speed was a false start and is deleted; otherwise it ends after five
// minutes without vehicle-speed movement, so walking away after parking ends it too. Setting off
// again within JOIN carries on in the same file, so a stop doesn't cut the ride in two; that is
// also how a trip picks up again after Android kills and restarts the service.
public class AutoRide extends Service implements LocationListener {

    private static final long MIN = 60000;
    private static final long FALSE_START = 4 * MIN, STILL_END = 5 * MIN, MAX_TRIP = 6 * 60 * MIN, JOIN = 30 * MIN;
    private static final float VEHICLE = 2.5f, TOO_FAST = 60; // m/s: faster than a walk; a jump, not a ride
    private static final float WORST_FIX = 50, STRETCH = 100, KEEP_EVERY = 10; // metres
    private static final long KEEP_IDLE = 20000;
    private static final int NOTE = 3;
    static final String ACTION_STOP = "com.ompatil.cityexplorar.AUTO_STOP";

    static volatile File active = null; // the trip being written

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable check = this::check;
    private LocationManager lm;
    private PowerManager.WakeLock awake;
    private long startedAt, lastMove;
    private boolean moved;
    private Location stretch, kept; // where the current stretch began; the last reading written

    static boolean allowed(Context c) {
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    // Called from Motion: a recording you started yourself, or a trip already on, wins.
    static void begin(Context c) {
        if (active != null || RideService.running) return;
        if (!allowed(c)) {
            Motion.write(c, "trip not recorded: needs Allow all the time");
            return;
        }
        try {
            ContextCompat.startForegroundService(c, new Intent(c, AutoRide.class));
        } catch (RuntimeException e) {
            Motion.write(c, "trip not recorded: " + e.getClass().getSimpleName());
        }
    }

    private static File dir(Context c) { return new File(c.getFilesDir(), "trips"); }

    // Trips waiting to be marked, and the one going on now (active).
    static List<File> all(Context c) {
        List<File> list = new ArrayList<>();
        File[] all = dir(c).listFiles();
        if (all != null) for (File f : all) list.add(f);
        return list;
    }

    static void stop(Context c) {
        if (active != null) c.startService(new Intent(c, AutoRide.class).setAction(ACTION_STOP));
    }

    static void delete(Context c, String id) {
        if (id.matches("\\d+")) new File(dir(c), id).delete();
    }

    // The trip on now or ended within JOIN, or null: the one a ride or a new trip carries on.
    static File recent(Context c) {
        if (active != null) return active;
        File[] all = dir(c).listFiles();
        File last = null;
        if (all != null) for (File f : all) if (last == null || f.lastModified() > last.lastModified()) last = f;
        return last != null && System.currentTimeMillis() - last.lastModified() < JOIN ? last : null;
    }

    // Your own Record takes over: the trip so far is handed to it and its file goes.
    static String take(Context c) {
        File f = recent(c);
        if (active != null) c.stopService(new Intent(c, AutoRide.class));
        if (f == null) return "";
        String fixes = "";
        try {
            fixes = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
        } catch (IOException ignored) {
        }
        f.delete();
        Motion.write(c, "trip handed to your recording");
        return fixes;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            end(moved);
            return START_NOT_STICKY;
        }
        if (active != null) return START_STICKY;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            nm.createNotificationChannel(new NotificationChannel("ride", "Ride", NotificationManager.IMPORTANCE_LOW));
        }
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
        try {
            ServiceCompat.startForeground(this, NOTE, note(), type);
            lm = getSystemService(LocationManager.class);
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, Looper.getMainLooper());
        } catch (RuntimeException e) { // no GPS allowed: not from the background, or the permission went
            Motion.write(this, "trip not recorded: " + e.getClass().getSimpleName());
            stopSelf();
            return START_NOT_STICKY;
        }
        dir(this).mkdirs();
        File going = recent(this);
        moved = going != null; // carrying on a trip that already moved: never a false start
        active = moved ? going : new File(dir(this), String.valueOf(System.currentTimeMillis()));
        startedAt = lastMove = SystemClock.elapsedRealtime();
        // Indoors no reading comes to wake the phone, so the end checks need it kept awake.
        PowerManager pm = getSystemService(PowerManager.class);
        awake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lma:autoride");
        awake.acquire(MAX_TRIP);
        handler.postDelayed(check, 30000);
        Motion.write(this, moved ? "trip carried on" : "trip started");
        return START_STICKY; // killed by Android: restarted, and carries on (above)
    }

    private Notification note() {
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int f = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent stop = PendingIntent.getService(this, 3, new Intent(this, AutoRide.class).setAction(ACTION_STOP), f);
        return new NotificationCompat.Builder(this, "ride")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("Recording this trip")
            .setContentText("It stops by itself. Mark it on Home afterwards")
            .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .addAction(0, "Stop", stop)
            .build();
    }

    private void check() {
        long now = SystemClock.elapsedRealtime();
        if (!moved && now - startedAt > FALSE_START) end(false);
        else if (now - lastMove > STILL_END || now - startedAt > MAX_TRIP) end(moved);
        else handler.postDelayed(check, 30000);
    }

    @Override
    public void onLocationChanged(Location l) {
        if (active == null || l.getAccuracy() > WORST_FIX) return;
        if (stretch == null) stretch = l;
        float gone = stretch.distanceTo(l), secs = (l.getTime() - stretch.getTime()) / 1000f;
        if (gone >= STRETCH) {
            float v = secs > 0 ? gone / secs : 0;
            if (v >= VEHICLE && v < TOO_FAST) {
                moved = true;
                lastMove = SystemClock.elapsedRealtime();
            }
            stretch = l;
        }
        if (kept != null && kept.distanceTo(l) < KEEP_EVERY && l.getTime() - kept.getTime() < KEEP_IDLE) return;
        float dt = kept == null ? 0 : (l.getTime() - kept.getTime()) / 1000f;
        float speed = l.hasSpeed() ? l.getSpeed() : dt > 0 ? kept.distanceTo(l) / dt : 0;
        String line = String.format(Locale.ROOT, "%d,%.6f,%.6f,%.0f,%.1f,%.0f\n", l.getTime(), l.getLatitude(), l.getLongitude(), l.getAccuracy(), speed, l.hasBearing() ? l.getBearing() : -1f);
        kept = l;
        try {
            Files.write(active.toPath(), line.getBytes(StandardCharsets.UTF_8), StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException ignored) {
        }
    }

    // Older Android calls these and crashes without them.
    @Override public void onProviderEnabled(String provider) {}
    @Override public void onProviderDisabled(String provider) {}
    @Override public void onStatusChanged(String provider, int status, android.os.Bundle extras) {}

    private void end(boolean keep) {
        File f = active;
        active = null;
        if (f != null && !keep) f.delete();
        Motion.write(this, keep ? "trip saved" : "trip dropped: never reached vehicle speed");
        stopSelf();
    }

    @Override
    public void onDestroy() {
        active = null;
        handler.removeCallbacks(check);
        if (lm != null) lm.removeUpdates(this);
        if (awake != null && awake.isHeld()) awake.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
