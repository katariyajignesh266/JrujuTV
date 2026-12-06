package com.jrujutv.kids;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.*;

/** The website retains its normal sign-in, video catalog and playback. */
public final class WatchActivity extends Activity {
    private static final String SITE = "jrujutv.onrender.com";
    private WebView browser;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            Vault vault = new Vault(this);
            if (!vault.data.has("device") || vault.data.optBoolean("recovering")) { finish(); return; }
            // A per-install enrollment gets its own browser data directory, including across family changes.
            String device = java.util.UUID.fromString(getIntent().getStringExtra("device")).toString();
            if (!vault.data.getString("device").equals(device)) { finish(); return; }
            WebView.setDataDirectorySuffix(device);
        } catch (Exception e) { finish(); return; }
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        Button back = new Button(this);
        back.setText("Back to device controls"); back.setAllCaps(false); back.setOnClickListener(v -> finish()); page.addView(back);
        browser = new WebView(this); page.addView(browser, new LinearLayout.LayoutParams(-1, 0, 1)); setContentView(page);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false); settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!"https".equals(uri.getScheme())) return true;
                return request.isForMainFrame() && (!SITE.equals(uri.getHost()) || (uri.getPort() != -1 && uri.getPort() != 443));
            }
        });
        browser.setWebChromeClient(new WebChromeClient());
        browser.loadUrl("https://" + SITE + "/auth/login?role=child");
    }
    @Override protected void onStop() { super.onStop(); finish(); }
    @Override protected void onDestroy() {
        if (browser != null) {
            browser.stopLoading();
            ((android.view.ViewGroup) browser.getParent()).removeView(browser);
            browser.destroy();
        }
        super.onDestroy();
        // This dedicated browser process owns the per-enrollment WebView profile.
        // A later family link must start a fresh process before choosing its profile.
        android.os.Process.killProcess(android.os.Process.myPid());
    }
}
