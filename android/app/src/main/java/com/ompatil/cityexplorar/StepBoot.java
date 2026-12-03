package com.ompatil.cityexplorar;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// After the phone restarts or the app is updated, the 15-minute step reads start
// again by themselves, if counting is on: alarms don't outlive a restart. The chip starts again from
// zero after a restart; StepStore tells.
public class StepBoot extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        Motion.start(c);
        if (!StepReader.counting(c)) return;
        WalkGoal.schedule(c);
        PendingResult r = goAsync();
        StepReader.read(c, r::finish);
    }
}
