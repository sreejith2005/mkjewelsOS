@file:Suppress("UNUSED_PARAMETER", "unused")
// A handler with a clock that the test turns, and a socket that only remembers what was sent.
package android.os
class Handler { private class Job(val at: Long, val work: Runnable); private val jobs = ArrayList<Job>(); var now = 0L
  fun post(work: Runnable) = postDelayed(work, 0); fun postDelayed(work: Runnable, ms: Long): Boolean { jobs.add(Job(now + ms, work)); return true }
  fun removeCallbacks(work: Runnable) { jobs.removeAll { it.work === work } }
  fun run(ms: Long) { val end = now + ms; while (true) { val next = jobs.filter { it.at <= end }.minByOrNull { it.at } ?: break; jobs.remove(next); now = maxOf(now, next.at); next.work.run() }; now = end } }
