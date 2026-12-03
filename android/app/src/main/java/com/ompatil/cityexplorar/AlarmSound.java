package com.ompatil.cityexplorar;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;

// The time's-up sounds: FocusCat's fanfare (public/sounds/fanfare.wav), or one made in code: bell,
// birds, digital, wood, kitchen timer. Played on the alarm stream, the way a clock alarm rings, a set
// number of times.
final class AlarmSound {

    static final String[] KINDS = { "fanfare", "bell", "birds", "digital", "wood", "kitchen" };
    private static final int RATE = 22050;
    private static final double TAU = 2 * Math.PI;

    private AlarmSound() {}

    // On its own thread; done (may be null) runs when it has finished.
    static void play(Context c, String kind, float volume, int repeats, Runnable done) {
        new Thread(() -> {
            try {
                double[] one = "fanfare".equals(kind) ? wav(c, "fanfare") : make(kind);
                short[] all = new short[one.length * Math.max(1, repeats)];
                for (int i = 0; i < all.length; i++) all[i] = (short) Math.max(-32767, Math.min(32767, one[i % one.length] * volume * 26000));
                AudioTrack t = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(all.length * 2)
                    .build();
                t.write(all, 0, all.length);
                t.play();
                Thread.sleep(all.length * 1000L / RATE + 100);
                t.release();
            } catch (Exception ignored) {
            } finally {
                if (done != null) done.run();
            }
        }, "alarm-sound").start();
    }

    // A clip from the page's files (public/sounds): 16-bit mono at RATE after the 44-byte header, with
    // a little quiet after it.
    private static double[] wav(Context c, String name) throws java.io.IOException {
        try (java.io.InputStream in = c.getAssets().open("public/sounds/" + name + ".wav")) {
            byte[] b = in.readAllBytes();
            int n = Math.max(0, (b.length - 44) / 2);
            short[] pcm = new short[n];
            java.nio.ByteBuffer.wrap(b, 44, n * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm);
            double[] s = new double[n + RATE / 3];
            for (int i = 0; i < n; i++) s[i] = pcm[i] / 32768.0 * 1.25; // * 26000 below: back to full level
            return s;
        }
    }

    // One round of a sound, about 1.6 s with a little quiet at the end.
    private static double[] make(String kind) {
        double[] s = new double[(int) (RATE * 1.6)];
        switch (kind) {
            case "birds" -> { // three quick rising chirps, twice, the second higher
                for (int k = 0; k < 6; k++) {
                    double at = k * 0.16 + (k >= 3 ? 0.25 : 0), lift = k >= 3 ? 1.15 : 1;
                    tone(s, at, 0.11, 2800 * lift, 4400 * lift, 0.5, 0, true);
                }
            }
            case "digital" -> { // beep-beep-beep-beep
                for (int k = 0; k < 4; k++) tone(s, k * 0.2, 0.1, 2000, 2000, 0.35, 0, false);
            }
            case "wood" -> { // three knocks on a wood block
                for (int k = 0; k < 3; k++) {
                    tone(s, k * 0.26, 0.12, 760, 740, 0.9, 0.035, true);
                    tone(s, k * 0.26, 0.06, 1350, 1300, 0.35, 0.015, true);
                }
            }
            case "kitchen" -> { // a little hammer striking a bell, fast, for a second
                for (int k = 0; k < 25; k++) {
                    tone(s, k * 0.045, 0.2, 2600, 2600, 0.35, 0.05, true);
                    tone(s, k * 0.045, 0.1, 3900, 3900, 0.12, 0.03, true);
                }
            }
            default -> { // bell: two strikes, each a note with brighter, quicker overtones
                for (int k = 0; k < 2; k++) {
                    tone(s, k * 0.7, 0.9, 880, 880, 0.55, 0.45, true);
                    tone(s, k * 0.7, 0.5, 880 * 2.76, 880 * 2.76, 0.2, 0.15, true);
                    tone(s, k * 0.7, 0.3, 880 * 5.4, 880 * 5.4, 0.08, 0.07, true);
                }
            }
        }
        return s;
    }

    // Adds a tone from f0 to f1 Hz over len s at time at; decay: its fade time constant (0: held
    // with soft ends); sine: a sine, or a softened square for the digital beeps.
    private static void tone(double[] s, double at, double len, double f0, double f1, double amp, double decay, boolean sine) {
        int from = (int) (at * RATE), n = (int) (len * RATE);
        double phase = 0;
        for (int i = 0; i < n && from + i < s.length; i++) {
            double t = i / (double) RATE, k = i / (double) n;
            phase += TAU * (f0 + (f1 - f0) * k) / RATE;
            double env = Math.min(1, t / 0.004) * (decay > 0 ? Math.exp(-t / decay) : Math.min(1, (len - t) / 0.01));
            double w = Math.sin(phase);
            if (!sine) w = Math.tanh(4 * w) * 0.8;
            s[from + i] += amp * env * w;
        }
    }
}
