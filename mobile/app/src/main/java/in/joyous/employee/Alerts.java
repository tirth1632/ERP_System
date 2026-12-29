package in.joyous.employee;

import android.app.*;
import android.app.job.*;
import android.content.*;
import org.json.*;

public class Alerts extends JobService {
    private static final int JOB = 54;
    private static final String CHANNEL = "employee_alerts";
    private volatile boolean cancelled;

    static PendingIntent open(Context context, boolean inbox) {
        Intent intent = new Intent(context, MainActivity.class).setAction(inbox ? "inbox" : "home");
        return PendingIntent.getActivity(context, inbox ? 2 : 3, intent, PendingIntent.FLAG_IMMUTABLE);
    }
    static boolean enabled(Context context) {
        return context.getSystemService(JobScheduler.class).getPendingJob(JOB) != null;
    }
    static void disable(Context context) {
        context.getSystemService(JobScheduler.class).cancel(JOB);
        context.getSystemService(NotificationManager.class).cancel(JOB);
        context.getSharedPreferences(CHANNEL, MODE_PRIVATE).edit().clear().apply();
    }
    static void enable(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Employee alerts", NotificationManager.IMPORTANCE_DEFAULT));
        JobInfo job = new JobInfo.Builder(JOB, new ComponentName(context, Alerts.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15 * 60000L).build();
        context.getSystemService(JobScheduler.class).schedule(job);
    }

    @Override public boolean onStartJob(JobParameters params) {
        cancelled = false;
        new Thread(() -> {
            try {
                JSONObject data = Portal.request("/api/notifications", null);
                JSONArray rows = data.getJSONArray("notifications");
                int unread = data.getInt("unreadCount");
                SharedPreferences prefs = getSharedPreferences(CHANNEL, MODE_PRIVATE);
                NotificationManager manager = getSystemService(NotificationManager.class);
                if (cancelled || !enabled(this)) return;
                if (unread == 0) manager.cancel(JOB);
                for (int i = 0; i < rows.length(); i++) {
                    JSONObject row = rows.getJSONObject(i);
                    if (row.getBoolean("isRead")) continue;
                    String id = row.getString("id");
                    if (!id.equals(prefs.getString("latest", "")) && manager.areNotificationsEnabled()) {
                        manager.notify(JOB, new Notification.Builder(this, CHANNEL)
                            .setSmallIcon(android.R.drawable.ic_dialog_info)
                            .setContentTitle("Joyous Employee")
                            .setContentText(unread + " unread · Open your inbox")
                            .setAutoCancel(true).setContentIntent(open(this, true)).build());
                        prefs.edit().putString("latest", id).apply();
                    }
                    break;
                }
            } catch (SecurityException expired) {
                disable(this);
            } catch (Exception offline) {
                // Retry on the next scheduled run.
            } finally {
                if (!cancelled) jobFinished(params, false);
            }
        }).start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params) {
        cancelled = true;
        return true;
    }
}
