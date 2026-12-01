package in.dukaanexpress.shop;

import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lets the app's bundled offline page open a page of the live site as an app-initiated load.
 * Android's WebView only serves the saved (offline) billing page for loads the app starts itself,
 * not for navigations started from the bundled page, so "Open billing" without internet goes through here.
 */
@CapacitorPlugin(name = "DukaanNav")
public class DukaanNavPlugin extends Plugin {

    @PluginMethod
    public void load(PluginCall call) {
        String url = call.getString("url");
        String server = getBridge().getServerUrl();
        Uri target = url == null ? null : Uri.parse(url);
        Uri app = server == null ? null : Uri.parse(server);
        // Only pages of our own site.
        if (target == null || app == null || !"https".equals(target.getScheme()) || target.getHost() == null || !target.getHost().equals(app.getHost())) {
            call.reject("Not allowed");
            return;
        }
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().loadUrl(url);
            call.resolve();
        });
    }
}
