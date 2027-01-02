package expo.modules.workouttimer

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** One tone, as JS sends it: view-models' `TimerTone`. */
data class TimerTone(val hz: Double, val at: Double, val dur: Double, val peak: Double, val square: Boolean, val hold: Boolean)

/**
 * The rest timer's sounds on the phone (#3082): renders a cue's tones to PCM and plays it. The tones
 * come from JS (view-models' `TIMER_SOUND_RECIPES`, which the web plays with Web Audio), and this
 * draws each one with the web's envelope: a 10 ms exponential rise to its peak, then an exponential
 * ring-down to silence at its end, or with `hold`, its peak held until 20 ms before the end and then
 * released. A square wave is band-limited, as Web Audio's is, and scaled to a peak of 1.
 *
 * JS decides when a cue plays, on the timer's tick (in the background, the service's heartbeat runs
 * that tick), and whether the alert mode and volume allow it. The service keeps this process alive
 * and awake, so a cue sounds with the screen off. A new cue silences the one still playing, as on the
 * web, so two never add up past full scale.
 */
object TimerTones {
  private const val TAG = "WorkoutTimer"
  private const val RATE = 48_000
  /** Web Audio's exponential ramps can't reach zero, so the web's end here; so do these. */
  private const val FLOOR = 0.0001
  private const val RISE = 0.01
  private const val RELEASE = 0.02

  /**
   * How long focus is kept after a cue ends, so a countdown's ticks (a second apart) and the end
   * sound after them duck or pause the music once, not once a tick.
   */
  private const val FOCUS_HOLD_MS = 1_500L
  /** Rendered cues kept for reuse: the recipes are fixed, so a few volumes of each is plenty. */
  private const val CACHE_SIZE = 64

  /** Renders and plays in order, off the JS thread, and releases each track once it has played. */
  private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "workout-timer-tones") }
  // All state below is touched only on `worker`.
  private var track: AudioTrack? = null
  private var release: ScheduledFuture<*>? = null
  private var focusRelease: ScheduledFuture<*>? = null
  private var focus: Any? = null
  private var focusGain = 0
  private val rendered = LinkedHashMap<Pair<List<TimerTone>, Double>, ShortArray>()
  private val squares = HashMap<Double, DoubleArray>()

  /**
   * Plays `tones` at `scale` (the volume, 0 to 1). `session` is the timer's With music playing
   * setting: `mix` plays over music, `duck` lowers it while the cue plays, `through` pauses it.
   */
  fun play(context: Context, tones: List<TimerTone>, scale: Double, session: String) {
    val app = context.applicationContext
    worker.execute {
      var next: AudioTrack? = null
      try {
        val pcm = cached(tones, scale)
        if (pcm.isEmpty()) return@execute
        stopCurrent()
        focusRelease?.cancel(false)
        focusRelease = null
        next = AudioTrack.Builder()
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build(),
          )
          .setAudioFormat(
            AudioFormat.Builder()
              .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
              .setSampleRate(RATE)
              .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
              .build(),
          )
          .setTransferMode(AudioTrack.MODE_STATIC)
          .setBufferSizeInBytes(pcm.size * 2)
          .build()
        next.write(pcm, 0, pcm.size)
        // Focus only once the track is built, so a refused track never leaves the music paused.
        requestFocus(app, session)
        next.play()
        track = next
        val playing = next
        val millis = pcm.size * 1000L / RATE + 100
        release = worker.schedule({ if (track === playing) stopCurrent() }, millis, TimeUnit.MILLISECONDS)
        focusRelease = worker.schedule({ if (track == null) abandonFocus(app) }, millis + FOCUS_HOLD_MS, TimeUnit.MILLISECONDS)
      } catch (e: Exception) {
        // A sound is an alert on top of the timer; a refused track must not stop the run, or keep
        // the music lowered or paused.
        Log.w(TAG, "could not play a timer sound", e)
        if (next != null && track !== next) next.release()
        stopCurrent()
        abandonFocus(app)
      }
    }
  }

  /** Silences the cue still playing. Android ramps a volume change, so this doesn't click. */
  private fun stopCurrent() {
    release?.cancel(false)
    release = null
    track?.let {
      try {
        it.setVolume(0f)
        it.stop()
      } catch (e: IllegalStateException) {
        // Already stopped.
      }
      it.release()
    }
    track = null
  }

  /** Asks for focus unless the same kind is already held from the cue before. */
  private fun requestFocus(context: Context, session: String) {
    val gain = when (session) {
      "duck" -> AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
      "through" -> AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
      else -> return abandonFocus(context) // Mixes with music: asks nothing of other apps.
    }
    if (focus != null && focusGain == gain) return
    abandonFocus(context)
    focusGain = gain
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val request = AudioFocusRequest.Builder(gain)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        .build()
      audio.requestAudioFocus(request)
      focus = request
    } else {
      @Suppress("DEPRECATION")
      audio.requestAudioFocus(null, AudioManager.STREAM_MUSIC, gain)
      focus = Unit
    }
  }

  private fun abandonFocus(context: Context) {
    val held = focus ?: return
    focus = null
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && held is AudioFocusRequest) {
      audio.abandonAudioFocusRequest(held)
    } else {
      @Suppress("DEPRECATION")
      audio.abandonAudioFocus(null)
    }
  }

  /** A cue rendered once per volume: a countdown tick is the same samples every second. */
  private fun cached(tones: List<TimerTone>, scale: Double): ShortArray {
    val key = tones to scale
    rendered[key]?.let { return it }
    val pcm = render(tones, scale)
    if (rendered.size >= CACHE_SIZE) rendered.remove(rendered.keys.first())
    rendered[key] = pcm
    return pcm
  }

  /** The cue as 16-bit mono samples: every tone mixed, clamped to full scale. */
  private fun render(tones: List<TimerTone>, scale: Double): ShortArray {
    if (tones.isEmpty() || scale <= 0) return ShortArray(0)
    val seconds = tones.maxOf { it.at + it.dur }
    val mix = DoubleArray((seconds * RATE).toInt() + 1)
    for (tone in tones) addTone(mix, tone, scale)
    return ShortArray(mix.size) { (max(-1.0, min(1.0, mix[it])) * Short.MAX_VALUE).toInt().toShort() }
  }

  private fun addTone(mix: DoubleArray, tone: TimerTone, scale: Double) {
    if (tone.dur <= 0) return
    val peak = max(FLOOR, tone.peak * scale)
    val first = (tone.at * RATE).toInt()
    val count = (tone.dur * RATE).toInt()
    val table = if (tone.square) squareTable(tone.hz) else null
    val step = tone.hz / RATE
    var phase = 0.0
    for (i in 0 until count) {
      val at = first + i
      if (at >= mix.size) break
      val wave = if (table == null) sin(2 * PI * phase) else lookup(table, phase)
      mix[at] += wave * gain(i.toDouble() / RATE, tone, peak)
      phase += step
      phase -= floor(phase)
    }
  }

  /** The web's gain automation for one tone, `t` seconds after it starts. */
  private fun gain(t: Double, tone: TimerTone, peak: Double): Double {
    if (t < RISE) return FLOOR * (peak / FLOOR).pow(t / RISE)
    val fadeFrom = if (tone.hold) max(RISE, tone.dur - RELEASE) else RISE
    if (t < fadeFrom) return peak
    val span = tone.dur - fadeFrom
    if (span <= 0) return FLOOR
    return peak * (FLOOR / peak).pow(min(1.0, (t - fadeFrom) / span))
  }

  private const val TABLE_SIZE = 4096

  /** One cycle of a square wave with the odd harmonics below half the sample rate, peaking at 1. */
  private fun squareTable(hz: Double): DoubleArray = squares.getOrPut(hz) { buildSquareTable(hz) }

  private fun buildSquareTable(hz: Double): DoubleArray {
    val harmonics = max(1, floor((RATE / 2.0) / hz).toInt())
    val table = DoubleArray(TABLE_SIZE) { i ->
      val x = 2 * PI * i / TABLE_SIZE
      var sum = 0.0
      var k = 1
      while (k <= harmonics) {
        sum += sin(k * x) / k
        k += 2
      }
      sum
    }
    val top = table.maxOf { kotlin.math.abs(it) }
    return DoubleArray(TABLE_SIZE) { table[it] / top }
  }

  private fun lookup(table: DoubleArray, phase: Double): Double {
    val position = phase * TABLE_SIZE
    val i = position.toInt() % TABLE_SIZE
    val fraction = position - floor(position)
    return table[i] + (table[(i + 1) % TABLE_SIZE] - table[i]) * fraction
  }
}
