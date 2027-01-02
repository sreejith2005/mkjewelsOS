@file:Suppress("UNUSED_PARAMETER", "unused")
package com.jewelos.mobile.recorder
import java.util.TreeMap
import org.json.JSONObject
/** The same promises as the encrypted queue on the phone (RecorderQueueTest.kt tests that one), in memory. */
class RecorderQueue(context: android.content.Context) {
  @Synchronized fun read(name: String) = chunks[name.removePrefix("chunk-").toInt()]
  @Synchronized fun metadata(): JSONObject? = held?.let { JSONObject(it) }
  @Synchronized fun metadata(value: JSONObject) { held = value.toString() }
  @Synchronized fun sequences() = chunks.keys.toList()
  @Synchronized fun queuedBytes() = chunks.values.sumOf { it.size + 28L }
  @Synchronized fun append(sequence: Int, bytes: ByteArray) { require(sequence !in chunks) { "sequence_conflict" }; chunks[sequence] = bytes.copyOf() }
  @Synchronized fun acknowledge(sequence: Int) { require(metadata()!!.getInt("sequence") > sequence); chunks.remove(sequence) }
  @Synchronized fun clearCompleted() { require(chunks.isEmpty()); held = null }
  companion object { private val chunks = TreeMap<Int, ByteArray>(); private var held: String? = null }
}
object RecorderModule { @Volatile var emitter: ((JSONObject) -> Unit)? = null }
