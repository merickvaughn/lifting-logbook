package expo.modules.workouttimer

import android.content.Intent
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

/**
 * The workout timer's native side on Android (#3082): `show` starts the foreground service, or
 * updates its notification; `stop` ends it. Its events are a notification button tapped and the
 * service's once-a-second heartbeat.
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

    Function("show") { record: TimerContentRecord ->
      val content = record.toContent()
      if (WorkoutTimerService.running) {
        WorkoutTimerService.latest = content
        TimerNotification.post(context, content)
      } else {
        val intent = Intent(context, WorkoutTimerService::class.java)
          .setAction(WorkoutTimerService.ACTION_SHOW)
          .putExtra(WorkoutTimerService.EXTRA_CONTENT, content.toBundle())
        // Android 12 and later refuse this from the background; JS starts it from a tap.
        ContextCompat.startForegroundService(context, intent)
      }
    }

    Function("stop") {
      context.stopService(Intent(context, WorkoutTimerService::class.java))
    }
  }
}
