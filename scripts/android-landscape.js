// Ajusta o projeto Android gerado pelo Capacitor:
// 1) tela horizontal, tela cheia e tela sempre ligada
// 2) sincroniza versionName/versionCode a partir de package.json
// 3) permissão e ponte nativa (EntusiastaAndroid) para baixar e instalar atualizações APK do GitHub Releases
const fs = require('fs'), path = require('path');

// 1) AndroidManifest.xml: horizontal + permissão REQUEST_INSTALL_PACKAGES
const mf = 'android/app/src/main/AndroidManifest.xml';
let mx = fs.readFileSync(mf, 'utf8');
if (!mx.includes('screenOrientation')) {
  mx = mx.replace('<activity', '<activity android:screenOrientation="sensorLandscape"');
}
if (!mx.includes('REQUEST_INSTALL_PACKAGES')) {
  mx = mx.replace(
    '</manifest>',
    '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n</manifest>'
  );
}
fs.writeFileSync(mf, mx);

// 2) file_paths.xml: garante cache-path para a pasta updates/ usada pelo FileProvider do Capacitor
const fp = 'android/app/src/main/res/xml/file_paths.xml';
if (fs.existsSync(fp)) {
  let fx = fs.readFileSync(fp, 'utf8');
  if (!fx.includes('apk_updates')) {
    fx = fx.replace('</paths>', '    <cache-path name="apk_updates" path="updates/" />\n</paths>');
    fs.writeFileSync(fp, fx);
  }
}

// 3) styles.xml: tela cheia
const sf = 'android/app/src/main/res/values/styles.xml';
if (fs.existsSync(sf)) {
  let s = fs.readFileSync(sf, 'utf8');
  if (!s.includes('windowFullscreen')) {
    s = s.replace(/<style name="AppTheme\.NoActionBar"[^>]*>/, m => m + '\n        <item name="android:windowFullscreen">true</item>');
  }
  fs.writeFileSync(sf, s);
}

// 4) build.gradle: sincroniza versionName e versionCode com package.json
const bg = 'android/app/build.gradle';
if (fs.existsSync(bg)) {
  const pkgJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const ver = String(pkgJson.version || '1.0.0');
  const parts = ver.split('.').map(n => parseInt(n, 10) || 0);
  const vCode = (parts[0] || 0) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
  let gr = fs.readFileSync(bg, 'utf8');
  gr = gr.replace(/versionCode\s+\d+/, 'versionCode ' + Math.max(1, vCode));
  gr = gr.replace(/versionName\s+"[^"]*"/, 'versionName "' + ver + '"');
  fs.writeFileSync(bg, gr);
}

// 5) MainActivity.java: tela sempre ligada + ponte nativa para download e instalação do APK
function find(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = find(p, name); if (r) return r; } else if (e.name === name) return p;
  }
  return null;
}
const ma = find('android/app/src/main/java', 'MainActivity.java');
if (ma) {
  const pkg = (fs.readFileSync(ma, 'utf8').match(/^package\s+([\w.]+);/m) || [])[1] || 'br.com.entusiasta.jogo';
  fs.writeFileSync(ma, `package ${pkg};

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new UpdaterBridge(), "EntusiastaAndroid");
        }
    }

    private void emitProgress(final int pct, final String msg) {
        final String safe = msg == null ? "" : msg.replace("\\\\", "\\\\\\\\").replace("'", "\\\\'");
        runOnUiThread(() -> {
            if (bridge != null && bridge.getWebView() != null) {
                bridge.getWebView().evaluateJavascript(
                    "window.__onApkProgress && window.__onApkProgress(" + pct + ", '" + safe + "');",
                    null
                );
            }
        });
    }

    private class UpdaterBridge {
        @JavascriptInterface
        public void downloadAndInstallApk(final String apkUrl) {
            new Thread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                        emitProgress(-2, "Permita instalar apps desconhecidos nas configurações e toque em Baixar novamente.");
                        runOnUiThread(() -> {
                            Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                            perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(perm);
                        });
                        return;
                    }
                    emitProgress(1, "Conectando ao GitHub...");
                    String curUrl = apkUrl;
                    HttpURLConnection conn = null;
                    for (int hops = 0; hops < 8; hops++) {
                        conn = (HttpURLConnection) new URL(curUrl).openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        conn.setRequestProperty("User-Agent", "Entusiasta-Android-Updater");
                        int code = conn.getResponseCode();
                        if (code >= 300 && code < 400) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null) throw new Exception("Redirecionamento inválido");
                            curUrl = loc;
                            continue;
                        }
                        if (code != 200) throw new Exception("HTTP " + code);
                        break;
                    }
                    if (conn == null) throw new Exception("Falha de conexão");
                    long total = conn.getContentLengthLong();
                    File dir = new File(getCacheDir(), "updates");
                    if (!dir.exists()) dir.mkdirs();
                    File outFile = new File(dir, "entusiasta-update.apk");
                    try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[16384];
                        long got = 0;
                        int n;
                        int lastPct = 1;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                            got += n;
                            if (total > 0) {
                                int pct = (int) Math.min(99, (got * 100L) / total);
                                if (pct != lastPct) {
                                    lastPct = pct;
                                    emitProgress(pct, "Baixando APK... " + pct + "%");
                                }
                            }
                        }
                    } finally {
                        conn.disconnect();
                    }
                    emitProgress(100, "Abrindo instalador do Android...");
                    final Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", outFile);
                    runOnUiThread(() -> {
                        Intent intent = new Intent(Intent.ACTION_VIEW);
                        intent.setDataAndType(uri, "application/vnd.android.package-archive");
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(intent);
                    });
                } catch (Exception e) {
                    emitProgress(-1, "Erro ao baixar APK: " + e.getMessage());
                }
            }).start();
        }
    }
}
`);
}
console.log('Android ajustado: horizontal, tela cheia, tela ligada, versão sincronizada e atualizador APK' + (ma ? '' : ' (MainActivity não encontrada)') + '.');
