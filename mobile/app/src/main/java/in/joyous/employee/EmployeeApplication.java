package in.joyous.employee;

public class EmployeeApplication extends android.app.Application {
    @Override public void onCreate() {
        super.onCreate();
        if (BuildConfig.DEBUG) {
            var prefs = getSharedPreferences("connection", MODE_PRIVATE);
            String saved = prefs.getString("server", BuildConfig.PORTAL);
            String host = android.net.Uri.parse(saved).getHost();
            if (host != null && host.endsWith(".ts.net")) {
                Alerts.disable(this);
                prefs.edit().remove("server").apply();
                saved = BuildConfig.PORTAL;
            }
            Portal.origin = saved;
        }
    }
}
