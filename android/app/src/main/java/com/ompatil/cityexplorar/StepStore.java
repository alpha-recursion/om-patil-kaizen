package com.ompatil.cityexplorar;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// Your steps, kept per hour of each day in files/steps.json (not the page's storage, which an
// app-data clear or a WebView reset can lose). The step counter chip counts steps since the phone
// started; each reading is turned into the steps taken since the one before and added to the hour
// it arrived in. A restart of the phone sets the chip back to zero, which is told apart by the
// time the phone started. Also the walking goal and stride the app set (shared preferences), so
// the notification can say how far is left without the page.
final class StepStore {

    private static final String FILE = "steps.json";
    private static final String PREFS = "fitness";
    private static final long MAX_STEP = 60000; // more in one reading is a glitch, not a walk

    private StepStore() {}

    private static JSONObject read(Context c) {
        File f = new File(c.getFilesDir(), FILE);
        if (!f.exists()) return new JSONObject();
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) all.write(buf, 0, n);
            return new JSONObject(new String(all.toByteArray(), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static void write(Context c, JSONObject o) {
        File tmp = new File(c.getFilesDir(), FILE + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(o.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return;
        }
        tmp.renameTo(new File(c.getFilesDir(), FILE)); // whole or not at all
    }

    // "2026-11-02" for a moment, in the phone's own time zone.
    static String day(long ms) {
        Calendar k = Calendar.getInstance();
        k.setTimeInMillis(ms);
        return String.format(Locale.ROOT, "%04d-%02d-%02d", k.get(Calendar.YEAR), k.get(Calendar.MONTH) + 1, k.get(Calendar.DAY_OF_MONTH));
    }

    // A reading of the chip (steps since the phone started). Returns the steps it added.
    static synchronized long add(Context c, float raw) {
        JSONObject o = read(c);
        long now = System.currentTimeMillis();
        long boot = now - SystemClock.elapsedRealtime();
        long count = (long) raw;
        long delta = 0;
        if (o.has("counter")) {
            long last = o.optLong("counter");
            boolean restarted = Math.abs(o.optLong("boot") - boot) > 60000 || count < last;
            delta = restarted ? count : count - last;
            if (delta < 0 || delta > MAX_STEP) delta = 0;
        } // the very first reading only sets where counting starts
        try {
            o.put("counter", count);
            o.put("boot", boot);
            if (delta > 0) {
                JSONObject days = o.optJSONObject("days");
                if (days == null) o.put("days", days = new JSONObject());
                String d = day(now);
                JSONArray hours = days.optJSONArray(d);
                if (hours == null) {
                    hours = new JSONArray();
                    for (int h = 0; h < 24; h++) hours.put(0);
                    days.put(d, hours);
                }
                int h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
                hours.put(h, hours.optLong(h) + delta);
            }
        } catch (JSONException e) {
            return 0;
        }
        write(c, o);
        return delta;
    }

    // Every day kept: { "2026-11-02": [24 hourly counts], ... }.
    static synchronized JSONObject days(Context c) {
        JSONObject d = read(c).optJSONObject("days");
        return d == null ? new JSONObject() : d;
    }

    static long today(Context c) {
        JSONArray hours = days(c).optJSONArray(day(System.currentTimeMillis()));
        long sum = 0;
        for (int h = 0; hours != null && h < hours.length(); h++) sum += hours.optLong(h);
        return sum;
    }

    // ---------- the goal and stride the app set ----------

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static double goalKm(Context c) {
        return prefs(c).getFloat("goalKm", 1f);
    }

    static double strideM(Context c) {
        return prefs(c).getFloat("strideM", 0.65f);
    }

    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled", false);
    }
}
