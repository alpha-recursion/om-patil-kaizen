package com.ompatil.cityexplorar;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;

// Reading the phone's step counter chip (StepStore keeps what is read). The chip counts every step
// in hardware all the time, so nothing has to listen in between and no notification has to stay
// up: a quiet alarm every 15 minutes (WalkGoal.schedule) and opening Kaizen read it once, and while
// Kaizen is open it is read live, every few seconds. A reading only says the total since the phone
// started; StepStore turns it into the steps since the last one.
final class StepReader {

    private static final int LIVE_US = 3_000_000; // the chip may hold steps this long while open
    private static final long WAIT_MS = 4000; // for the chip's answer to a one-off read
    private static SensorEventListener live;

    private StepReader() {}

    static boolean available(Context c) {
        return counter(c) != null;
    }

    private static Sensor counter(Context c) {
        SensorManager sm = c.getSystemService(SensorManager.class);
        return sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
    }

    static boolean granted(Context c) {
        return Build.VERSION.SDK_INT < 29
            || ContextCompat.checkSelfPermission(c, Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED;
    }

    // Counting is on: turned on in the Health tab and allowed.
    static boolean counting(Context c) {
        return StepStore.enabled(c) && granted(c) && available(c);
    }

    // Read the chip once; done runs after (also when there's no answer within a few seconds).
    // Turning the chip's reporting on makes it report its current count at once.
    static void read(Context c, Runnable done) {
        SensorManager sm = c.getSystemService(SensorManager.class);
        Sensor s = counter(c);
        if (sm == null || s == null || !counting(c)) {
            done.run();
            return;
        }
        Handler h = new Handler(Looper.getMainLooper());
        boolean[] over = { false };
        SensorEventListener l = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent e) {
                if (over[0]) return;
                over[0] = true;
                sm.unregisterListener(this);
                took(c, e.values[0]);
                done.run();
            }

            @Override
            public void onAccuracyChanged(Sensor sensor, int accuracy) {}
        };
        h.postDelayed(() -> {
            if (over[0]) return;
            over[0] = true;
            sm.unregisterListener(l);
            done.run();
        }, WAIT_MS);
        sm.registerListener(l, s, SensorManager.SENSOR_DELAY_NORMAL, 0, h);
    }

    private static void took(Context c, float raw) {
        StepStore.add(c, raw);
        StepsPlugin p = StepsPlugin.instance;
        if (p != null) p.onSteps(StepStore.today(c));
    }

    // Kaizen open (live: steps every few seconds) or closed (back to the 15-minute reads).
    static void setLive(Context c, boolean on) {
        SensorManager sm = c.getSystemService(SensorManager.class);
        Sensor s = counter(c);
        if (sm == null || s == null) return;
        if (live != null) sm.unregisterListener(live);
        live = null;
        if (!on || !counting(c)) return;
        Context app = c.getApplicationContext();
        live = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent e) {
                took(app, e.values[0]);
            }

            @Override
            public void onAccuracyChanged(Sensor sensor, int accuracy) {}
        };
        sm.registerListener(live, s, SensorManager.SENSOR_DELAY_NORMAL, LIVE_US);
    }
}
