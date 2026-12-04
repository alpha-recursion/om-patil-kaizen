package com.ompatil.cityexplorar;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;

// The page hands the month widgets the month's good days, and turns the lock screen card on and off
// (src/widget.js, MonthWidget).
@CapacitorPlugin(name = "Widget")
public class WidgetPlugin extends Plugin {

    @PluginMethod
    public void month(PluginCall call) {
        try {
            MonthWidget.save(getContext(), call.getString("ym", ""), ints(call.getArray("good", new JSArray())), ints(call.getArray("prevGood", new JSArray())),
                call.getString("start", ""), ints(call.getArray("yearGood", new JSArray())));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void lock(PluginCall call) {
        MonthWidget.setLock(getContext(), call.getBoolean("on", false));
        lockState(call);
    }

    @PluginMethod
    public void lockState(PluginCall call) {
        JSObject o = new JSObject();
        o.put("on", MonthWidget.lockOn(getContext()));
        call.resolve(o);
    }

    private static int[] ints(JSArray a) throws JSONException {
        int[] out = new int[a.length()];
        for (int i = 0; i < out.length; i++) out[i] = a.getInt(i);
        return out;
    }
}
