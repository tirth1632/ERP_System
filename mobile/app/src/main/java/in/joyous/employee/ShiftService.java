package in.joyous.employee;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.*;
import android.os.*;
import android.telephony.*;
import java.util.List;
import java.util.concurrent.*;
import org.json.JSONObject;

public class ShiftService extends Service {
    static volatile boolean running;
    static volatile String status = "";
    private static final String CHANNEL = "shift";
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private String session;
    private volatile boolean stopped;
    private volatile CancellationSignal pending;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || "stop".equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!running) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Shift location", NotificationManager.IMPORTANCE_LOW));
            status = "Checking shift…";
            startForeground(11, notification());
            running = true;
            worker.scheduleWithFixedDelay(this::sync, 0, 60, TimeUnit.SECONDS);
        }
        return START_NOT_STICKY;
    }

    private Notification notification() {
        PendingIntent stop = PendingIntent.getService(this, 1,
            new Intent(this, ShiftService.class).setAction("stop"), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("Joyous · Shift location")
            .setContentText(status).setOngoing(true).setOnlyAlertOnce(true)
            .setContentIntent(Alerts.open(this, false))
            .addAction(new Notification.Action.Builder(null, "Stop sharing", stop).build()).build();
    }

    private void report(String text) {
        if (stopped) return;
        status = text;
        getSystemService(NotificationManager.class).notify(11, notification());
    }

    @SuppressLint("MissingPermission")
    private void sync() {
        try {
            if (stopped || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED ||
                !getSystemService(NotificationManager.class).areNotificationsEnabled()) {
                stopSelf();
                return;
            }
            JSONObject state = Portal.request(Portal.TRACK + "?session=1", null);
            if (!state.optBoolean("active") || stopped) { stopSelf(); return; }
            String id = state.getString("sessionId");
            if (session == null) session = id;
            if (!session.equals(id)) { stopSelf(); return; }

            LocationManager manager = getSystemService(LocationManager.class);
            CompletableFuture<Location> fix = new CompletableFuture<>();
            CancellationSignal signal = new CancellationSignal();
            pending = signal;
            if (stopped) return;
            Location location;
            try {
                for (String provider : List.of(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
                    if (manager.isProviderEnabled(provider))
                        manager.getCurrentLocation(provider, signal, getMainExecutor(), point -> {
                            if (point != null && SystemClock.elapsedRealtimeNanos() - point.getElapsedRealtimeNanos() < 30000000000L)
                                fix.complete(point);
                        });
                }
                location = fix.get(35, TimeUnit.SECONDS);
            } finally { signal.cancel(); pending = null; }
            if (stopped) return;
            JSONObject ping = new JSONObject().put("sessionId", session)
                .put("latitude", location.getLatitude()).put("longitude", location.getLongitude())
                .put("accuracyMeters", location.getAccuracy()).put("deviceType", "Android");
            BatteryManager battery = getSystemService(BatteryManager.class);
            int percent = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            if (percent >= 0 && percent <= 100) ping.put("batteryLevel", percent);
            ping.put("isCharging", battery.isCharging());
            addCell(ping);
            if (stopped) return;
            Portal.request(Portal.TRACK, ping);
            report("Sharing during this shift · " + Math.round(location.getAccuracy()) + " m accuracy");
        } catch (SecurityException denied) {
            stopSelf();
        } catch (TimeoutException timeout) {
            report("Waiting for a GPS or network fix");
        } catch (Exception offline) {
            report("Update failed · retrying in one minute");
        }
    }

    @SuppressLint("MissingPermission")
    private void addCell(JSONObject ping) throws Exception {
        TelephonyManager tel = getSystemService(TelephonyManager.class);
        if (tel == null) return;
        try {
            CompletableFuture<List<CellInfo>> cells = new CompletableFuture<>();
            tel.requestCellInfoUpdate(getMainExecutor(), new TelephonyManager.CellInfoCallback() {
                @Override public void onCellInfo(List<CellInfo> list) { cells.complete(list); }
            });
            for (CellInfo cell : cells.get(4, TimeUnit.SECONDS)) {
                if (!cell.isRegistered()) continue;
                String radio;
                long id;
                int area;
                if (cell instanceof CellInfoLte lte) {
                    radio = "LTE"; id = lte.getCellIdentity().getCi(); area = lte.getCellIdentity().getTac();
                } else if (cell instanceof CellInfoNr nr) {
                    CellIdentityNr n = (CellIdentityNr) nr.getCellIdentity();
                    radio = "5G"; id = n.getNci(); area = n.getTac();
                } else if (cell instanceof CellInfoGsm gsm) {
                    radio = "GSM"; id = gsm.getCellIdentity().getCid(); area = gsm.getCellIdentity().getLac();
                } else if (cell instanceof CellInfoWcdma w) {
                    radio = "3G"; id = w.getCellIdentity().getCid(); area = w.getCellIdentity().getLac();
                } else continue;
                ping.put("networkType", radio).put("signalBars", cell.getCellSignalStrength().getLevel());
                if (id != CellInfo.UNAVAILABLE && id != CellInfo.UNAVAILABLE_LONG && id >= 0) {
                    ping.put("deviceInfo", radio + " · Cell ID " + id +
                        (area == CellInfo.UNAVAILABLE ? "" : " · Area " + area) +
                        " · " + tel.getNetworkOperator());
                }
                break;
            }
        } catch (RuntimeException | TimeoutException | ExecutionException unavailable) {
            // Wi-Fi only, rate limited or unavailable radio. Keep the GPS update.
        }
    }

    @Override public void onDestroy() {
        stopped = true;
        running = false;
        CancellationSignal signal = pending;
        if (signal != null) signal.cancel();
        worker.shutdownNow();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
