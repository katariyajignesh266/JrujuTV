package com.jrujutv.kids;

import android.app.*;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.graphics.Color;
import android.os.*;
import android.provider.Settings;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import org.json.JSONObject;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class MainActivity extends Activity {
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private LinearLayout page;
    private TextView message;
    private boolean working;
    private boolean pairingVisible;
    private boolean manualPairing;
    private boolean visible;
    private static final int VPN_APPROVAL = 82;
    private String approvingDevice;
    private final Runnable updateStatus = () -> {
        if (visible && !working) render();
    };
    private final android.content.SharedPreferences.OnSharedPreferenceChangeListener changes = (prefs, key) -> {
        // A sync writes several generations. Render the completed report once.
        page.removeCallbacks(updateStatus);
        page.postDelayed(updateStatus, 450);
    };
    private boolean gujarati() { return "gu".equals(Locale.getDefault().getLanguage()); }
    private String t(String en, String gu) { return gujarati() ? gu : en; }
    private interface Action { String run(Vault vault, DeviceApi api) throws Exception; }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) approvingDevice = state.getString("approvingDevice");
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
        visible = true;
        getSharedPreferences("enrollment", MODE_PRIVATE).registerOnSharedPreferenceChangeListener(changes);
        if (!working && page != null && message != null) refreshIfLinked();
    }
    @Override protected void onPause() {
        visible = false;
        getSharedPreferences("enrollment", MODE_PRIVATE).unregisterOnSharedPreferenceChangeListener(changes);
        page.removeCallbacks(updateStatus);
        super.onPause();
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
        button.setMinHeight(dp(48));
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
            if (!vault.data.has("device")) pairForm(vault); else linked(vault);
            text("JrujuTV Kids " + BuildConfig.VERSION_NAME + "  ·  Android " + Build.VERSION.RELEASE + "  ·  " + Build.MODEL, 13);
            button("Check for updates", () -> run((v, api) -> ReleaseCheck.available(this)));
            button("Official download, privacy and help", () -> open(new Intent(Intent.ACTION_VIEW,
                android.net.Uri.parse(ReleaseCheck.SITE + "/download"))));
        } catch (Exception e) { feedback("Enrollment storage is unavailable. Ask your parent to check the Android device settings."); }
    }
    private boolean owner() {
        return getSystemService(android.app.admin.DevicePolicyManager.class).isDeviceOwnerApp(getPackageName());
    }
    private void open(Intent intent) {
        try { startActivity(intent); }
        catch (ActivityNotFoundException | SecurityException unavailable) {
            feedback("This option is unavailable. Use Android Settings if supported. You can keep Standard protection.");
        }
    }
    private void pairForm(Vault vault) {
        boolean managed = owner();
        boolean invited = managed && !manualPairing && Pairing.managed(vault.data.optString("setupSession"));
        if (!pairingVisible) {
            text(t("Welcome to JrujuTV Kids", "JrujuTV Kids માં સ્વાગત છે"), 24);
            text(t("Set up together with a parent. Keep your apps, accounts, photos and files. No reset or computer is needed.",
                "પેરેન્ટ સાથે સેટઅપ કરો. તમારી ઍપ, ખાતાં, ફોટા અને ફાઇલો રહેશે. રીસેટ કે કમ્પ્યુટરની જરૂર નથી."), 17);
            if (managed) {
                text("Fully Managed Protection", 21);
                text("Android already manages this dedicated device. Linking allows suspension of eligible apps and supported Chrome rules. Unlinking removes our rules but Android ownership remains.", 16);
            } else {
                text("Enhanced Family Protection", 21);
                text(t("When your guardian chooses Enhanced, visible protection starts automatically after setup and Android permissions. It checks foreground app names locally while unlocked, shows family rules, and shares daily app times and restriction encounters. It uses battery and resumes after restarts when Android allows.",
                    "વાલી Enhanced પસંદ કરે ત્યારે સેટઅપ અને Androidની પરવાનગી પછી સુરક્ષા આપમેળે શરૂ થાય છે. ફોન અનલૉક હોય ત્યારે ખુલ્લી ઍપનું નામ ફોન પર તપાસાય છે. વાલીને રોજનો વપરાશ અને પ્રતિબંધ દેખાયાની માહિતી મળે છે. આ સેવા બૅટરી વાપરે છે અને Android પરવાનગી આપે ત્યારે રીસ્ટાર્ટ પછી ફરી ચાલુ થાય છે."), 16);
                text("Standard Family Protection", 21);
                text(t("Link for visible apps, reminders and optional usage reporting. No app suspension. Android management is optional and only for new, dedicated devices.",
                    "ઍપની યાદી, યાદ અપાવતી સૂચનાઓ અને વૈકલ્પિક વપરાશ રિપોર્ટ મેળવો. આ મોડમાં ઍપ બંધ થતી નથી."), 16);
            }
            text(t("1 of 3 · Privacy", "૧ / ૩ · ગોપનીયતા"), 18);
            text(t("Your guardian sees this phone’s name, model, Android and app versions, visible apps, protection status, requests and optional daily time per app. A notification stays visible. We do not read messages, passwords, screen content or personal files.",
                "પેરેન્ટ ફોનનું નામ, મોડલ, વર્ઝન, દેખાતી ઍપ, સુરક્ષાની સ્થિતિ, વિનંતી અને તમારી મંજૂરીથી રોજનો વપરાશ જોઈ શકે છે. સૂચના દેખાશે. તમારા મેસેજ, પાસવર્ડ, સ્ક્રીન કે ફાઇલો વાંચતા નથી."), 16);
            button(t("Continue with a guardian", "પેરેન્ટ સાથે આગળ વધો"), () -> { pairingVisible = true; render(); });
            return;
        }
        text(t("2 of 3 · Link to your family", "૨ / ૩ · પરિવાર સાથે લિંક કરો"), 22);
        text("Use the child account. Your guardian must save the private recovery code separately. Only the pairing invitation belongs here.", 16);
        EditText username = field("Child username", false), pin = field("Child PIN or password", true);
        EditText code;
        if (invited) {
            code = null;
            text("Android setup invitation detected. Link within 10 minutes of issue. If unavailable, use a fresh ordinary code.", 15);
            button("Use a new pairing code instead", () -> { manualPairing = true; render(); });
        } else {
            code = field("One-time parent pairing code", true);
            button(t("Scan pairing QR", "પેરિંગ QR સ્કૅન કરો"), () -> {
                GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
                    .setBarcodeFormats(Barcode.FORMAT_QR_CODE).build();
                GmsBarcodeScanning.getClient(this, options).startScan()
                    .addOnSuccessListener(barcode -> {
                        if (isDestroyed() || isFinishing() || !code.isAttachedToWindow()) return;
                        try { code.setText(Pairing.scan(barcode.getRawValue())); feedback("Pairing code entered. Review and confirm below."); }
                        catch (IllegalArgumentException invalid) { feedback(invalid.getMessage()); }
                    }).addOnFailureListener(failure -> {
                        if (!isDestroyed() && !isFinishing()) feedback("Scanner unavailable. Type the pairing code instead.");
                    });
            });
        }
        EditText name = field("Device name", false);
        name.setText(Build.MODEL);
        text("Notifications keep family monitoring visible. If prompted, allow the notification and tap Link device again.", 14);
        if (!managed) text(t("An Enhanced invitation includes automatic app restriction screens, daily usage sharing and a visible notification. Review this together. Android permissions can be revoked in Settings.",
            "Enhanced માટે આપમેળે પ્રતિબંધ, રોજનો વપરાશ શેર કરવો અને દેખાતી સૂચના સામેલ છે. સાથે વાંચીને મંજૂરી આપો. Android Settings માંથી પરવાનગીઓ પાછી લઈ શકાય છે."), 14);
        CheckBox consent = new CheckBox(this); consent.setText(R.string.guardian_consent); page.addView(consent);
        button("Link device", () -> {
            String child = username.getText().toString().trim(), password = pin.getText().toString();
            String pairing = invited ? vault.data.optString("setupSession") : code.getText().toString().trim();
            String deviceName = name.getText().toString().trim();
            if (!consent.isChecked() || child.isEmpty() || password.isEmpty() ||
                pairing.isEmpty() || deviceName.isEmpty() || deviceName.length() > 80) {
                feedback("Complete each field and grant guardian consent."); return;
            }
            if (!Notice.show(this)) { notificationSettings(); return; }
            run((current, api) -> {
                try { api.enroll(child, password, pairing, deviceName, invited); }
                catch (Exception e) { Notice.cancel(this); throw e; }
                getSharedPreferences("family_choices", MODE_PRIVATE).edit()
                    .putBoolean("usage", !managed && FamilyGate.configured(current)).apply();
                DeviceWorker.register(this); return "Device linked. The first synchronization has been queued.";
            });
        });
    }
    private void notificationSettings() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 1);
        } else open(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
        feedback("Allow the visible parental-control notice to continue.");
    }
    private void linked(Vault vault) throws Exception {
        boolean recovering = vault.data.optBoolean("recovering");
        boolean requested = !owner() && FamilyGate.configured(vault);
        boolean starting = visible && requested && FamilyGate.startIfAllowed(this, vault);
        boolean enhanced = FamilyGate.ready(this);
        text(recovering ? "Recovery in progress" : t("3 of 3 · Family device linked", "૩ / ૩ · ફોન લિંક થયો"), 21);
        text(owner() ? "Fully Managed Protection" : requested ? "Enhanced Family Protection" : "Standard Family Protection", 20);
        text(owner() ? "Android can suspend eligible apps. Unlinking clears family rules but does not remove Android ownership."
            : enhanced ? "App restriction screens are on. Android does not suspend apps in this mode."
            : starting ? "Starting protection…"
            : requested ? "Protection is waiting. Check the permissions and background settings below."
            : "Reminders only. App restriction screens are off.", 15);
        text(vault.data.optString("status", "Waiting for first sync"), 16);
        android.net.ConnectivityManager networks = getSystemService(android.net.ConnectivityManager.class);
        android.net.NetworkCapabilities network = networks.getNetworkCapabilities(networks.getActiveNetwork());
        if (network == null || !network.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED))
            text(t("Offline or waiting for internet. Saved rules can still apply. Reconnect for parent updates.",
                "ઇન્ટરનેટ ઉપલબ્ધ નથી. સાચવેલા નિયમો ચાલુ રહી શકે છે. નવા નિયમો માટે ફરી જોડાઓ."), 15);
        if (vault.data.has("lastSync")) text("Last sync · " + vault.data.getString("lastSync"), 14);
        text("Your parent can see your eligible apps and permitted daily usage. Your messages, browsing content and files stay private.", 15);
        if (requested) text(t("Family rules sync automatically in the background.", "ફોન પર પરિવારના નિયમો આપમેળે અપડેટ થાય છે."), 15);
        else button("Sync device", () -> { if (!recovering && !Notice.show(this)) notificationSettings(); else { DeviceWorker.register(this); feedback("Sync queued."); } });
        if (!recovering) {
            button("Watch JrujuTV", () -> startActivity(new Intent(this, WatchActivity.class).putExtra("device", vault.data.optString("device"))));
            website(vault);
            permissions(requested);
            if (!owner() && FamilyBrowser.available() && vault.data.has("policy"))
                button(getString(R.string.browser_link), () -> open(new Intent(this, FamilyBrowser.class)));
            JSONObject today = vault.data.optJSONObject("today");
            if (today != null && DeviceInventory.sharing(this, owner()) && DeviceInventory.hasUsageAccess(this)) {
                long total = 0;
                for (Iterator<String> keys = today.keys(); keys.hasNext();) total += today.optLong(keys.next());
                text("Reported app use · " + total / 60 + " min", 19);
                text(vault.data.optString("reminderDay") + " · Last estimate. Overlapping apps can count twice.", 14);
                JSONObject policy = vault.data.optJSONObject("policy");
                JSONObject limits = policy == null ? null : policy.optJSONObject("limits");
                if (limits != null) for (Iterator<String> keys = limits.keys(); keys.hasNext();) {
                    String pkg = keys.next();
                    text(appName(pkg) + " · " + Math.max(0, (limits.getInt(pkg) * 60L - today.optLong(pkg)) / 60) + " min remaining", 15);
                }
            }
            JSONObject actual = vault.data.optJSONObject("actual");
            JSONObject explanations = vault.data.optJSONObject("explanations");
            if (actual != null && explanations != null) {
                List<String> items = new ArrayList<>();
                Set<String> gated = FamilyRules.strings(vault.data.optJSONArray("gated"));
                for (Iterator<String> it = explanations.keys(); it.hasNext();) {
                    String pkg = it.next();
                    String state = owner() && actual.optBoolean(pkg) ? "Android suspension confirmed"
                        : enhanced && gated.contains(pkg) ? "Restriction screen enabled" : "Rule only · no restriction confirmed";
                    text(appName(pkg) + " · " + state, 16);
                    text(explanations.getString(pkg), 14);
                    items.add(pkg);
                }
                if (!items.isEmpty()) {
                    text("Ask your parent", 20); Collections.sort(items);
                    Spinner choice = new Spinner(this); choice.setContentDescription("Restricted application");
                    choice.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, items)); page.addView(choice);
                    button(getString(R.string.ask_parent), () -> {
                        String pkg = (String) choice.getSelectedItem();
                        run((v, api) -> { api.rpc("request", new JSONObject().put("package_name", pkg)); return "Your parent can review your request."; });
                    });
                }
            }
        }
        button("Sign in again", () -> authDialog());
        button("Parent recovery", () -> recoveryDialog(recovering));
    }
    private void website(Vault vault) {
        text(getString(R.string.website_title), 20).setAccessibilityHeading(true);
        String status = WebsiteVpn.state(this, vault);
        boolean running = WebsiteVpn.running(this, vault);
        if (!Notice.enabled(this)) {
            text(getString(R.string.website_notifications), 15);
        } else if (!vault.data.has("policy")) {
            text(getString(R.string.website_wait), 15);
        } else if ("vpn_conflict".equals(status)) {
            text(getString(R.string.website_conflict), 15);
            button(getString(R.string.website_settings), () -> open(new Intent(Settings.ACTION_VPN_SETTINGS)));
        } else if (running) {
            int label = switch (status) {
                case "active" -> R.string.website_active;
                case "starting" -> R.string.website_starting;
                case "private_dns" -> R.string.website_private;
                default -> R.string.website_interrupted;
            };
            text(getString(label), 15);
        } else {
            if (visible && "interrupted".equals(status)) WebsiteVpn.resume(this, vault);
            text(getString("failed".equals(status) ? R.string.website_failed : R.string.website_off), 15);
            button(getString(R.string.website_setup), () -> new AlertDialog.Builder(this)
                .setTitle(R.string.website_title).setMessage(R.string.website_disclosure)
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(R.string.website_consent, (dialog, which) -> {
                    approvingDevice = vault.data.optString("device");
                    try {
                        if (WebsiteVpn.conflict(this)) { feedback(getString(R.string.website_conflict)); return; }
                        Intent ask = android.net.VpnService.prepare(this);
                        if (ask != null) startActivityForResult(ask, VPN_APPROVAL);
                        else approveVpn();
                    } catch (RuntimeException unavailable) { feedback(getString(R.string.website_failed)); }
                }).show());
        }
        if (WebsiteVpn.selected(this, vault)) {
            button(getString(R.string.website_stop), () -> new AlertDialog.Builder(this)
                .setMessage(R.string.website_stop_hint).setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(R.string.website_stop, (dialog, which) -> { WebsiteVpn.disable(this); render(); }).show());
        }
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("approvingDevice", approvingDevice);
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != VPN_APPROVAL) return;
        if (result == RESULT_OK) approveVpn();
        else { approvingDevice = null; DeviceWorker.signal(this); feedback(getString(R.string.website_off)); }
    }
    private void approveVpn() {
        try {
            Vault current = new Vault(this);
            if (approvingDevice == null || !approvingDevice.equals(current.data.optString("device"))
                || current.data.optBoolean("recovering") || !Notice.enabled(this)
                || WebsiteVpn.conflict(this) || android.net.VpnService.prepare(this) != null) return;
            WebsiteVpn.consent(this, current);
            feedback(getString(R.string.website_starting));
        } catch (Exception error) { feedback(getString(R.string.website_failed)); }
        finally { approvingDevice = null; }
    }
    private String appName(String pkg) {
        try { return getPackageManager().getApplicationInfo(pkg, 0).loadLabel(getPackageManager()).toString(); }
        catch (android.content.pm.PackageManager.NameNotFoundException removed) { return pkg; }
    }

    private void permissions(boolean requested) {
        boolean usage = DeviceInventory.hasUsageAccess(this);
        boolean sharing = DeviceInventory.sharing(this, owner());
        boolean overlay = Settings.canDrawOverlays(this);
        boolean notifications = Notice.enabled(this);
        boolean profile = getSystemService(android.app.admin.DevicePolicyManager.class).isProfileOwnerApp(getPackageName());
        text(t("Permissions and privacy", "પરવાનગીઓ અને ગોપનીયતા"), 20);
        text("Notifications · " + (notifications ? "On" : "Off · reporting paused") +
            "\nUsage Access · " + (usage ? "Granted" : "Off") +
            "\nDaily usage sharing · " + (sharing && usage && notifications ? "On" : "Off") +
            "\nBackground work · " + (getSystemService(ActivityManager.class).isBackgroundRestricted() ? "Restricted by Android" : "Scheduled by Android"), 15);
        if (!requested || !notifications) button("Notification settings", this::notificationSettings);
        if (requested) text(t("Enhanced needs notifications, Usage Access and Display over other apps. Your guardian receives daily totals. Android Settings controls these permissions.",
            "Enhanced માટે Notifications, Usage Access અને Display over other apps જરૂરી છે. વાલીને રોજનો વપરાશ મળે છે. પરવાનગીઓ Android Settings માં છે."), 15);
        else text(t("Optional Usage Access estimates time per app. Sharing sends daily totals to your parent. You can stop sharing and revoke permission in Settings.",
            "Usage Access થી ઍપનો સમય ગણાય છે. મંજૂરી આપો તો રોજનો સમય પેરેન્ટ સાથે શેર થાય છે. Settings માંથી પરવાનગી પાછી લઈ શકો છો."), 15);
        if (!usage || !requested) button("Usage Access settings", () -> open(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)));
        if ((!requested && (usage || sharing)) || (requested && !sharing)) button(sharing ? "Stop sharing daily usage" : "Share daily usage with my parent", () -> {
            DeviceInventory.share(this, !sharing);
            render();
        });
        if (owner() || profile) {
            if (profile) text("Profile management does not control the rest of this phone. Personal app screens are off.", 14);
            return;
        }
        if (!requested) return;
        text(t("Display over other apps lets JrujuTV show a family screen on selected apps. Android can hide it. Allow only with your guardian. Settings, calls and recovery stay available.",
            "પસંદ કરેલી ઍપ ઉપર પરિવારની સ્ક્રીન બતાવવા માટે Display over other apps જરૂરી છે. પેરેન્ટની સાથે પરવાનગી આપો. કૉલ અને સેટિંગ્સ ખુલ્લાં રહેશે."), 15);
        if (overlay) text("Display over other apps · Granted", 15);
        else button("Allow Display over other apps", () ->
            open(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, android.net.Uri.parse("package:" + getPackageName()))));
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
        new AlertDialog.Builder(this).setTitle(alreadyRecovering ? "Retry family recovery?" : "Restore access and unlink?")
            .setMessage(alreadyRecovering ? "Reconnect and renew the linked child sign-in if needed. Recovery stays available until the server confirms unlinking." :
                "This removes JrujuTV app, VPN and Chrome restrictions, including offline. The server link will be revoked when connected.")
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
                    DeviceWorker.register(this); return "Local restrictions removed. Finalizing the link when connected.";
                });
            }).show();
    }
}
