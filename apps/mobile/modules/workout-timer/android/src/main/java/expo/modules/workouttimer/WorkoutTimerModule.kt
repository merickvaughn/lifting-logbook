package expo.modules.workouttimer

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** One button, as JS sends it. */
class TimerButtonRecord : Record {
  @Field val id: String = ""
  @Field val label: String = ""
}

/** The notification, as JS sends it (view-models' `phoneTimerNotification`). */
class TimerContentRecord : Record {
  @Field val title: String = ""
  @Field val body: String = ""
  @Field val endsAt: Double? = null
  @Field val actions: List<TimerButtonRecord> = emptyList()

  fun toContent() = TimerContent(title, body, endsAt?.toLong(), actions.map { it.id to it.label })
}

/** One tone of a cue, as JS sends it (view-models' `TimerTone`). */
class TimerToneRecord : Record {
  @Field val hz: Double = 0.0
  @Field val at: Double = 0.0
  @Field val dur: Double = 0.0
  @Field val peak: Double = 0.0
  @Field val wave: String = "sine"
  @Field val hold: Boolean = false

  fun toTone() = TimerTone(hz, at, dur, peak, wave == "square", hold)
}

/**
 * The workout timer's native side on Android (#3082): `show` starts the foreground service or
 * updates its notification, and `stop` ends it, both as intents the service handles in order.
 * `play` sounds one of the timer's cues.
 * Its events are a notification button tapped and the service's once-a-second heartbeat.
 */
class WorkoutTimerModule : Module() {
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("WorkoutTimer")

    Events("onButton", "onHeartbeat")

    OnStartObserving {
      WorkoutTimerBus.listener = object : WorkoutTimerBus.Listener {
        override fun onButton(button: String, at: Long) {
          sendEvent("onButton", mapOf("button" to button, "at" to at.toDouble()))
        }

        override fun onHeartbeat() {
          sendEvent("onHeartbeat", mapOf<String, Any>())
        }
      }
    }

    OnStopObserving {
      WorkoutTimerBus.listener = null
    }

    OnActivityEntersForeground {
      WorkoutTimerBus.background = false
      appContext.reactContext?.let { TimerNotification.clearAlert(it) }
    }
    OnActivityEntersBackground { WorkoutTimerBus.background = true }

    // JS gone without stopping it (a reload, a crash): the run has no one to move it on.
    OnDestroy {
      appContext.reactContext?.let { stopService(it) }
    }

    Function("show") { record: TimerContentRecord ->
      val intent = Intent(context, WorkoutTimerService::class.java)
        .setAction(WorkoutTimerService.ACTION_SHOW)
        .putExtra(WorkoutTimerService.EXTRA_CONTENT, record.toContent().toBundle())
      if (WorkoutTimerService.foreground) {
        context.startService(intent)
      } else {
        WorkoutTimerService.starting = true
        // Android 12 and later refuse this from the background; JS starts it from a tap and
        // tries again when the app comes back.
        ContextCompat.startForegroundService(context, intent)
      }
    }

    Function("stop") {
      stopService(context)
    }

    // A heads-up that a phase ended while the app was in the background (#3391).
    // JS reads AppState, which can lag. The check and the post run on the main thread, where the
    // foreground callback above clears the heads-up, so a call that lands after the app is back
    // in front posts nothing rather than leave the heads-up in the shade. The context is read
    // without `context`'s throw: nothing catches a throw on the main thread, so it would crash the app.
    Function("alert") { title: String, body: String ->
      Handler(Looper.getMainLooper()).post {
        val ctx = appContext.reactContext ?: return@post
        if (WorkoutTimerBus.background) TimerNotification.alert(ctx, title, body)
      }
    }

    // A cue's tones, rendered and played here (TimerTones), with the service running or not.
    Function("play") { tones: List<TimerToneRecord>, scale: Double, session: String ->
      TimerTones.play(context, tones.map { it.toTone() }, scale, session)
    }

    // Notifications off for the app, or this channel blocked, in Android's settings.
    Function("notificationsEnabled") {
      val manager = NotificationManagerCompat.from(context)
      val channel = manager.getNotificationChannelCompat(TimerNotification.CHANNEL_ID)
      manager.areNotificationsEnabled() && (channel == null || channel.importance != NotificationManagerCompat.IMPORTANCE_NONE)
    }
  }

  private fun stopService(context: Context) {
    if (!WorkoutTimerService.foreground && !WorkoutTimerService.starting) return
    val intent = Intent(context, WorkoutTimerService::class.java).setAction(WorkoutTimerService.ACTION_STOP)
    try {
      // After any show still on its way, so a service that is starting shows first, then stops.
      context.startService(intent)
    } catch (e: IllegalStateException) {
      context.stopService(Intent(context, WorkoutTimerService::class.java))
    }
  }
}
