package com.ompatil.cityexplorar;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.WallpaperManager;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.text.TextPaint;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.view.WindowManager;
import android.widget.RemoteViews;
import androidx.core.content.res.ResourcesCompat;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

// The month's good days on the home screen, drawn like Home's month card (src/homesheet.js), in
// four looks: wide 4 x 2 (this class), two square 2 x 2 ones, Grid and Count, and a year from the
// first day you logged with the streak, wide (Year, 5 x 2) or standing up (Tall, 2 x 4). The
// page hands over which days were good (WidgetPlugin); from those they redraw themselves just after
// midnight, so today moves on with the app closed. Each is one picture on a card that fills the box,
// scaled whole, so the day squares stay square on any launcher; none can be resized. The same card
// can also be drawn onto a black lock screen wallpaper (Settings, "Month on lock screen").
public class MonthWidget extends AppWidgetProvider {

    public static class Grid extends MonthWidget {}
    public static class Count extends MonthWidget {}
    public static class Year extends MonthWidget {}
    public static class Tall extends MonthWidget {}

    static final String TICK = "com.ompatil.cityexplorar.MONTH_TICK";
    private static final String PREFS = "month_widget";
    // Home's colours (index.html, dark): card, line, ink, ink-3, ink-4, accent, and the week bars' 25% white.
    // The widgets' card colour is also in drawable/month_widget_bg.xml.
    private static final int CARD = 0xff1c1c1c, LINE = 0xff2a2a2a, INK = 0xffffffff, INK3 = 0xffa3a3a3,
        INK4 = 0xff5c5c5c, ACCENT = 0xffff2d3a, BAR = 0x40ffffff;
    // Design sizes in dp: the boxes the OnePlus launcher really lays 4 x 2 and 2 x 2 widgets out in.
    private static final float WIDE_W = 260, WIDE_H = 136, SQ = 136, YEAR_W = 319, YEAR_H = 184, TALL_W = 127, TALL_H = 336;

    // From the page: "2026-12", the good days of that month and of the month before; the first day
    // logged ("2026-11-03") and the good days since, counted from it (0 = that day).
    static void save(Context c, String ym, int[] good, int[] prevGood, String start, int[] yearGood) {
        c.getSharedPreferences(PREFS, 0).edit().putString("ym", ym).putString("good", join(good)).putString("prev", join(prevGood))
            .putString("start", start).putString("yearGood", join(yearGood)).apply();
        refresh(c);
    }

    static void setLock(Context c, boolean on) {
        c.getSharedPreferences(PREFS, 0).edit().putBoolean("lock", on).remove("lockKey").apply();
        if (on) refresh(c);
        else try { WallpaperManager.getInstance(c).clear(WallpaperManager.FLAG_LOCK); } catch (Exception ignored) {}
    }

    static boolean lockOn(Context c) {
        return c.getSharedPreferences(PREFS, 0).getBoolean("lock", false);
    }

    static void refresh(Context c) {
        Month mo = new Month(c);
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        boolean any = lockOn(c);
        for (Class<?> k : new Class<?>[] { MonthWidget.class, Grid.class, Count.class, Year.class, Tall.class }) {
            for (int id : m.getAppWidgetIds(new ComponentName(c, k))) {
                any = true;
                RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.month_widget);
                v.setImageViewBitmap(R.id.month_image, picture(c, mo, k, false));
                v.setContentDescription(R.id.month_image, k == Year.class || k == Tall.class
                    ? mo.streak + "-day streak, " + mo.yearTotal + " good days since " + mo.since + ". Opens Kaizen"
                    : mo.date + ": " + mo.big + (mo.versus.isEmpty() ? "" : ", " + mo.versus) + ". Opens Kaizen");
                Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("open", "home");
                v.setOnClickPendingIntent(R.id.month_image, PendingIntent.getActivity(c, 42, open,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
                m.updateAppWidget(id, v);
            }
        }
        if (lockOn(c)) lock(c, mo);
        if (any) armMidnight(c);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        refresh(c);
    }

    @Override
    public void onReceive(Context c, Intent i) {
        super.onReceive(c, i);
        String a = i.getAction();
        if (TICK.equals(a) || Intent.ACTION_TIME_CHANGED.equals(a) || Intent.ACTION_TIMEZONE_CHANGED.equals(a)
            || Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) refresh(c);
    }

    // Just after midnight (OxygenOS lets it come up to an hour late). Not a waking alarm: with the
    // screen off it waits until the phone wakes, the first moment anyone can see the widget anyway.
    private static void armMidnight(Context c) {
        Calendar t = Calendar.getInstance();
        t.add(Calendar.DAY_OF_MONTH, 1);
        t.set(Calendar.HOUR_OF_DAY, 0);
        t.set(Calendar.MINUTE, 0);
        t.set(Calendar.SECOND, 5);
        t.set(Calendar.MILLISECOND, 0);
        PendingIntent tick = PendingIntent.getBroadcast(c, 41, new Intent(c, MonthWidget.class).setAction(TICK),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        try {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC, t.getTimeInMillis(), tick);
        } catch (SecurityException e) {
            am.set(AlarmManager.RTC, t.getTimeInMillis(), tick);
        }
    }

    // The month as Home works it out (src/main.js drawHome), from what the page last handed over.
    private static class Month {
        final int today, dim, lead, goodNow;
        final Set<Integer> good;
        final String date, big, versus;
        final int[] week = new int[7]; // this week, Monday first: a colour per day
        final int weekToday;
        final Calendar start; // the year: from the first day logged, 365 days
        final Set<Integer> yearGood;
        final int todayOff, streak, best, yearTotal;
        final String since;

        Month(Context c) {
            Calendar now = Calendar.getInstance();
            today = now.get(Calendar.DAY_OF_MONTH);
            dim = now.getActualMaximum(Calendar.DAY_OF_MONTH);
            Calendar first = (Calendar) now.clone();
            first.set(Calendar.DAY_OF_MONTH, 1);
            lead = (first.get(Calendar.DAY_OF_WEEK) + 5) % 7; // Monday first
            Calendar prev = (Calendar) first.clone();
            prev.add(Calendar.MONTH, -1);
            SharedPreferences p = c.getSharedPreferences(PREFS, 0);
            String saved = p.getString("ym", "");
            Set<Integer> before;
            if (saved.equals(ym(now))) {
                good = days(p.getString("good", ""));
                before = days(p.getString("prev", ""));
            } else { // a new month the app hasn't seen yet
                good = new HashSet<>();
                before = saved.equals(ym(prev)) ? days(p.getString("good", "")) : new HashSet<>();
            }
            int n = 0;
            for (int d : good) if (d <= today) n++;
            goodNow = n;
            Locale en = new Locale("en", "IN");
            date = today + " " + new SimpleDateFormat("LLLL", en).format(now.getTime());
            String lastName = new SimpleDateFormat("LLL", en).format(prev.getTime()); // short, to fit the card
            int diff = goodNow - before.size();
            versus = before.isEmpty() ? "" : diff > 0 ? diff + " more than " + lastName : diff < 0 ? "" : "as many as " + lastName;
            big = goodNow + " good day" + (goodNow == 1 ? "" : "s");

            weekToday = (now.get(Calendar.DAY_OF_WEEK) + 5) % 7;
            Calendar d = (Calendar) now.clone();
            d.add(Calendar.DAY_OF_MONTH, -weekToday);
            for (int i = 0; i < 7; i++, d.add(Calendar.DAY_OF_MONTH, 1)) {
                boolean thisMonth = d.get(Calendar.MONTH) == now.get(Calendar.MONTH);
                boolean ok = (thisMonth ? good : before).contains(d.get(Calendar.DAY_OF_MONTH));
                week[i] = i > weekToday ? BAR : ok ? ACCENT : i == weekToday ? INK : BAR;
            }

            start = midnight(now);
            String[] s = p.getString("start", "").split("-");
            if (s.length == 3) start.set(Integer.parseInt(s[0]), Integer.parseInt(s[1]) - 1, Integer.parseInt(s[2]));
            yearGood = days(p.getString("yearGood", ""));
            todayOff = Math.max(0, Math.round((midnight(now).getTimeInMillis() - start.getTimeInMillis()) / 86400000f));
            since = new SimpleDateFormat("d MMMM", en).format(start.getTime());
            // Home's streak (walkstreak.js streakOf): one missed day a week is forgiven.
            int run = 0, total = 0, frozen = -1, top = 0;
            for (int off = 0; off <= todayOff; off++) {
                if (yearGood.contains(off)) { run++; total++; }
                else if (off == todayOff) break;
                else if (run > 0 && frozen != (off + dayOfWeek(start)) / 7) frozen = (off + dayOfWeek(start)) / 7;
                else run = 0;
                top = Math.max(top, run);
            }
            streak = run;
            best = top;
            yearTotal = total;
        }

        Calendar dayAt(int off) {
            Calendar d = (Calendar) start.clone();
            d.add(Calendar.DAY_OF_MONTH, off);
            return d;
        }

        int cell(int d) {
            return d > today ? LINE : good.contains(d) ? ACCENT : d == today ? INK : INK4;
        }
    }

    // A look drawn at its design size and the screen's density. With card, it brings its own card
    // background (for the lock screen); the widgets get theirs from the layout.
    private static Bitmap picture(Context c, Month mo, Class<?> k, boolean card) {
        float w = k == MonthWidget.class ? WIDE_W : k == Year.class ? YEAR_W : k == Tall.class ? TALL_W : SQ;
        float h = k == MonthWidget.class ? WIDE_H : k == Year.class ? YEAR_H : k == Tall.class ? TALL_H : SQ;
        return picture(c, mo, k, card, c.getResources().getDisplayMetrics().density, w, h);
    }

    private static Bitmap picture(Context c, Month mo, Class<?> k, boolean card, float u, float w, float h) {
        Bitmap bmp = Bitmap.createBitmap(Math.round(w * u), Math.round(h * u), Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bmp);
        cv.scale(u, u);
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        if (card) {
            fill.setColor(CARD);
            cv.drawRoundRect(new RectF(0, 0, w, h), 20, 20, fill);
        }
        Typeface font = null;
        try { font = ResourcesCompat.getFont(c, R.font.google_sans_flex); } catch (Exception ignored) {}
        TextPaint text = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        text.setTypeface(font != null ? font : Typeface.DEFAULT);
        if (k == Grid.class) grid(cv, fill, text, mo);
        else if (k == Count.class) count(cv, fill, text, mo);
        else if (k == Year.class) year(cv, fill, text, mo);
        else if (k == Tall.class) tall(cv, fill, text, mo);
        else wide(cv, fill, text, mo);
        return bmp;
    }

    // Wide: Home's card. The calendar left (Home's 10 : 3 squares, scaled to fill the height), the
    // date, how many good days and against last month right.
    private static void wide(Canvas cv, Paint fill, TextPaint text, Month mo) {
        float p = 14, cell = 14, gap = 4.2f;
        float gw = calendar(cv, fill, mo, p, cell, gap, WIDE_H);
        float wx = p + gw + 16, ww = WIDE_W - p - wx;
        float size = fit(text, mo.big, ww, 22);
        float bigH = size + 6, wordsH = 16 + 2 + bigH + (mo.versus.isEmpty() ? 0 : 2 + 16), wy = (WIDE_H - wordsH) / 2;
        line(cv, text, mo.date, 12, 16, INK3, wx, wy, ww, 0);
        wy += 16 + 2;
        line(cv, text, mo.big, size, bigH, INK, wx, wy, ww, -0.01f);
        if (!mo.versus.isEmpty()) line(cv, text, mo.versus, 12, 16, INK3, wx, wy + bigH + 2, ww, 0);
    }

    // Grid (square): the date and the count over the whole month, as big as the square allows.
    private static void grid(Canvas cv, Paint fill, TextPaint text, Month mo) {
        float p = 12, headH = 16, gapH = 8;
        int rows = (mo.lead + mo.dim + 6) / 7;
        float cell = Math.min((SQ - 2 * p - headH - gapH) / (6 + 5 * 0.3f), (SQ - 2 * p) / (7 + 6 * 0.3f)), gap = cell * 0.3f;
        float gw = 7 * cell + 6 * gap, gh = rows * cell + (rows - 1) * gap;
        float x = (SQ - gw) / 2, y = (SQ - (headH + gapH + gh)) / 2;
        // The count on the right with a red square before it: the key to the red days below.
        text.setTextSize(15);
        text.setLetterSpacing(0);
        String n = String.valueOf(mo.goodNow);
        float nw = text.measureText(n);
        line(cv, text, n, 15, headH, INK, x + gw - nw, y, nw + 1, 0);
        fill.setColor(ACCENT);
        cv.drawRoundRect(new RectF(x + gw - nw - 11, y + 4, x + gw - nw - 3, y + 12), 1, 1, fill);
        line(cv, text, mo.date, 12, headH, INK3, x, y, gw - nw - 16, 0);
        y += headH + gapH;
        for (int d = 1; d <= mo.dim; d++) {
            int i = mo.lead + d - 1;
            float sx = x + (i % 7) * (cell + gap), sy = y + (i / 7) * (cell + gap);
            fill.setColor(mo.cell(d));
            cv.drawRoundRect(new RectF(sx, sy, sx + cell, sy + cell), 1.4f, 1.4f, fill);
        }
    }

    // Count (square): the date, the number of good days big, and this week as Home's M-S bars.
    private static void count(Canvas cv, Paint fill, TextPaint text, Month mo) {
        float p = 14, w = SQ - 2 * p;
        line(cv, text, mo.date, 12, 16, INK3, p, p, w, 0);
        // The week at the bottom: 4dp bars, letters under them.
        float barW = (w - 6 * 4) / 7, by = SQ - p - 14 - 4 - 4;
        for (int i = 0; i < 7; i++) {
            float bx = p + i * (barW + 4);
            fill.setColor(mo.week[i]);
            cv.drawRect(bx, by, bx + barW, by + 4, fill);
            text.setTextSize(10);
            text.setLetterSpacing(0);
            String l = String.valueOf("MTWTFSS".charAt(i));
            float lw = text.measureText(l);
            line(cv, text, l, 10, 14, i == mo.weekToday ? INK : INK3, bx + (barW - lw) / 2, by + 8, lw + 1, 0);
        }
        // The number between them.
        float top = p + 16, bottom = by - 4, numH = 46, blockH = numH + 16;
        float y = top + (bottom - top - blockH) / 2;
        line(cv, text, String.valueOf(mo.goodNow), 44, numH, INK, p, y, w, -0.02f);
        line(cv, text, mo.goodNow == 1 ? "good day" : "good days", 12, 16, INK3, p, y + numH, w, 0);
    }

    // Year (5 x 2): the streak and the good days since the start, the year from the first day
    // logged a column a week (Monday on top) with the months over it, and three numbers under it.
    private static void year(Canvas cv, Paint fill, TextPaint text, Month mo) {
        float p = 14, w = YEAR_W - 2 * p;
        int lead = dayOfWeek(mo.start), cols = (lead + 365 + 6) / 7;
        float cell = w / (cols + (cols - 1) * 0.25f), gap = cell * 0.25f, gh = 7 * cell + 6 * gap;
        float headH = 30, labH = 15, footH = 31;
        float s = (YEAR_H - 2 * p - headH - labH - gh - footH) / 2, y = p;
        header(cv, text, mo, p, y, w, 26);
        y += headH + s;
        // The months over their first column; one is skipped when it would touch the one before.
        SimpleDateFormat mon = new SimpleDateFormat("LLL", new Locale("en", "IN"));
        int nowMonth = monthsBetween(mo.start, mo.dayAt(mo.todayOff));
        float lastEnd = -99;
        text.setTextSize(10);
        for (int off = 0; off < 365; off++) {
            Calendar d = mo.dayAt(off);
            int dm = d.get(Calendar.DAY_OF_MONTH);
            if (dm != 1 && !(off == 0 && dm <= 14)) continue;
            String l = mon.format(d.getTime());
            float x = p + (lead + off) / 7 * (cell + gap), lw = text.measureText(l);
            if (x < lastEnd + 4 || x + lw > p + w) continue;
            line(cv, text, l, 10, 12, monthsBetween(mo.start, d) == nowMonth ? INK : INK3, x, y, lw + 1, 0);
            lastEnd = x + lw;
        }
        y += labH;
        for (int off = 0; off < 365; off++) {
            float sx = p + (lead + off) / 7 * (cell + gap), sy = y + (lead + off) % 7 * (cell + gap);
            fill.setColor(dayColor(mo, off));
            cv.drawRoundRect(new RectF(sx, sy, sx + cell, sy + cell), 0.8f, 0.8f, fill);
        }
        y += gh + s;
        // This month, the best streak, and how many of the days so far were good.
        String[][] n = { { String.valueOf(mo.goodNow), "this month" }, { String.valueOf(mo.best), "best streak" },
            { Math.round(100f * mo.yearTotal / (mo.todayOff + 1)) + "%", "of days good" } };
        for (int k = 0; k < 3; k++) {
            float x = p + k * w / 3;
            line(cv, text, n[k][0], 15, 18, INK, x, y, w / 3, 0);
            line(cv, text, n[k][1], 10, 13, INK3, x, y + 18, w / 3, 0);
        }
    }

    // Tall (2 x 4): the same year standing up, a column a month and a row a day of the month.
    private static void tall(Canvas cv, Paint fill, TextPaint text, Month mo) {
        float p = 12, w = TALL_W - 2 * p, headH = 66, labH = 15;
        float cell = Math.min(w / (12 + 11 * 0.25f), (TALL_H - 2 * p - headH - labH) / (31 + 30 * 0.25f)), gap = cell * 0.25f;
        float gw = 12 * cell + 11 * gap, gh = 31 * cell + 30 * gap;
        float x = p + (w - gw) / 2, y = p + (TALL_H - 2 * p - headH - labH - gh) / 2;
        String n = String.valueOf(mo.streak);
        text.setTextSize(28);
        text.setLetterSpacing(-0.02f);
        float nw = text.measureText(n);
        line(cv, text, n, 28, 32, INK, x, y, nw + 1, -0.02f);
        line(cv, text, "day streak", 11, 14, INK3, x + nw + 5, y + 14, gw - nw - 5, 0);
        line(cv, text, mo.yearTotal + " good day" + (mo.yearTotal == 1 ? "" : "s"), 12, 16, INK, x, y + 34, gw, 0);
        line(cv, text, "since " + mo.since, 10, 14, INK3, x, y + 50, gw, 0);
        y += headH;
        SimpleDateFormat mon = new SimpleDateFormat("LLL", new Locale("en", "IN"));
        Calendar first = (Calendar) mo.start.clone();
        first.set(Calendar.DAY_OF_MONTH, 1);
        int nowMonth = monthsBetween(mo.start, mo.dayAt(mo.todayOff));
        text.setTextSize(10);
        for (int i = 0; i < 12; i++) {
            Calendar m = (Calendar) first.clone();
            m.add(Calendar.MONTH, i);
            float cx = x + i * (cell + gap);
            String l = mon.format(m.getTime()).substring(0, 1);
            float lw = text.measureText(l);
            line(cv, text, l, 10, 12, i == nowMonth ? INK : INK3, cx + (cell - lw) / 2, y, lw + 1, 0);
            int base = Math.round((midnight(m).getTimeInMillis() - mo.start.getTimeInMillis()) / 86400000f);
            for (int d = 1; d <= m.getActualMaximum(Calendar.DAY_OF_MONTH); d++) {
                int off = base + d - 1;
                if (off < 0 || off >= 365) continue; // before you started, or a year on
                float sy = y + labH + (d - 1) * (cell + gap);
                fill.setColor(dayColor(mo, off));
                cv.drawRoundRect(new RectF(cx, sy, cx + cell, sy + cell), 1, 1, fill);
            }
        }
    }

    // "22 day streak" left, "22 good days / since 3 November" right.
    private static void header(Canvas cv, TextPaint text, Month mo, float x, float y, float w, float size) {
        String n = String.valueOf(mo.streak);
        text.setTextSize(size);
        text.setLetterSpacing(-0.02f);
        float nw = text.measureText(n);
        line(cv, text, n, size, 30, INK, x, y, nw + 1, -0.02f);
        line(cv, text, "day streak", 11, 14, INK3, x + nw + 5, y + 12, 80, 0);
        String total = mo.yearTotal + " good day" + (mo.yearTotal == 1 ? "" : "s"), since = "since " + mo.since;
        text.setTextSize(12);
        text.setLetterSpacing(0);
        float tw = text.measureText(total);
        line(cv, text, total, 12, 16, INK, x + w - tw, y, tw + 1, 0);
        text.setTextSize(10);
        float sw = text.measureText(since);
        line(cv, text, since, 10, 14, INK3, x + w - sw, y + 16, sw + 1, 0);
    }

    private static int dayColor(Month mo, int off) {
        return off > mo.todayOff ? LINE : mo.yearGood.contains(off) ? ACCENT : off == mo.todayOff ? INK : INK4;
    }

    private static int monthsBetween(Calendar a, Calendar b) {
        return (b.get(Calendar.YEAR) - a.get(Calendar.YEAR)) * 12 + b.get(Calendar.MONTH) - a.get(Calendar.MONTH);
    }

    private static int dayOfWeek(Calendar d) {
        return (d.get(Calendar.DAY_OF_WEEK) + 5) % 7; // Monday 0
    }

    private static Calendar midnight(Calendar t) {
        Calendar d = (Calendar) t.clone();
        d.set(Calendar.HOUR_OF_DAY, 0);
        d.set(Calendar.MINUTE, 0);
        d.set(Calendar.SECOND, 0);
        d.set(Calendar.MILLISECOND, 0);
        return d;
    }

    // The calendar's squares from the card's left edge, centred top to bottom; returns its width.
    private static float calendar(Canvas cv, Paint fill, Month mo, float x, float cell, float gap, float h) {
        int rows = (mo.lead + mo.dim + 6) / 7;
        float y = (h - (rows * (cell + gap) - gap)) / 2;
        for (int d = 1; d <= mo.dim; d++) {
            int i = mo.lead + d - 1;
            float sx = x + (i % 7) * (cell + gap), sy = y + (i / 7) * (cell + gap);
            fill.setColor(mo.cell(d));
            cv.drawRoundRect(new RectF(sx, sy, sx + cell, sy + cell), 1.4f, 1.4f, fill);
        }
        return 7 * (cell + gap) - gap;
    }

    // The lock screen: black (OLED), the wide card below the clock and above the fingerprint
    // reader. Written only when it changes, so the wallpaper isn't rewritten for nothing.
    private static void lock(Context c, Month mo) {
        SharedPreferences p = c.getSharedPreferences(PREFS, 0);
        String key = mo.date + "|" + mo.good + "|" + mo.versus;
        if (key.equals(p.getString("lockKey", ""))) return;
        DisplayMetrics dm = new DisplayMetrics();
        c.getSystemService(WindowManager.class).getDefaultDisplay().getRealMetrics(dm);
        int sw = Math.min(dm.widthPixels, dm.heightPixels), sh = Math.max(dm.widthPixels, dm.heightPixels);
        float cardW = sw * 0.86f, u = cardW / WIDE_W;
        Bitmap card = picture(c, mo, MonthWidget.class, true, u, WIDE_W, WIDE_H);
        Bitmap screen = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(screen);
        cv.drawColor(0xff000000);
        cv.drawBitmap(card, (sw - card.getWidth()) / 2f, sh * 0.53f, null);
        try {
            WallpaperManager.getInstance(c).setBitmap(screen, null, true, WallpaperManager.FLAG_LOCK);
            p.edit().putString("lockKey", key).apply();
        } catch (Exception ignored) {}
    }

    private static float fit(TextPaint p, String s, float width, float size) {
        p.setLetterSpacing(-0.01f);
        for (; size > 14; size--) {
            p.setTextSize(size);
            if (p.measureText(s) <= width) break;
        }
        return size;
    }

    private static String join(int[] a) {
        StringBuilder s = new StringBuilder();
        for (int d : a) s.append(s.length() == 0 ? "" : ",").append(d);
        return s.toString();
    }

    private static Set<Integer> days(String s) {
        Set<Integer> out = new HashSet<>();
        if (s != null) for (String d : s.split(",")) if (!d.isEmpty()) out.add(Integer.parseInt(d));
        return out;
    }

    private static String ym(Calendar t) {
        return String.format(Locale.ROOT, "%d-%02d", t.get(Calendar.YEAR), t.get(Calendar.MONTH) + 1);
    }

    // One line of text in a CSS-style line box (size and line height in dp), cut short with "…".
    private static void line(Canvas cv, TextPaint p, String s, float size, float lineH, int color, float x, float top, float width, float spacing) {
        p.setTextSize(size);
        p.setColor(color);
        p.setLetterSpacing(spacing);
        Paint.FontMetrics fm = p.getFontMetrics();
        CharSequence fit = TextUtils.ellipsize(s, p, width, TextUtils.TruncateAt.END);
        cv.drawText(fit, 0, fit.length(), x, top + (lineH - (fm.descent - fm.ascent)) / 2 - fm.ascent, p);
    }
}
