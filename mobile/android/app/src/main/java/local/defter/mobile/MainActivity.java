package local.defter.mobile;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(GitHubPlugin.class); // super.onCreate'ten önce olmalı.
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
