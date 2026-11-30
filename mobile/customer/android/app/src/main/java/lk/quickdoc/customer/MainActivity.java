package lk.quickdoc.customer;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

/**
 * Draws the app edge to edge on every Android version: the page fills the whole screen, behind a
 * transparent status bar and gesture bar, instead of sitting between two coloured system strips.
 *
 * Because the page now sits under the system bars it needs to know how tall they are. Android's
 * web view only reports that reliably from version 140, so the real sizes are also handed to the
 * page as the CSS variables --safe-area-inset-top / -right / -bottom / -left (the web app uses
 * them for its top bar, bottom bar and sheets). The on-screen keyboard shrinks the page from the
 * bottom so fields stay visible.
 */
public class MainActivity extends BridgeActivity {

    private int insetTop;
    private int insetRight;
    private int insetBottom;
    private int insetLeft;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attributes = window.getAttributes();
            attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attributes);
        }

        final View decor = window.getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets keyboard = insets.getInsets(WindowInsetsCompat.Type.ime());
            boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());

            // Keyboard open: lift the page by the keyboard height and leave only what it does not cover.
            int bottom = keyboardVisible ? Math.max(0, bars.bottom - keyboard.bottom) : bars.bottom;
            view.setPadding(0, 0, 0, keyboardVisible ? keyboard.bottom : 0);

            float density = getResources().getDisplayMetrics().density;
            insetTop = Math.round(bars.top / density);
            insetRight = Math.round(bars.right / density);
            insetBottom = Math.round(bottom / density);
            insetLeft = Math.round(bars.left / density);
            publishInsets();

            return new WindowInsetsCompat.Builder(insets)
                .setInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                    Insets.of(bars.left, bars.top, bars.right, bottom)
                )
                .build();
        });
        ViewCompat.requestApplyInsets(decor);

        // A freshly loaded page starts without the values, so hand them over again.
        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    super.onPageCommitVisible(view, url);
                    publishInsets();
                }
            });
        }
    }

    private void publishInsets() {
        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }
        final WebView webView = getBridge().getWebView();
        final String script = String.format(
            Locale.US,
            "(function(){var s=document.documentElement.style;"
                + "s.setProperty('--safe-area-inset-top','%dpx');"
                + "s.setProperty('--safe-area-inset-right','%dpx');"
                + "s.setProperty('--safe-area-inset-bottom','%dpx');"
                + "s.setProperty('--safe-area-inset-left','%dpx');})();",
            insetTop,
            insetRight,
            insetBottom,
            insetLeft
        );
        webView.post(() -> webView.evaluateJavascript(script, null));
    }
}
