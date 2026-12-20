package in.dukaanexpress.shop;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;

/**
 * Bluetooth (classic / SPP) thermal bill printers for counter billing.
 * The website builds ESC/POS bytes and calls DukaanPrinter.print({ address, data: base64 }).
 * The printer must be paired in Android's Bluetooth settings first; listPaired() lists paired devices.
 */
@CapacitorPlugin(name = "DukaanPrinter", permissions = { @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT }) })
public class DukaanPrinterPlugin extends Plugin {

    private static final String TAG = "DukaanPrinter";
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    /** Android 12+ asks the user for "Nearby devices" before we can talk to paired devices. */
    private boolean needsPermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bluetooth") != PermissionState.GRANTED;
    }

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    @PluginMethod
    public void listPaired(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("bluetooth", call, "afterPermission");
            return;
        }
        doList(call);
    }

    @PluginMethod
    public void print(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("bluetooth", call, "afterPermission");
            return;
        }
        doPrint(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (needsPermission()) {
            call.reject("Allow 'Nearby devices' for Dukaan Partner to use the Bluetooth printer");
            return;
        }
        if ("print".equals(call.getMethodName())) doPrint(call);
        else doList(call);
    }

    @SuppressLint("MissingPermission")
    private void doList(PluginCall call) {
        BluetoothAdapter a = adapter();
        if (a == null) {
            call.reject("This phone has no Bluetooth");
            return;
        }
        if (!a.isEnabled()) {
            call.reject("Bluetooth is off. Turn it on and try again");
            return;
        }
        JSArray list = new JSArray();
        for (BluetoothDevice d : a.getBondedDevices()) {
            JSObject o = new JSObject();
            o.put("name", d.getName() == null ? "" : d.getName());
            o.put("address", d.getAddress());
            list.put(o);
        }
        JSObject r = new JSObject();
        r.put("devices", list);
        call.resolve(r);
    }

    @SuppressLint("MissingPermission")
    private void doPrint(PluginCall call) {
        String address = call.getString("address");
        String data = call.getString("data");
        if (address == null || data == null) {
            call.reject("Printer address and data are required");
            return;
        }
        BluetoothAdapter a = adapter();
        if (a == null || !a.isEnabled()) {
            call.reject("Bluetooth is off. Turn it on and try again");
            return;
        }
        final byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Invalid print data");
            return;
        }
        // Bluetooth sockets block: never on the main thread.
        new Thread(() -> {
            BluetoothSocket socket = null;
            try {
                stopScanning(a);
                BluetoothDevice device = a.getRemoteDevice(address);
                socket = connect(device);
                OutputStream out = socket.getOutputStream();
                // Small chunks: some printers drop data when sent too much at once.
                for (int i = 0; i < bytes.length; i += 512) {
                    out.write(bytes, i, Math.min(512, bytes.length - i));
                    out.flush();
                    Thread.sleep(20);
                }
                Thread.sleep(400); // let the printer take the last bytes before closing
                call.resolve();
            } catch (Exception e) {
                Log.w(TAG, "print failed", e);
                String why = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                call.reject("Couldn't reach the printer. Is it on and near the phone? (" + why + ")", e);
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (IOException ignored) {}
                }
            }
        }).start();
    }

    /**
     * A running Bluetooth scan slows down or breaks connections, so stop it if we can.
     * On Android 12+ cancelDiscovery() needs BLUETOOTH_SCAN, which this app doesn't ask for:
     * calling it anyway threw a SecurityException before every print on new phones.
     */
    @SuppressLint("MissingPermission")
    private void stopScanning(BluetoothAdapter a) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        try {
            a.cancelDiscovery();
        } catch (SecurityException ignored) {}
    }

    /** Tries the ways cheap SPP printers accept a connection, most standard first. */
    @SuppressLint("MissingPermission")
    private BluetoothSocket connect(BluetoothDevice device) throws IOException {
        IOException last;
        // 1. Standard SPP, encrypted.
        BluetoothSocket s = device.createRfcommSocketToServiceRecord(SPP);
        try {
            s.connect();
            return s;
        } catch (IOException e) {
            last = e;
            closeQuietly(s);
        }
        // 2. Many cheap printers only accept an insecure channel.
        s = device.createInsecureRfcommSocketToServiceRecord(SPP);
        try {
            s.connect();
            return s;
        } catch (IOException e) {
            last = e;
            closeQuietly(s);
        }
        // 3. Printers with a broken service record: go straight to RFCOMM channel 1.
        for (String method : new String[] { "createRfcommSocket", "createInsecureRfcommSocket" }) {
            try {
                s = (BluetoothSocket) device.getClass().getMethod(method, int.class).invoke(device, 1);
            } catch (Exception e) {
                continue; // hidden API not available on this Android version
            }
            try {
                s.connect();
                return s;
            } catch (IOException e) {
                last = e;
                closeQuietly(s);
            }
        }
        throw last;
    }

    private static void closeQuietly(BluetoothSocket s) {
        try {
            s.close();
        } catch (IOException ignored) {}
    }
}
