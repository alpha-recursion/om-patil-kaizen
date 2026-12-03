package com.ompatil.cityexplorar;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

// Phone features for riding (see src/native.js): the position, a fix every second (network fixes
// only stand in while there has been no GPS fix for 5 s: indoors, at start), which keeps coming in
// the background while RideService runs; keeping the screen on; the refresh rate; sharing a file;
// and touch buzzes.
@CapacitorPlugin(
    name = "Ride",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" }),
        @Permission(alias = "background", strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION })
    }
)
public class RidePlugin extends Plugin {

    static RidePlugin instance; // RideService hands the notification's taps to the running plugin
    private LocationManager lm;
    private long lastGps = 0;

    private final LocationListener listener = new LocationListener() {
        @Override
        public void onLocationChanged(Location l) {
            long now = SystemClock.elapsedRealtime();
            boolean gps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
            if (gps) lastGps = now;
            else if (now - lastGps < 5000) return;
            onLocation(l);
        }

        // Older Android calls these and crashes without them.
        @Override public void onProviderEnabled(String provider) {}
        @Override public void onProviderDisabled(String provider) {}
        @Override public void onStatusChanged(String provider, int status, android.os.Bundle extras) {}
    };

    @Override
    public void load() {
        instance = this;
    }

    // ---------- position ----------

    @PluginMethod
    public void startLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            // Android 13+ also asks to show the recording notification; the ride works either way.
            String[] ask = Build.VERSION.SDK_INT >= 33 ? new String[] { "location", "notifications" } : new String[] { "location" };
            requestPermissionForAliases(ask, call, "permissionsAnswered");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void permissionsAnswered(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Location permission denied", "DENIED");
            return;
        }
        begin(call);
    }

    private void begin(PluginCall call) {
        lm = getContext().getSystemService(LocationManager.class);
        try {
            lm.removeUpdates(listener);
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, listener, Looper.getMainLooper());
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 2000, 0, listener, Looper.getMainLooper());
            }
            // A recent fix gets the map to you before the first new one arrives.
            Location last = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            if (last != null && System.currentTimeMillis() - last.getTime() < 30000) listener.onLocationChanged(last);
        } catch (SecurityException e) {
            call.reject("Location permission denied", "DENIED");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void stopLocation(PluginCall call) {
        if (lm != null) lm.removeUpdates(listener);
        call.resolve();
    }

    void onLocation(Location l) {
        JSObject o = new JSObject();
        o.put("lat", l.getLatitude());
        o.put("lon", l.getLongitude());
        o.put("accuracy", (double) l.getAccuracy());
        if (l.hasSpeed()) o.put("speed", (double) l.getSpeed());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && l.hasSpeedAccuracy()) o.put("speedAcc", (double) l.getSpeedAccuracyMetersPerSecond());
        if (l.hasBearing()) o.put("heading", (double) l.getBearing()); // degrees clockwise from north
        o.put("provider", l.getProvider());
        if (RideService.stepTotal >= 0) o.put("steps", RideService.stepTotal);
        // When the reading was taken (ms since 1970): with the app in the background its page is
        // frozen and readings reach it in a burst when it opens again, long after they were taken.
        o.put("time", l.getTime());
        notifyListeners("position", o);
    }

    // ---------- recording: the service, its notification and buttons ----------

    @PluginMethod
    public void rideState(PluginCall call) {
        RideService.state = call.getString("state", "off");
        RideService.text = call.getString("text", "Following your ride");
        RideService.kind = call.getString("kind", "ride");
        RideService.held = Boolean.TRUE.equals(call.getBoolean("held", false));
        boolean on = !"off".equals(RideService.state);
        if (on && AutoRide.active != null) getContext().stopService(new Intent(getContext(), AutoRide.class)); // yours replaces it
        Intent service = new Intent(getContext(), RideService.class);
        if (on && !RideService.running) {
            try {
                ContextCompat.startForegroundService(getContext(), service);
                RideService.running = true;
            } catch (RuntimeException e) {} // allowed only with the app on screen: tried again at the next update
        } else if (!on && RideService.running) {
            // Stopped before it has started, Android crashes the app: it then stops itself.
            if (RideService.started) getContext().stopService(service);
            RideService.running = false;
            RideService.takeLive(getContext()); // the ride is over: its own copy isn't needed
        } else {
            RideService.refresh(getContext());
        }
        call.resolve();
    }

    void onRideAction(String action) {
        JSObject o = new JSObject();
        o.put("action", action);
        o.put("time", System.currentTimeMillis()); // the tap reaches a frozen page only when it opens
        notifyListeners("rideAction", o);
    }

    // ---------- trips recorded by themselves (AutoRide) ----------

    @PluginMethod
    public void autoTrips(PluginCall call) {
        JSArray trips = new JSArray();
        for (File f : AutoRide.all(getContext())) {
            try {
                JSObject t = new JSObject();
                t.put("id", f.getName());
                t.put("live", f.equals(AutoRide.active));
                t.put("fixes", new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
                trips.put(t);
            } catch (IOException ignored) {
            }
        }
        JSObject o = new JSObject();
        o.put("trips", trips);
        o.put("background", AutoRide.allowed(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void deleteAutoTrip(PluginCall call) {
        String id = call.getString("id", "");
        if (AutoRide.active != null && AutoRide.active.getName().equals(id)) AutoRide.stop(getContext());
        AutoRide.delete(getContext(), id);
        call.resolve();
    }

    // Your own Record starting: the trip on now (or ended within half an hour) becomes its start.
    @PluginMethod
    public void takeAutoTrip(PluginCall call) {
        JSObject o = new JSObject();
        o.put("fixes", AutoRide.take(getContext()));
        call.resolve(o);
    }

    // Readings RideService wrote itself while recording (files/live), for a ride the app was closed
    // during: { fixes (time,lat,lon,accuracy,speed,bearing lines, and P,time / F,time for the
    // notification's Pause and Finish), on: still recording }. Read once.
    @PluginMethod
    public void liveRide(PluginCall call) {
        JSObject o = new JSObject();
        o.put("fixes", Boolean.TRUE.equals(call.getBoolean("snapshot", false)) || RideService.running
            ? RideService.readLive(getContext()) : RideService.takeLive(getContext()));
        o.put("on", RideService.running);
        call.resolve(o);
    }

    // Android's page for "Allow all the time": only you can choose it.
    @PluginMethod
    public void askBackground(PluginCall call) {
        requestPermissionForAlias("background", call, "backgroundAnswered");
    }

    @PermissionCallback
    private void backgroundAnswered(PluginCall call) {
        call.resolve();
    }

    // ---------- screen, share, buzz ----------

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    // fast: the screen's fastest refresh (pages), else 60 Hz (the map): MainActivity.screenRate.
    @PluginMethod
    public void screenRate(PluginCall call) {
        boolean fast = Boolean.TRUE.equals(call.getBoolean("fast", false));
        getActivity().runOnUiThread(() -> MainActivity.screenRate(getActivity(), fast));
        call.resolve();
    }

    // A file the page made (a backup), handed to the phone's share sheet: save it to Drive, send it
    // to yourself. The WebView has no share of its own. Written to the cache, shared through the
    // app's FileProvider.
    @PluginMethod
    public void shareFile(PluginCall call) {
        String name = call.getString("name", "kaizen.json").replaceAll("[^A-Za-z0-9._-]", "_");
        String text = call.getString("text", "");
        try {
            File f = new File(getContext().getCacheDir(), name);
            Files.write(f.toPath(), text.getBytes(StandardCharsets.UTF_8));
            android.net.Uri uri = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType(call.getString("mime", "application/json"))
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, call.getString("title", name)));
            call.resolve();
        } catch (IOException | IllegalArgumentException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void vibrate(PluginCall call) {
        int ms = call.getInt("ms", 60);
        Vibrator v;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) getContext().getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            v = vm == null ? null : vm.getDefaultVibrator();
        } else {
            v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
        }
        // A named feel, as short pulses of set strength: a tick, a firmer click, done (two beats),
        // no (one long one). The phone's own tick and click effects can't be felt on the 9R, and
        // Android files those under "touch feedback", which the phone's settings can switch off;
        // these are sent as media instead: they are this app's own, and play regardless.
        String kind = call.getString("kind");
        if (v != null && v.hasVibrator() && kind != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            VibrationEffect e = "tick".equals(kind) ? VibrationEffect.createOneShot(14, 150)
                : "done".equals(kind) ? VibrationEffect.createWaveform(new long[] { 0, 20, 90, 30 }, new int[] { 0, 200, 0, 255 }, -1)
                : "no".equals(kind) ? VibrationEffect.createOneShot(60, 255)
                : VibrationEffect.createOneShot(22, 255);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) v.vibrate(e, android.os.VibrationAttributes.createForUsage(android.os.VibrationAttributes.USAGE_MEDIA));
            else v.vibrate(e);
        } else if (v != null && v.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(ms);
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (lm != null) lm.removeUpdates(listener);
        // A recording carries on without the app (RideService writes the readings itself).
        boolean recording = "recording".equals(RideService.state) || "paused".equals(RideService.state);
        if (!recording) getContext().stopService(new Intent(getContext(), RideService.class));
        if (instance == this) instance = null;
    }
}
