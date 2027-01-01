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

  /** Whether the app is in the background, where JS needs the heartbeat; the module sets it. */
  @Volatile var background = false
}

/**
 * The workout timer's foreground service (#3082). While a phase counts down it holds a partial
 * wake lock, so the phone's CPU keeps running with the screen off, and sends JS a heartbeat once a
 * second while the app is in the background. React Native pauses JS timers there, so the heartbeat
 * is what keeps the run's ticks, alerts and phase changes going. All the timer's logic stays in JS
 * (core's `reduceTimerRun`); this only keeps it awake and shows it.
 *
 * Every change reaches the service as an intent (show, stop, a button, a swipe-away), so they are
 * handled in the order they were sent, and only this service starts or stops its foreground state.
 */
class WorkoutTimerService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var wakeLock: PowerManager.WakeLock? = null

  private val heartbeat = object : Runnable {
    override fun run() {
      if (WorkoutTimerBus.background) WorkoutTimerBus.listener?.onHeartbeat()
      handler.postDelayed(this, HEARTBEAT_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_SHOW -> show(TimerContent.fromBundle(intent.getBundleExtra(EXTRA_CONTENT)) ?: latest ?: PLACEHOLDER, startId)
      ACTION_STOP -> {
        // Not stopSelf(): a show sent after this stop keeps the service going.
        foreground = false
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        keepAwake(false)
        stopSelf(startId)
      }
      ACTION_BUTTON -> {
        // A tap on a notification left from a run that has ended: nothing to act on.
        if (!foreground) return stopIdle(startId)
        val button = intent.getStringExtra(EXTRA_BUTTON) ?: return START_NOT_STICKY
        val listener = WorkoutTimerBus.listener
        if (listener == null) Log.w(TAG, "button $button tapped with no JS listening") else listener.onButton(button, System.currentTimeMillis())
      }
      ACTION_DISMISSED -> {
        if (!foreground) return stopIdle(startId)
        latest?.let { TimerNotification.post(this, it) }
      }
      else -> if (!foreground) return stopIdle(startId)
    }
    return START_NOT_STICKY
  }

  private fun show(content: TimerContent, startId: Int) {
    starting = false
    latest = content
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
    } else {
      0
    }
    try {
      ServiceCompat.startForeground(this, TimerNotification.ID, TimerNotification.build(this, content), type)
    } catch (e: RuntimeException) {
      // Refused in the background (Android 12 and later): JS tries again when the app comes back.
      Log.w(TAG, "could not show the timer notification", e)
      if (!foreground) stopSelf(startId)
      return
    }
    foreground = true
    // A paused run has nothing to move on, so it doesn't keep the phone awake.
    keepAwake(content.endsAt != null)
  }

  private fun keepAwake(on: Boolean) {
    if (on) {
      if (wakeLock == null) {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LiftingLogbook:workout-timer").apply {
          setReferenceCounted(false)
          // A run left going is released after this long even if JS never stops it.
          acquire(MAX_RUN_MS)
        }
        handler.postDelayed(heartbeat, HEARTBEAT_MS)
      }
    } else {
      handler.removeCallbacks(heartbeat)
      wakeLock?.let { if (it.isHeld) it.release() }
      wakeLock = null
    }
  }

  private fun stopIdle(startId: Int): Int {
    stopSelf(startId)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    keepAwake(false)
    foreground = false
    starting = false
    latest = null
    super.onDestroy()
  }

  companion object {
    /** Whether the service shows its notification as a foreground service now. */
    @Volatile var foreground = false
    /** Whether the module has asked Android to start the service, which hasn't shown yet. */
    @Volatile var starting = false
    /** What the notification shows now, kept so a swiped-away one comes back as it is. */
    @Volatile var latest: TimerContent? = null
    const val ACTION_SHOW = "expo.modules.workouttimer.SHOW"
    const val ACTION_STOP = "expo.modules.workouttimer.STOP"
    const val ACTION_BUTTON = "expo.modules.workouttimer.BUTTON"
    const val ACTION_DISMISSED = "expo.modules.workouttimer.DISMISSED"
    const val EXTRA_CONTENT = "content"
    const val EXTRA_BUTTON = "button"
    private const val TAG = "WorkoutTimer"
    private const val HEARTBEAT_MS = 1_000L
    private const val MAX_RUN_MS = 4L * 60 * 60 * 1000
    /** Shown only if a show arrives with no content and none before it, which JS never sends. */
    private val PLACEHOLDER = TimerContent("Workout timer", "", null, emptyList())
  }
}
