package expo.modules.weatherscheduler

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.ConnectivityManager
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.util.UUID

// A manual generation can outlast the background-fetch plugin's short timeout.
// JobScheduler owns the wake lock and can stop and redeliver this one-shot job.
class SummaryJobService : JobService(), ReactInstanceEventListener, HeadlessJsTaskEventListener {
  private val host get() = checkNotNull((application as ReactApplication).reactHost)
  private var params: JobParameters? = null
  private var tasks: HeadlessJsTaskContext? = null
  private var taskId: Int? = null

  override fun onStartJob(params: JobParameters): Boolean {
    // An override deadline allows Android to relax the network constraint.
    // Defer without starting React or spending an attempt while offline.
    if (params.isOverrideDeadlineExpired &&
      getSystemService(ConnectivityManager::class.java).activeNetwork == null) {
      jobFinished(params, true)
      return true
    }
    this.params = params
    activeRun = UUID.randomUUID().toString()
    val context = host.currentReactContext
    if (context != null && context.hasActiveReactInstance()) {
      onReactContextInitialized(context)
    } else {
      host.addReactInstanceEventListener(this)
      host.start()
    }
    return true
  }

  override fun onReactContextInitialized(context: ReactContext) {
    host.removeReactInstanceEventListener(this)
    if (params == null || taskId != null) return
    val data = Arguments.createMap().apply { putString("runId", activeRun) }
    val manager = HeadlessJsTaskContext.getInstance(context)
    tasks = manager
    manager.addTaskEventListener(this)
    taskId = manager.startTask(HeadlessJsTaskConfig("WeatherSummary", data, 0L, true))
  }

  override fun onHeadlessJsTaskStart(taskId: Int) = Unit

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId != taskId) return
    val job = params ?: return
    val delay = nextDelay
    detach()
    jobFinished(job, false)
    if (delay != null) schedule(this, delay)
  }

  override fun onStopJob(params: JobParameters): Boolean {
    val run = activeRun
    detach()
    host.currentReactContext?.emitDeviceEvent("WeatherSummaryStopped", run)
    return true
  }

  private fun detach() {
    host.removeReactInstanceEventListener(this)
    tasks?.removeTaskEventListener(this)
    tasks = null
    params = null
    taskId = null
    activeRun = null
    nextDelay = null
  }

  companion object {
    private const val JOB_ID = 784623
    @Volatile private var activeRun: String? = null
    private var nextDelay: Long? = null

    fun isActive(runId: String) = activeRun == runId

    // Only called on the main thread. Replacing a running JobInfo would stop it.
    fun schedule(context: Context, delayMs: Long, onlyIfMissing: Boolean = false): Boolean {
      if (activeRun != null) {
        if (!onlyIfMissing) nextDelay = delayMs
        return true
      }
      val scheduler = context.getSystemService(JobScheduler::class.java)
      if (onlyIfMissing && scheduler.getPendingJob(JOB_ID) != null) return true
      val delay = delayMs.coerceAtLeast(0L)
      val info = JobInfo.Builder(JOB_ID, ComponentName(context, SummaryJobService::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setMinimumLatency(delay)
        // A lone network job without a deadline can sit ready for batching.
        .setOverrideDeadline(delay + 60_000L)
        .setPersisted(true)
        .build()
      return scheduler.schedule(info) == JobScheduler.RESULT_SUCCESS
    }
  }
}
