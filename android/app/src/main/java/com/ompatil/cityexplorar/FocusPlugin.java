package com.ompatil.cityexplorar;

import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;
import org.json.JSONObject;

// The focus timer for the page (src/focus/native.js): the end alarms, the time's-up notification
// and Do Not Disturb. See Focus.java.
@CapacitorPlugin(name = "Focus")
public class FocusPlugin extends Plugin {

    // alarms: [{ at, title, text, dndOff }], at most Focus.MAX_ALARMS; replaces the ones set before.
    // sound: { kind, volume, repeat }, the time's-up sound.
    @PluginMethod
    public void schedule(PluginCall call) {
        if (FocusNotification.pending(getContext())) { call.resolve(); return; }
        Context c = getContext();
        JSObject sound = call.getObject("sound");
        if (sound != null) Focus.setSound(c, sound.optString("kind", "bell"), (float) sound.optDouble("volume", 0.8), sound.optInt("repeat", 2));
        Focus.cancelAlarms(c);
        JSArray list = call.getArray("alarms", new JSArray());
        FocusNotification.rememberAlarms(c, list);
        try {
            for (int i = 0; i < Math.min(list.length(), Focus.MAX_ALARMS); i++) {
                JSONObject a = list.getJSONObject(i);
                Focus.schedule(c, i, a.getLong("at"), a.optString("title"), a.optString("text"), a.optBoolean("dndOff"));
            }
        } catch (JSONException e) {
            call.reject("bad alarms");
            return;
        }
        call.resolve();
    }

    // Paused, reset or finished in the app: no alarms, and the time's-up notification gone.
    @PluginMethod
    public void cancel(PluginCall call) {
        if (FocusNotification.pending(getContext())) { call.resolve(); return; }
        FocusNotification.clearAlarmPlanIfFinished(getContext());
        Focus.cancelAlarms(getContext());
        Focus.clearNote(getContext());
        call.resolve();
    }

    // Plays a time's-up sound once, to choose one.
    @PluginMethod
    public void alarmPreview(PluginCall call) {
        String kind = call.getString("kind", "bell");
        if ("phone".equals(kind)) {
            android.media.Ringtone r = android.media.RingtoneManager.getRingtone(getContext(), android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION));
            if (r != null) r.play();
        } else AlarmSound.play(getContext(), kind, call.getFloat("volume", 0.8f), 1, null);
        call.resolve();
    }

    @PluginMethod
    public void clearNote(PluginCall call) {
        Focus.clearNote(getContext());
        call.resolve();
    }

    @PluginMethod
    public void dnd(PluginCall call) {
        if (FocusNotification.pending(getContext())) { call.resolve(dndStatus()); return; }
        Focus.dnd(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve(dndStatus());
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(dndStatus());
    }

    // The system page to allow Do Not Disturb access by hand (instead of adb).
    @PluginMethod
    public void openDndSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    // ---------- app blocking (FocusGuard) ----------
    // until: when the running focus ends (0: none); blocked: the packages to keep away (optional).
    @PluginMethod
    public void setGuard(PluginCall call) {
        if (FocusNotification.pending(getContext())) { call.resolve(guardStatus()); return; }
        java.util.Set<String> blocked = null;
        JSArray list = call.getArray("blocked");
        if (list != null) {
            blocked = new java.util.HashSet<>();
            for (int i = 0; i < list.length(); i++) blocked.add(list.optString(i));
        }
        FocusGuard.set(getContext(), call.hasOption("until") ? call.getLong("until", 0L) : null, blocked);
        call.resolve(guardStatus());
    }

    @PluginMethod
    public void guard(PluginCall call) {
        call.resolve(guardStatus());
    }

    // The apps on the phone's home screen, to pick from: [{ pkg, label }], by name.
    @PluginMethod
    public void apps(PluginCall call) {
        android.content.pm.PackageManager pm = getContext().getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        java.util.List<android.content.pm.ResolveInfo> found = pm.queryIntentActivities(main, 0);
        java.util.TreeMap<String, String> byName = new java.util.TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (android.content.pm.ResolveInfo r : found) {
            String pkg = r.activityInfo.packageName;
            if (pkg.equals(getContext().getPackageName())) continue;
            byName.put(r.loadLabel(pm).toString() + "\u0000" + pkg, pkg);
        }
        JSArray out = new JSArray();
        for (java.util.Map.Entry<String, String> e : byName.entrySet()) {
            JSObject o = new JSObject();
            o.put("pkg", e.getValue());
            o.put("label", e.getKey().substring(0, e.getKey().indexOf('\u0000')));
            out.put(o);
        }
        JSObject res = new JSObject();
        res.put("apps", out);
        call.resolve(res);
    }

    // Apps opened anyway since last asked: { escapes: [{ at, pkg }] }.
    @PluginMethod
    public void takeEscapes(PluginCall call) {
        JSArray out = new JSArray();
        for (String s : FocusGuard.takeEscapes(getContext())) {
            int bar = s.indexOf('|');
            JSObject o = new JSObject();
            o.put("at", Long.parseLong(s.substring(0, bar)));
            o.put("pkg", s.substring(bar + 1));
            out.put(o);
        }
        JSObject res = new JSObject();
        res.put("escapes", out);
        call.resolve(res);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        getContext().startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }

    private JSObject guardStatus() {
        JSObject o = new JSObject();
        o.put("enabled", FocusGuard.enabled(getContext()));
        JSArray b = new JSArray();
        for (String pkg : FocusGuard.blocked(getContext())) b.put(pkg);
        o.put("blocked", b);
        return o;
    }

    // ---------- sounds with the screen locked (FocusSound) ----------
    // volumes: six numbers (rain, waves, wind, fire, brown, chimes); until: the focus's end.
    @PluginMethod
    public void soundStart(PluginCall call) {
        if (FocusNotification.pending(getContext())) { call.resolve(); return; }
        JSArray v = call.getArray("volumes", new JSArray());
        float[] vol = new float[9];
        for (int i = 0; i < 9; i++) vol[i] = (float) v.optDouble(i, 0);
        FocusNotification.rememberVolumes(getContext(), vol);
        FocusSound.start(getContext(), vol, call.getLong("until", 0L), call.getString("title"));
        call.resolve();
    }

    @PluginMethod
    public void soundStop(PluginCall call) {
        if (FocusNotification.pending(getContext())) { call.resolve(); return; }
        if (Boolean.TRUE.equals(call.getBoolean("clear", false))) FocusNotification.rememberVolumes(getContext(), new float[9]);
        FocusSound.stop(getContext());
        call.resolve();
    }

    @PluginMethod public void notificationState(PluginCall call) {
        JSObject state = call.getObject("state");
        if (state != null) FocusNotification.update(getContext(), state);
        call.resolve();
    }

    @PluginMethod public void notificationActions(PluginCall call) {
        JSObject result = new JSObject();
        result.put("actions", FocusNotification.actions(getContext()));
        call.resolve(result);
    }

    @PluginMethod public void acknowledgeNotificationActions(PluginCall call) {
        // Not call.getLong: a small number from the page arrives as an Integer, which it ignores.
        FocusNotification.acknowledge(getContext(), call.getData().optLong("through", 0));
        call.resolve();
    }

    private JSObject dndStatus() {
        JSObject o = new JSObject();
        o.put("dndAllowed", Focus.dndAllowed(getContext()));
        return o;
    }
}
