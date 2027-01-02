@file:Suppress("UNUSED_PARAMETER", "unused")
package android.media
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
object MediaRecorder { object AudioSource { const val MIC = 1 } }
class AudioFormat { class Builder { fun setEncoding(i: Int) = this; fun setSampleRate(i: Int) = this; fun setChannelMask(i: Int) = this; fun build() = AudioFormat() }
  companion object { const val ENCODING_PCM_16BIT = 2; const val CHANNEL_IN_MONO = 16 } }
class AudioAttributes { class Builder { fun setUsage(i: Int) = this; fun setContentType(i: Int) = this; fun build() = AudioAttributes() }
  companion object { const val USAGE_VOICE_COMMUNICATION = 2; const val CONTENT_TYPE_SPEECH = 1 } }
class AudioFocusRequest { class Builder(i: Int) { fun setAudioAttributes(a: AudioAttributes) = this; fun setOnAudioFocusChangeListener(l: (Int) -> Unit, h: android.os.Handler) = this; fun build() = AudioFocusRequest() } }
class AudioRecordingConfiguration { val clientAudioSessionId = 0; val isClientSilenced = false }
class AudioManager { fun requestAudioFocus(f: AudioFocusRequest) = if (busy) 0 else 1; fun abandonAudioFocusRequest(f: AudioFocusRequest) = 1
  abstract class AudioRecordingCallback { open fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {} }
  companion object { @Volatile var busy = false; const val AUDIOFOCUS_GAIN_TRANSIENT = 2; const val AUDIOFOCUS_REQUEST_GRANTED = 1 } }
/** A microphone that is slow to close. Every sample it gives is numbered, so a lost one is noticed. */
class AudioRecord private constructor() {
  @Volatile private var on = false; val state = 1; val audioSessionId = 1
  fun registerAudioRecordingCallback(e: java.util.concurrent.Executor, c: AudioManager.AudioRecordingCallback) {}
  fun startRecording() { check(open.incrementAndGet() == 1) { "two microphones at once" }; on = true }
  fun stop() { on = false }
  fun release() { Thread.sleep(closing); open.decrementAndGet() }
  fun read(into: ByteArray, at: Int, room: Int, mode: Int): Int {
    Thread.sleep(3); if (!on) return -3
    val n = minOf(room, 3200) / 2
    for (i in 0 until n) { val v = given.getAndIncrement().toInt(); into[at + 2 * i] = v.toByte(); into[at + 2 * i + 1] = (v shr 8).toByte() }
    return 2 * n
  }
  class Builder { fun setAudioSource(i: Int) = this; fun setAudioFormat(f: AudioFormat) = this; fun setBufferSizeInBytes(i: Int) = this; fun build() = AudioRecord() }
  companion object { @Volatile var closing = 0L; val open = AtomicInteger(); val given = AtomicLong(); const val STATE_INITIALIZED = 1; const val READ_BLOCKING = 0
    fun getMinBufferSize(a: Int, b: Int, c: Int) = 1280 }
}
