package in.dukaanexpress.shop;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Bluetooth bill printer for counter billing (must be registered before the bridge starts).
        registerPlugin(DukaanPrinterPlugin.class);
        // Opens live pages as app-initiated loads, so the offline page can open saved billing.
        registerPlugin(DukaanNavPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
