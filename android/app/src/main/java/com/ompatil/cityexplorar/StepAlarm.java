package com.ompatil.cityexplorar;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// The quiet 15-minute alarm: reads the step counter (StepReader) and sets the next one.
public class StepAlarm extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        PendingResult r = goAsync(); // the chip answers within a few seconds
        StepReader.read(c, () -> {
            if (StepReader.counting(c)) WalkGoal.schedule(c); // counting off: the alarms stop too
            r.finish();
        });
    }
}
