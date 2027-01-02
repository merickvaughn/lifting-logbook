package expo.modules.workouttimer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat

/** What the notification shows, as JS sends it (view-models' `phoneTimerNotification`). */
data class TimerContent(
  val title: String,
  val body: String,
  /** Epoch ms the phase ends, for the live countdown; null while paused. */
  val endsAt: Long?,
  /** Button ids in order, each with its label: "pause" to "Pause". */
  val actions: List<Pair<String, String>>,
) {
  fun toBundle(): Bundle = Bundle().apply {
    putString("title", title)
    putString("body", body)
    if (endsAt != null) putLong("endsAt", endsAt)
    putStringArray("actionIds", actions.map { it.first }.toTypedArray())
    putStringArray("actionLabels", actions.map { it.second }.toTypedArray())
  }

  companion object {
    fun fromBundle(bundle: Bundle?): TimerContent? {
      if (bundle == null) return null
      val title = bundle.getString("title") ?: return null
      val ids = bundle.getStringArray("actionIds") ?: emptyArray()
      val labels = bundle.getStringArray("actionLabels") ?: emptyArray()
      return TimerContent(
        title = title,
        body = bundle.getString("body") ?: "",
        endsAt = if (bundle.containsKey("endsAt")) bundle.getLong("endsAt") else null,
        actions = ids.zip(labels),
      )
    }
  }
}

/** Builds and posts the one timer notification; shared by the service and the module. */
object TimerNotification {
  const val ID = 30820
  const val CHANNEL_ID = "workout-timer"
  /** Each button id's pending-intent request code (view-models' `PHONE_TIMER_ACTIONS`). */
  private val BUTTON_CODES = mapOf("pause" to 10, "resume" to 11, "skip" to 12, "add30" to 13)

  /** Low importance: the notification updates at every phase without a sound of its own. */
  fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(CHANNEL_ID, "Workout timer", NotificationManager.IMPORTANCE_LOW).apply {
      description = "The phase and its time left while a workout timer runs"
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    manager.createNotificationChannel(channel)
  }

  fun build(context: Context, content: TimerContent): Notification {
    ensureChannel(context)
    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.workout_timer_notification)
      .setContentTitle(content.title)
      .setContentText(content.body)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(openAppIntent(context))
      // Android 14 lets a lifter swipe even this away: the service posts it again (#3082).
      .setDeleteIntent(serviceIntent(context, WorkoutTimerService.ACTION_DISMISSED, null, 1))
    if (content.endsAt != null) {
      // Down to the end, then up from it: past the end, a countdown would show the overtime as
      // "−00:30", which reads as time left. The title says "ended" from then on, so the
      // notification is posted again as the phase runs over.
      val counting = content.endsAt > System.currentTimeMillis()
      builder.setWhen(content.endsAt).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(counting)
    } else {
      builder.setShowWhen(false)
    }
    content.actions.forEachIndexed { index, (id, label) ->
      // One pending intent per button id, not per position: Pause and Resume share a position,
      // and a tap on a Pause not yet redrawn must still arrive as "pause".
      val requestCode = BUTTON_CODES[id] ?: (20 + index)
      builder.addAction(0, label, serviceIntent(context, WorkoutTimerService.ACTION_BUTTON, id, requestCode))
    }
    return builder.build()
  }

  fun post(context: Context, content: TimerContent) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    manager.notify(ID, build(context, content))
  }

  /** The heads-up at a phase end in the background (#3391): one at a time, the latest replacing it. */
  const val ALERT_ID = 30821
  const val ALERT_CHANNEL_ID = "workout-timer-alerts"

  /**
   * High importance, so it pops up over the screen and shows on the lock screen. No sound or
   * vibration of its own: the run already vibrates and speaks at each phase end (#3551), as the
   * lifter's alert settings choose, so the channel would only double them.
   */
  private fun ensureAlertChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(ALERT_CHANNEL_ID) != null) return
    val channel = NotificationChannel(ALERT_CHANNEL_ID, "Timer alerts", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "A phase of the workout timer ended while the app was in the background"
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    manager.createNotificationChannel(channel)
  }

  /** Posts the heads-up, replacing one still showing; a tap brings the app back. */
  fun alert(context: Context, title: String, body: String) {
    ensureAlertChannel(context)
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val notification = NotificationCompat.Builder(context, ALERT_CHANNEL_ID)
      .setSmallIcon(R.drawable.workout_timer_notification)
      .setContentTitle(title)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      // Not setSilent: it keeps a notification from alerting at all, so no heads-up. The channel
      // itself has no sound or vibration; below Android 8 these defaults say the same. Android 7
      // may then not pop it up (a heads-up there wants sound or vibration); it still shows in the
      // shade, and the run's own buzz and voice still sound. Accepted rather than double the buzz.
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setDefaults(0)
      .setSound(null)
      .setVibrate(null)
      .setAutoCancel(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(openAppIntent(context))
      .build()
    manager.notify(ALERT_ID, notification)
  }

  /** Back in the app, the heads-up has said its piece. */
  fun clearAlert(context: Context) {
    context.getSystemService(NotificationManager::class.java)?.cancel(ALERT_ID)
  }

  /** A tap on the notification brings the app back as the lifter left it. */
  private fun openAppIntent(context: Context): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun serviceIntent(context: Context, action: String, button: String?, requestCode: Int): PendingIntent {
    val intent = Intent(context, WorkoutTimerService::class.java).setAction(action)
    if (button != null) intent.putExtra(WorkoutTimerService.EXTRA_BUTTON, button)
    return PendingIntent.getService(context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}
