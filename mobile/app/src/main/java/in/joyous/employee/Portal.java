package in.joyous.employee;

import android.webkit.CookieManager;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class Portal {
    static final String USB = "http://127.0.0.1:3000";
    static volatile String origin = BuildConfig.PORTAL;
    static final String TRACK = "/api/hrm/attendance/tracking";
    static String home() { return origin + "/employee"; }

    static String parseServer(String value) {
        String address = value.trim();
        if (BuildConfig.DEBUG && address.matches("[0-9]+(\\.[0-9]+){3}")) {
            String[] parts = address.split("\\.");
            for (String part : parts)
                if (part.length() > 3 || Integer.parseInt(part) > 255 || (part.length() > 1 && part.startsWith("0")))
                    throw new IllegalArgumentException("Invalid address");
            int second = Integer.parseInt(parts[1]);
            if (parts[0].equals("10") || (parts[0].equals("192") && second == 168) ||
                (parts[0].equals("172") && second >= 16 && second <= 31))
                return "https://" + address + ":8768";
            throw new IllegalArgumentException("Use the local address from Phone sync");
        }
        URI server = URI.create(address);
        if (!"https".equalsIgnoreCase(server.getScheme()) || server.getHost() == null ||
                server.getRawUserInfo() != null || server.getQuery() != null || server.getFragment() != null ||
                server.getPort() > 65535 || server.getPort() == 0 ||
                !(server.getPath().isEmpty() || server.getPath().equals("/") || server.getPath().equals("/employee")))
            throw new IllegalArgumentException("Expected an HTTPS origin");
        int port = server.getPort();
        return "https://" + server.getHost().toLowerCase(java.util.Locale.ROOT)
            + (port == -1 || port == 443 ? "" : ":" + port);
    }

    static boolean available(String server) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(server + "/api/health").openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(8000);
            c.setReadTimeout(15000);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return false;
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder json = new StringBuilder();
                for (int ch; (ch = reader.read()) != -1 && json.length() < 8192;) json.append((char) ch);
                JSONObject result = new JSONObject(json.toString());
                return "ok".equals(result.optString("status")) && "connected".equals(result.optString("db"));
            }
        } finally { c.disconnect(); }
    }

    static boolean trusted(String url) {
        return url != null && (url.equals(origin) || url.startsWith(origin + "/"));
    }

    static JSONObject request(String path, JSONObject body) throws Exception {
        String url = origin + path;
        String cookies = CookieManager.getInstance().getCookie(url);
        if (cookies == null) throw new SecurityException();
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(12000);
            connection.setRequestProperty("Cookie", cookies);
            connection.setRequestProperty("Accept", "application/json");
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (OutputStream stream = connection.getOutputStream()) {
                    stream.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            int code = connection.getResponseCode();
            if (code == 401 || code == 403 || code / 100 == 3) throw new SecurityException();
            if (code / 100 != 2) throw new IOException("HTTP " + code);
            StringBuilder json = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line; (line = r.readLine()) != null;) json.append(line);
            }
            return new JSONObject(json.toString());
        } finally {
            connection.disconnect();
        }
    }
}
