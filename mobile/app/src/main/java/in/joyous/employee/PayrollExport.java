package in.joyous.employee;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.webkit.CookieManager;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

// Only explicitly tapped payroll links from the current portal are eligible.
final class PayrollExport {
    private final String url, company, mime, name;

    private PayrollExport(String url, String company, String mime, String name) {
        this.url = url;
        this.company = company;
        this.mime = mime;
        this.name = name;
    }

    static PayrollExport from(Uri uri, String company) {
        String url = uri.toString();
        if (!Portal.trusted(url) || !"/api/hrm/payroll/export".equals(uri.getEncodedPath())
                || !company.matches("[a-z][a-z0-9_]{1,29}")) return null;
        String type = uri.getQueryParameter("type");
        if (type == null) return null;
        switch (type) {
            case "payslip": return new PayrollExport(url, company, "application/pdf", "payslip.pdf");
            case "salary-structure": return new PayrollExport(url, company, "application/pdf", "salary.pdf");
            case "excel": return new PayrollExport(url, company, "application/vnd.ms-excel", "payroll.xls");
            case "bank-csv": return new PayrollExport(url, company, "text/csv", "bank-transfer.csv");
            case "payslips-zip": return new PayrollExport(url, company, "application/zip", "payslips.zip");
            default: return null;
        }
    }

    Intent picker() {
        return new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime).putExtra(Intent.EXTRA_TITLE, company + "-" + name);
    }

    void save(ContentResolver resolver, Uri target) throws IOException {
        if (!Portal.trusted(url) || !"content".equals(target.getScheme())) throw new IOException();
        String cookies = CookieManager.getInstance().getCookie(url);
        if (cookies == null) throw new IOException();
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(10000);
            c.setReadTimeout(60000);
            c.setRequestProperty("Cookie", cookies);
            c.setRequestProperty("X-Workspace-Source", company);
            if (c.getResponseCode() != 200 || c.getContentType() == null ||
                    !mime.equalsIgnoreCase(c.getContentType().split(";", 2)[0].trim())) throw new IOException();
            try (InputStream input = c.getInputStream(); OutputStream output = resolver.openOutputStream(target, "wt")) {
                if (output == null) throw new IOException();
                byte[] buffer = new byte[16384];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            }
        } finally {
            c.disconnect();
        }
    }
}
