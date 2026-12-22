package expo.modules.weatherscheduler

import android.app.ActivityManager
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.net.ConnectivityManager
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WeatherSchedulerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WeatherScheduler")

    AsyncFunction("scheduleSummary") { delayMs: Double, onlyIfMissing: Boolean ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      SummaryJobService.schedule(context, delayMs.toLong(), onlyIfMissing)
    }.runOnQueue(Queues.MAIN)

    Function("isSummaryJobActive") { runId: String ->
      SummaryJobService.isActive(runId)
    }

    AsyncFunction("getStatus") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val scheduler = context.getSystemService(JobScheduler::class.java)
      val network = context.getSystemService(ConnectivityManager::class.java)
      val activity = context.getSystemService(ActivityManager::class.java)
      val notifications = context.getSystemService(NotificationManager::class.java)

      // Match the periodic react-native-background-fetch service. Its one-shot
      // jobs and other libraries' WorkManager jobs do not count as registration.
      val scheduled = scheduler?.allPendingJobs?.any {
        it.isPeriodic && it.service.className == "com.transistorsoft.tsbackgroundfetch.FetchJobService"
      }
      mapOf(
        "scheduled" to scheduled,
        "restricted" to (Build.VERSION.SDK_INT >= 28 && activity?.isBackgroundRestricted == true),
        "dataRestricted" to (network?.isActiveNetworkMetered == true &&
          network.restrictBackgroundStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED),
        "notificationsEnabled" to notifications?.areNotificationsEnabled()
      )
    }
  }
}
