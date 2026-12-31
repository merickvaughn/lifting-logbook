package expo.modules.workouttimer

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.ServiceCompat

/** Hands the service's button taps and heartbeat to the module, while JS listens. */
object WorkoutTimerBus {
  interface Listener {
    fun onButton(button: String, at: Long)
    fun onHeartbeat()
  }

  @Volatile var listener: Listener? = null
}

/**
 * The workout timer's foreground service (#3082): it keeps the notification up while a run is
 * active, holds a partial wake lock so the phone's CPU keeps running with the screen off, and sends
 * JS a heartbeat once a second. React Native pauses JS timers once the app is in the background, so
 * the heartbeat is what keeps the run's ticks, alerts and phase changes going there. All the
 * timer's logic stays in JS (core's `reduceTimerRun`); this only keeps it awake and shows it.
 */
class WorkoutTimerService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var wakeLock: PowerManager.WakeLock? = null

  private val heartbeat = object : Runnable {
    override fun run() {
      WorkoutTimerBus.listener?.onHeartbeat()
      handler.postDelayed(this, HEARTBEAT_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    running = true
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LiftingLogbook:workout-timer").apply {
      setReferenceCounted(false)
      // A run left going is released after this long even if JS never stops it.
      acquire(MAX_RUN_MS)
    }
    handler.postDelayed(heartbeat, HEARTBEAT_MS)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_SHOW -> {
        val content = TimerContent.fromBundle(intent.getBundleExtra(EXTRA_CONTENT)) ?: return START_NOT_STICKY
        latest = content
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
          0
        }
        ServiceCompat.startForeground(this, TimerNotification.ID, TimerNotification.build(this, content), type)
      }
      ACTION_BUTTON -> {
        val button = intent.getStringExtra(EXTRA_BUTTON) ?: return START_NOT_STICKY
        val listener = WorkoutTimerBus.listener
        if (listener == null) Log.w(TAG, "button $button tapped with no JS listening") else listener.onButton(button, System.currentTimeMillis())
      }
      ACTION_DISMISSED -> latest?.let { TimerNotification.post(this, it) }
      // Restarted by the system with no intent: nothing to show, and JS isn't running it.
      null -> stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacks(heartbeat)
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    running = false
    latest = null
    super.onDestroy()
  }

  companion object {
    /** Whether the service is up, so the module updates its notification rather than starting it. */
    @Volatile var running = false
    /** What the notification shows now, kept so a swiped-away one comes back as it is. */
    @Volatile var latest: TimerContent? = null
    const val ACTION_SHOW = "expo.modules.workouttimer.SHOW"
    const val ACTION_BUTTON = "expo.modules.workouttimer.BUTTON"
    const val ACTION_DISMISSED = "expo.modules.workouttimer.DISMISSED"
    const val EXTRA_CONTENT = "content"
    const val EXTRA_BUTTON = "button"
    private const val TAG = "WorkoutTimer"
    private const val HEARTBEAT_MS = 1_000L
    private const val MAX_RUN_MS = 4L * 60 * 60 * 1000
  }
}
