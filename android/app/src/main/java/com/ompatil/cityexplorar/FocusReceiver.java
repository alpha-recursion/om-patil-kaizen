package com.ompatil.cityexplorar;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// A focus period's end alarm (Focus.java): time's up, with the screen off or Kaizen frozen.
public class FocusReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (!Focus.END.equals(i.getAction())) return;
        PendingResult r = goAsync(); // kept alive while the alarm sound plays (a few seconds)
        Focus.ring(c, i.getStringExtra("title"), i.getStringExtra("text"), i.getBooleanExtra("dndOff", false), r::finish);
    }
}
