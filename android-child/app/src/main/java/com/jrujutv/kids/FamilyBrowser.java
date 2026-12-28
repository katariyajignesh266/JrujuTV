package com.jrujutv.kids;

import android.app.Activity;
import android.os.Bundle;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;
import org.json.JSONObject;

/** Optional, restricted HTTPS browsing. Never installs a CA, redirects DNS or controls other apps. */
public final class FamilyBrowser extends Activity {
    private WebView browser;
    private EditText address;
    private TextView message;
    private volatile JSONObject policy;
    private String device;
    private final android.content.SharedPreferences.OnSharedPreferenceChangeListener changes = (prefs, key) -> refresh();
    static boolean available() {
        try { return WebView.getCurrentWebViewPackage() != null; }
        catch (RuntimeException unsupported) { return false; }
    }
    private void refresh() {
        try {
            Vault vault = new Vault(this);
            String id = vault.data.getString("device");
            if (vault.data.optBoolean("recovering") || (device != null && !device.equals(id))) { finish(); return; }
            device = id;
            policy = vault.data.getJSONObject("policy");
            if (browser != null && browser.getUrl() != null && !DomainPolicy.permits(policy, browser.getUrl())) {
                browser.stopLoading();
                browser.loadUrl("about:blank");
                message.setText(R.string.browser_blocked);
            }
        } catch (Exception unavailable) { finish(); }
    }
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        refresh();
        if (policy == null || !available()) { finish(); return; }
        getSharedPreferences("enrollment", MODE_PRIVATE).registerOnSharedPreferenceChangeListener(changes);
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setOnApplyWindowInsetsListener((v, i) -> {
            v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(),
                i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
            return i;
        });
        message = new TextView(this);
        message.setText(R.string.browser_scope);
        panel.addView(message);
        address = new EditText(this);
        address.setSingleLine(true);
        address.setHint("example.org");
        address.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        address.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
        panel.addView(address);
        Button go = new Button(this);
        go.setText(R.string.browser_open);
        panel.addView(go);
        go.setOnClickListener(v -> {
            String raw = address.getText().toString().trim();
            String url = DomainPolicy.normalize(raw.contains("://") ? raw : "https://" + raw);
            if (url == null) { denied(); return; }
            if (!DomainPolicy.permits(policy, url)) { message.setText(R.string.browser_blocked); return; }
            browser.loadUrl(url);
        });
        browser = new WebView(this);
        panel.addView(browser, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(panel);
        CookieManager.getInstance().setAcceptCookie(false);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setDomStorageEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        browser.setDownloadListener((url, agent, disposition, mime, size) -> denied());
        browser.setWebViewClient(new WebViewClient() {
            private boolean permitted(WebResourceRequest request) {
                return "GET".equals(request.getMethod()) && DomainPolicy.permits(policy, request.getUrl().toString());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (permitted(r)) return false;
                if (r.isForMainFrame()) denied(r.getUrl().toString());
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (permitted(r)) return null;
                if (r.isForMainFrame()) runOnUiThread(() -> denied(r.getUrl().toString()));
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
                if ("about:blank".equals(url)) return;
                if (!DomainPolicy.permits(policy, url)) { v.stopLoading(); denied(url); return; }
                message.setText(getString(R.string.browser_host, android.net.Uri.parse(url).getHost()));
                address.setText(url);
            }
        });
    }
    private void denied() { message.setText(R.string.browser_denied); }
    private void denied(String url) {
        if (DomainPolicy.normalize(url) != null && !DomainPolicy.permits(policy, url)) message.setText(R.string.browser_blocked);
        else denied();
    }
    @Override protected void onDestroy() {
        getSharedPreferences("enrollment", MODE_PRIVATE).unregisterOnSharedPreferenceChangeListener(changes);
        if (browser != null) {
            browser.stopLoading();
            ((ViewGroup)browser.getParent()).removeView(browser);
            browser.destroy();
        }
        super.onDestroy();
    }
}
