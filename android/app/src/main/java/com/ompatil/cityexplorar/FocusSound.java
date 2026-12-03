package com.ompatil.cityexplorar;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Build;
import android.os.IBinder;
import java.util.Random;

// Focus sounds with the screen locked. The page's sounds (src/focus/
// sounds.js) stop when Kaizen leaves the screen, so this plays the same six, made the same way
// (filtered noise, slow swells, crackles, chimes), until the focus ends. It runs only while a focus
// with sounds is playing. FocusNotification supplies the shared cat companion notification.
public class FocusSound extends Service {

    static final int NOTE_ID = 6;
    private static final int RATE = 22050;
    private volatile boolean playing;
    private Thread thread;

    // volumes: rain, waves, wind, fire, brown, chimes, clock ticking, Interstellar ticking, cat
    // ticking (0..1);
    // until: the focus's end (ms).
    static void start(Context c, float[] volumes, long until, String title) {
        Intent i = new Intent(c, FocusSound.class).putExtra("volumes", volumes).putExtra("until", until).putExtra("title", title);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, FocusSound.class));
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        if (i == null) { stopSelf(); return START_NOT_STICKY; }
        float[] v = i.getFloatArrayExtra("volumes");
        long until = i.getLongExtra("until", 0);
        Notification n = FocusNotification.build(this);
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(NOTE_ID, n);
        if (!FocusNotification.matchesPlayback(this, until)) { stopSelf(); return START_NOT_STICKY; }
        stopPlaying();
        playing = true;
        thread = new Thread(() -> play(v == null ? new float[9] : java.util.Arrays.copyOf(v, 9), until), "focus-sound");
        thread.start();
        return START_NOT_STICKY;
    }

    // The mix, a block at a time, until stopped or the focus ends.
    private void play(float[] vol, long until) {
        int block = 2048;
        AudioTrack track = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(Math.max(AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), block * 4))
            .build();
        track.play();
        short[] out = new short[block];
        Random rnd = new Random();
        double brown = 0, rainLp = 0, rainHp = 0, rainPrev = 0, waveLp = 0, windLp = 0, windLp2 = 0, fireLp = 0, brownLp = 0;
        double crackle = 0, chimeAmp = 0, chimeFreq = 0, chimePhase = 0;
        // Ticking (sounds.js tickOnce): the recorded clips, tick and tock every 0.74 s, the
        // Interstellar tick every 1.25 s, or the cat tick (FocusCat's) every second.
        boolean interstellar = vol[7] > 0, cat = vol[8] > 0, tock = false;
        int tickEvery = cat ? RATE : interstellar ? RATE * 5 / 4 : RATE * 74 / 100, at = -1;
        float tickVol = Math.max(vol[6], Math.max(vol[7], vol[8]));
        short[] clip = null;
        short[][] clips = tickVol <= 0 ? new short[0][] : cat ? new short[][] { wav("cat-tick") }
            : interstellar ? new short[][] { wav("interstellar-tick") } : new short[][] { wav("clock-tick"), wav("clock-tock") };
        long n = 0;
        double fade = 0;
        final double[] notes = { 523.3, 587.3, 659.3, 784, 880, 1046.5 };
        while (playing && System.currentTimeMillis() < until) {
            for (int i = 0; i < block; i++, n++) {
                double t = n / (double) RATE, white = rnd.nextDouble() * 2 - 1;
                brown = (brown + 0.02 * white) / 1.02;
                double b = brown * 3.5;
                // rain: high-passed white, softened on top
                rainLp += 0.6 * (white - rainLp);
                rainHp = 0.93 * (rainHp + rainLp - rainPrev);
                rainPrev = rainLp;
                double rain = rainHp * 0.35 * (0.9 + 0.1 * Math.sin(2 * Math.PI * 0.3 * t));
                // waves: deep noise swelling every ~9 s
                waveLp += 0.12 * (b - waveLp);
                double waves = waveLp * (0.5 + 0.45 * Math.sin(2 * Math.PI * 0.11 * t));
                // wind: a band whose pitch drifts
                double k = 0.03 + 0.02 * Math.sin(2 * Math.PI * 0.07 * t);
                windLp += k * (white - windLp);
                windLp2 += k * 0.5 * (windLp - windLp2);
                double wind = (windLp - windLp2) * 2.2 * (0.6 + 0.3 * Math.sin(2 * Math.PI * 0.05 * t));
                // fire: low roar plus crackles
                fireLp += 0.05 * (b - fireLp);
                if (rnd.nextInt(RATE / 6) == 0) crackle = 0.6 + rnd.nextDouble() * 0.4;
                crackle *= 0.992;
                double fire = fireLp * 0.35 + crackle * white;
                // brown noise
                brownLp += 0.3 * (b - brownLp);
                double brownOut = brownLp * 0.6;
                // chimes: a soft bell now and then
                if (chimeAmp < 0.001 && rnd.nextInt(RATE * 4) == 0) { chimeAmp = 0.18; chimeFreq = notes[rnd.nextInt(notes.length)]; }
                chimePhase += 2 * Math.PI * chimeFreq / RATE;
                chimeAmp *= 0.99993;
                double chimes = chimeAmp * Math.sin(chimePhase);
                if (clips.length > 0 && n % tickEvery == 0) {
                    clip = clips[tock && clips.length > 1 ? 1 : 0];
                    tock = !tock;
                    at = 0;
                }
                double ticks = 0;
                if (clip != null && at >= 0 && at < clip.length) ticks = clip[at++] / 32768.0 / 0.7; // the clips peak at -3 dB
                double mix = rain * vol[0] + waves * vol[1] + wind * vol[2] + fire * vol[3] + brownOut * vol[4] + chimes * vol[5] + ticks * tickVol;
                fade = Math.min(1, fade + 1.0 / (RATE * 2)); // fade in over 2 s
                out[i] = (short) Math.max(-32767, Math.min(32767, mix * fade * 20000));
            }
            track.write(out, 0, block);
        }
        track.stop();
        track.release();
        if (playing) { // the focus ended by itself
            playing = false;
            stopForeground(true);
            stopSelf();
        }
    }

    // A ticking clip from the page's files (public/sounds): 16-bit mono at RATE, after the 44-byte
    // WAV header. Empty if it can't be read.
    private short[] wav(String name) {
        try (java.io.InputStream in = getAssets().open("public/sounds/" + name + ".wav")) {
            byte[] b = in.readAllBytes();
            short[] out = new short[Math.max(0, (b.length - 44) / 2)];
            java.nio.ByteBuffer.wrap(b, 44, out.length * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(out);
            return out;
        } catch (java.io.IOException e) {
            return new short[0];
        }
    }

    private void stopPlaying() {
        playing = false;
        if (thread != null) {
            try { thread.join(500); } catch (InterruptedException ignored) {}
            thread = null;
        }
    }

    @Override
    public void onDestroy() {
        stopPlaying();
        stopForeground(true);
        FocusNotification.refresh(this);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent i) { return null; }
}
