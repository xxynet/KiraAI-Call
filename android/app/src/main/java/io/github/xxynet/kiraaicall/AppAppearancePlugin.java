package io.github.xxynet.kiraaicall;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AppAppearance")
public class AppAppearancePlugin extends Plugin {
    @PluginMethod
    public void ready(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).revealApp();
            call.resolve();
        });
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        String mode = call.getString("mode", "system");
        if (!mode.equals("system") && !mode.equals("light") && !mode.equals("dark")) {
            call.reject("Invalid appearance mode");
            return;
        }
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).setAppearanceMode(mode);
            call.resolve();
        });
    }
}
