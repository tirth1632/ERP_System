package in.joyous.employee;

import android.app.Activity;
import android.app.Instrumentation;
import android.os.Bundle;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

// Runs on a clean emulator with adb reverse. Never use employee credentials.
public class PortalSmoke extends Instrumentation {
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    private HttpURLConnection connect(String endpoint) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(endpoint).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(false);
        return c;
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            if (!Portal.trusted(Portal.home()) || Portal.trusted(Portal.origin + ".invalid/employee"))
                throw new AssertionError("Origin check");
            if (!"https://portal.example.com".equals(Portal.parseServer("https://Portal.example.com:443/employee")))
                throw new AssertionError("Portal URL normalization");
            for (String invalid : new String[]{"http://site.test", "https://a@b.test", "https://a.test/?path=x", "https://a.test/other"}) {
                try { Portal.parseServer(invalid); throw new AssertionError("Invalid URL accepted"); }
                catch (IllegalArgumentException expected) { }
            }
            if (!Portal.available(Portal.origin)) throw new AssertionError("Connection check");
            HttpURLConnection c = connect(Portal.origin + "/api/health");
            try (java.io.InputStream stream = c.getInputStream()) {
                JSONObject health = new JSONObject(new String(stream.readAllBytes(), StandardCharsets.UTF_8));
                if (!"connected".equals(health.getString("db"))) throw new AssertionError("Database");
            } finally { c.disconnect(); }
            c = connect(Portal.home());
            try {
                if (c.getResponseCode() / 100 != 3 || !c.getHeaderField("Location").contains("/login?callbackUrl="))
                    throw new AssertionError("Missing login redirect");
            } finally { c.disconnect(); }
            c = connect(Portal.origin + Portal.TRACK + "?session=1");
            try {
                if (c.getResponseCode() != 401) throw new AssertionError("Unauthenticated tracking");
            } finally { c.disconnect(); }
            Alerts.enable(getTargetContext());
            if (!Alerts.enabled(getTargetContext())) throw new AssertionError("Alert scheduling");
            Alerts.disable(getTargetContext());
            if (Alerts.enabled(getTargetContext())) throw new AssertionError("Alert cancellation");
            result.putString("stream", "PASS employee routing, database, tracking authentication and alert scheduling");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable e) {
            result.putString("stream", "FAIL " + e);
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
