package com.ompatil.cityexplorar;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

// Your walking for the page (src/fitness.js): turning all-day step counting on (the activity
// permission, then the 15-minute reads, StepReader), the steps kept per hour (StepStore), the goal
// and stride, the battery setting that keeps the reads on time on a OnePlus, and new steps as they
// come in (live while Kaizen is open).
@CapacitorPlugin(
    name = "Steps",
    permissions = {
        @Permission(alias = "activity", strings = { Manifest.permission.ACTIVITY_RECOGNITION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class StepsPlugin extends Plugin {

    static StepsPlugin instance; // StepReader hands new steps to the running plugin
    private String openAsked; // what the notification asked to open, until the page takes it

    @Override
    public void load() {
        instance = this;
        Intent i = getActivity().getIntent();
        if (i != null) openAsked = i.getStringExtra("open");
        Context c = getContext();
        // The first version kept a "Today's walking" notification up (a step service): take it away.
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.cancel(2);
            if (android.os.Build.VERSION.SDK_INT >= 26) nm.deleteNotificationChannel("today");
        }
        start(c);
        Motion.start(c);
    }

    // The motion test (Motion.java), shown in Settings.
    @PluginMethod
    public void motionTest(PluginCall call) {
        JSObject o = new JSObject();
        o.put("on", Motion.on(getContext()));
        o.put("log", Motion.read(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void setMotionTest(PluginCall call) {
        Motion.set(getContext(), Boolean.TRUE.equals(call.getBoolean("on", true)));
        call.resolve();
    }

    // When the screen went off and on since `from` (ms), for guessing sleep (src/sleep.js):
    // { events: [[time, 1 on / 0 off], ...], allowed }. Needs Usage access (granted over adb).
    @PluginMethod
    public void screenEvents(PluginCall call) {
        JSObject o = new JSObject();
        com.getcapacitor.JSArray list = new com.getcapacitor.JSArray();
        android.app.usage.UsageStatsManager usm = getContext().getSystemService(android.app.usage.UsageStatsManager.class);
        long from = call.getLong("from", System.currentTimeMillis() - 8 * 86400000L);
        android.app.usage.UsageEvents events = usm == null ? null : usm.queryEvents(from, System.currentTimeMillis());
        android.app.usage.UsageEvents.Event e = new android.app.usage.UsageEvents.Event();
        while (events != null && events.hasNextEvent()) {
            events.getNextEvent(e);
            int type = e.getEventType();
            if (type != android.app.usage.UsageEvents.Event.SCREEN_INTERACTIVE && type != android.app.usage.UsageEvents.Event.SCREEN_NON_INTERACTIVE) continue;
            com.getcapacitor.JSArray ev = new com.getcapacitor.JSArray();
            ev.put(e.getTimeStamp());
            ev.put(type == android.app.usage.UsageEvents.Event.SCREEN_INTERACTIVE ? 1 : 0);
            list.put(ev);
        }
        o.put("events", list);
        o.put("allowed", list.length() > 0);
        call.resolve(o);
    }

    // Android's Usage access page, where only you can switch Kaizen on.
    @PluginMethod
    public void openUsageAccess(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).setData(Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
        } catch (RuntimeException e) { // some phones take no package: the whole list
            getContext().startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        call.resolve();
    }

    @PluginMethod
    public void clearMotionTest(PluginCall call) {
        Motion.clear(getContext());
        call.resolve();
    }

    // Counting on: the 15-minute checks keep coming (an alarm chain; restarted here in case it
    // broke), and a read now.
    private static void start(Context c) {
        if (!StepReader.counting(c)) return;
        WalkGoal.schedule(c);
        StepReader.read(c, () -> {});
    }

    private boolean granted() {
        return getPermissionState("activity") == PermissionState.GRANTED;
    }

    private JSObject status() {
        Context c = getContext();
        PowerManager pm = c.getSystemService(PowerManager.class);
        JSObject o = new JSObject();
        o.put("available", StepReader.available(c));
        o.put("permission", getPermissionState("activity").toString().toLowerCase());
        o.put("enabled", StepStore.enabled(c));
        o.put("running", StepReader.counting(c));
        o.put("battery", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        return o;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(status());
    }

    // Turn all-day counting on: ask for the activity permission (and notifications) if needed.
    @PluginMethod
    public void enable(PluginCall call) {
        if (!granted()) {
            requestPermissionForAliases(new String[] { "activity", "notifications" }, call, "enableAnswered");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void enableAnswered(PluginCall call) {
        if (!granted()) {
            call.resolve(status());
            return;
        }
        begin(call);
    }

    private void begin(PluginCall call) {
        StepStore.prefs(getContext()).edit().putBoolean("enabled", true).apply();
        start(getContext());
        StepReader.setLive(getContext(), true);
        call.resolve(status());
    }

    // { days: { "2026-11-02": [24 hourly counts], ... }, today }
    @PluginMethod
    public void history(PluginCall call) {
        JSObject o = new JSObject();
        try {
            o.put("days", JSObject.fromJSONObject(StepStore.days(getContext())));
        } catch (Exception e) {
            o.put("days", new JSObject());
        }
        o.put("today", StepStore.today(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void setGoal(PluginCall call) {
        Double goal = call.getDouble("goalKm"), stride = call.getDouble("strideM");
        android.content.SharedPreferences.Editor e = StepStore.prefs(getContext()).edit();
        if (goal != null && goal > 0) e.putFloat("goalKm", goal.floatValue());
        if (stride != null && stride > 0.3 && stride < 1.5) e.putFloat("strideM", stride.floatValue());
        e.apply();
        call.resolve();
    }

    // Today's recorded walks, in km: what the goal goes by.
    @PluginMethod
    public void setWalked(PluginCall call) {
        Double km = call.getDouble("km");
        if (km != null) WalkGoal.onWalked(getContext(), km);
        call.resolve();
    }

    // The app is in front (live counting) or not.
    @PluginMethod
    public void setLive(PluginCall call) {
        StepReader.setLive(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve();
    }

    // Android's own question: let Kaizen run without battery limits (allowed for an app installed
    // outside the Play Store; OnePlus otherwise stops background apps).
    @PluginMethod
    public void askBattery(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
        try {
            getActivity().startActivity(i);
        } catch (RuntimeException e) {
            getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        }
        call.resolve();
    }

    // The app's page in Settings (OnePlus keeps "Allow background activity" under Battery there).
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())));
        call.resolve();
    }

    // What the notification asked to open (once), e.g. "today".
    @PluginMethod
    public void takeOpen(PluginCall call) {
        JSObject o = new JSObject();
        o.put("open", openAsked);
        openAsked = null;
        call.resolve(o);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String what = intent.getStringExtra("open");
        if (what == null) return;
        JSObject o = new JSObject();
        o.put("open", what);
        notifyListeners("open", o);
    }

    void onSteps(long today) {
        JSObject o = new JSObject();
        o.put("today", today);
        o.put("time", System.currentTimeMillis());
        notifyListeners("steps", o);
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
    }
}
