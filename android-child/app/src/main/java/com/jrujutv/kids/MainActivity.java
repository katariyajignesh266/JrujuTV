package com.jrujutv.kids;

import android.app.*;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Color;
import android.os.*;
import android.provider.Settings;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import org.json.JSONObject;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class MainActivity extends Activity {
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private LinearLayout page;
    private TextView message;
    private boolean working;
    private interface Action { String run(Vault vault, DeviceApi api) throws Exception; }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(24), dp(28), dp(24), dp(28));
        scroll.addView(page); setContentView(scroll);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        render();
    }
    @Override protected void onResume() {
        super.onResume();
        if (!working && page != null && message != null) refreshIfLinked();
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private TextView text(String value, int size) {
        TextView label = new TextView(this);
        label.setTextSize(size); label.setText(value); label.setTextColor(Color.rgb(41, 39, 58));
        label.setPadding(0, dp(6), 0, dp(6)); page.addView(label); return label;
    }
    private EditText field(String label, boolean password) {
        TextView caption = text(label, 14);
        EditText input = new EditText(this);
        input.setId(View.generateViewId());
        caption.setLabelFor(input.getId());
        input.setSingleLine(true); input.setHint(label);
        input.setInputType(InputType.TYPE_CLASS_TEXT | (password ? InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        if (password) input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        page.addView(input); return input;
    }
    private void button(String label, Runnable action) {
        Button button = new Button(this); button.setAllCaps(false); button.setText(label);
        button.setOnClickListener(v -> { if (!working) action.run(); }); page.addView(button);
    }
    private void feedback(String value) { if (message != null) { message.setText(value); message.announceForAccessibility(value); } }
    private void run(Action action) {
        working = true; feedback("Working…");
        IO.execute(() -> {
            String result;
            try {
                synchronized (DeviceWorker.LOCK) {
                    Vault vault = new Vault(this);
                    result = action.run(vault, new DeviceApi(vault));
                }
            } catch (Exception e) {
                result = e instanceof java.io.IOException || e instanceof IllegalStateException || e instanceof IllegalArgumentException ?
                    e.getMessage() : "Unable to complete the action. Check your connection and account settings.";
                if (result == null) result = "Unable to complete the action.";
            }
            String value = result;
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) return;
                working = false; render(); feedback(value);
            });
        });
    }
    private void refreshIfLinked() {
        // Avoid waiting on a network worker's lock from the UI thread. The encrypted record
        // is atomically replaced so a reader can safely see either complete generation.
        try { if (new Vault(this).data.has("device")) { DeviceWorker.signal(this); render(); } }
        catch (Exception e) { feedback("The protected enrollment record could not be read."); }
    }
    private void render() {
        page.removeAllViews();
        TextView title = text("JrujuTV Kids", 30);
        title.setAccessibilityHeading(true);
        message = text("", 15);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        try {
            Vault vault = new Vault(this);
            if (!vault.data.has("device")) pairForm(); else linked(vault);
        } catch (Exception e) { feedback("Enrollment storage is unavailable. Ask your parent to check the Android device settings."); }
    }
    private void pairForm() {
        text("Link to your family", 22);
        text("A parent must be present. Linking shares this device’s model and visible apps with the selected parent. Optional usage access shares daily app duration. A fully managed device can apply app suspensions, schedules and Chrome URL rules. Manage permissions and recovery here.", 16);
        EditText username = field("Child username", false), pin = field("Child PIN or password", true);
        EditText code = field("One-time parent pairing code", true), name = field("Device name", false);
        button("Paste copied code", () -> {
            ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            ClipData clip = clipboard == null ? null : clipboard.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) {
                feedback("No copied code found. Enter the one-time code from your parent."); return;
            }
            String candidate = clip.getItemAt(0).coerceToText(this).toString().trim().toUpperCase(Locale.ROOT);
            if (!candidate.matches("[A-F0-9]{12}")) {
                feedback("The copied text is not a valid 12-character parent code."); return;
            }
            code.setText(candidate);
            feedback("Pairing code pasted. Sign in as the child and confirm the link.");
        });
        name.setText(Build.MODEL);
        text("Your parent keeps the separate offline recovery code shown on their dashboard.", 14);
        CheckBox consent = new CheckBox(this); consent.setText("I understand what this link shares and agree to connect this device as my parent requested."); page.addView(consent);
        button("Link device", () -> {
            String child = username.getText().toString().trim(), password = pin.getText().toString();
            String pairing = code.getText().toString().trim(), deviceName = name.getText().toString().trim();
            if (!consent.isChecked() || child.isEmpty() || password.isEmpty() ||
                pairing.isEmpty() || deviceName.isEmpty() || deviceName.length() > 80) {
                feedback("Complete each field and confirm that you understand the link."); return;
            }
            if (!Notice.show(this)) { notificationSettings(); return; }
            run((vault, api) -> {
                try { api.enroll(child, password, pairing, deviceName); }
                catch (Exception e) { Notice.cancel(this); throw e; }
                DeviceWorker.register(this); return "Device linked. The first synchronization has been queued.";
            });
        });
    }
    private void notificationSettings() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 1);
        } else startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
        feedback("Allow the visible parental-control notice, then select Link device or Sync again.");
    }
    private void linked(Vault vault) throws Exception {
        boolean recovering = vault.data.optBoolean("recovering");
        android.app.admin.DevicePolicyManager dpm = getSystemService(android.app.admin.DevicePolicyManager.class);
        text(recovering ? "Recovery in progress" : "Family device", 22);
        text(dpm.isDeviceOwnerApp(getPackageName()) ? "Fully managed device • Android Device Owner" : "Limited protection • Device Owner provisioning is required for app suspension", 16);
        text(vault.data.optString("status", "Waiting for first sync"), 16);
        if (vault.data.has("lastSync")) text("Last sync · " + vault.data.getString("lastSync"), 14);
        text("Your parent can see your eligible apps and permitted daily usage. Your messages, browsing content and files stay private.", 15);
        button("Sync device", () -> { if (!recovering && !Notice.show(this)) notificationSettings(); else { DeviceWorker.register(this); feedback("Sync queued. Refresh status in a moment."); } });
        button("Refresh status", this::render);
        if (!recovering) {
            button("Watch JrujuTV", () -> startActivity(new Intent(this, WatchActivity.class).putExtra("device", vault.data.optString("device"))));
            button("Usage access settings", () -> startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)));
            JSONObject actual = vault.data.optJSONObject("actual");
            if (actual != null) {
                List<String> items = new ArrayList<>();
                for (Iterator<String> it = actual.keys(); it.hasNext();) { String pkg = it.next(); if (actual.optBoolean(pkg)) items.add(pkg); }
                if (!items.isEmpty()) {
                    text("Restricted by device policy", 20); Collections.sort(items);
                    Spinner choice = new Spinner(this); choice.setContentDescription("Restricted application");
                    choice.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, items)); page.addView(choice);
                    button("Request access from my parent", () -> {
                        String pkg = (String) choice.getSelectedItem();
                        run((v, api) -> { api.rpc("request", new JSONObject().put("package_name", pkg)); return "Your parent can review your request."; });
                    });
                }
            }
        }
        button("Sign in again", () -> authDialog());
        button("Parent recovery", () -> recoveryDialog(recovering));
    }
    private void authDialog() {
        LinearLayout fields = new LinearLayout(this); fields.setOrientation(LinearLayout.VERTICAL);
        EditText username = new EditText(this); username.setHint("Linked child username"); fields.addView(username);
        EditText pin = new EditText(this); pin.setHint("Child PIN or password"); pin.setInputType(129); fields.addView(pin);
        new AlertDialog.Builder(this).setTitle("Renew child sign-in").setView(fields).setNegativeButton("Cancel", null)
            .setPositiveButton("Sign in", (d, w) -> {
                String user = username.getText().toString().trim(), pass = pin.getText().toString();
                run((v, api) -> { api.signIn(user, pass); DeviceWorker.signal(this); return "Child sign-in renewed."; });
            }).show();
    }
    private void recoveryDialog(boolean alreadyRecovering) {
        EditText input = new EditText(this); input.setHint("Parent dashboard recovery code"); input.setInputType(129);
        new AlertDialog.Builder(this).setTitle(alreadyRecovering ? "Forget local link?" : "Restore access and unlink?")
            .setMessage(alreadyRecovering ? "Use this if the parent account or server record is unavailable. The parent may need to remove the old device record separately." :
                "This removes JrujuTV app and Chrome restrictions, including offline. The server link will be revoked when connected.")
            .setView(input).setNegativeButton("Cancel", null).setPositiveButton("Confirm recovery", (dialog, which) -> {
                String recoveryCode = input.getText().toString();
                run((v, api) -> {
                    long now = System.currentTimeMillis();
                    if (now < v.data.optLong("nextAttempt")) throw new IllegalStateException("Please wait before trying recovery again.");
                    boolean match = v.matchesRecoveryCode(recoveryCode);
                    if (!match) {
                        int count = Math.min(8, v.data.optInt("attempts") + 1);
                        v.data.put("attempts", count).put("nextAttempt", now + (1L << count) * 1000L); v.save();
                        throw new IllegalArgumentException("Recovery code did not match.");
                    }
                    v.data.put("recovering", true); v.save();
                    DeviceWorker.restore(this, v);
                    if (alreadyRecovering) { DeviceWorker.finishRecovery(this, v); return "Local restrictions removed. Check the old device record with your parent."; }
                    DeviceWorker.register(this); return "Local restrictions removed. Finalizing the link when connected.";
                });
            }).show();
    }
}
