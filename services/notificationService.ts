import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { CaiyunWeatherAlert } from '../types/weather';
import { alertTracker } from './alertTracker';

// Configure notification behavior
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

class NotificationService {
  async requestPermissions(): Promise<boolean> {
    try {
      if (Platform.OS === 'web') {
        // Request browser notification permission
        if ('Notification' in window) {
          const permission = await Notification.requestPermission();
          return permission === 'granted';
        }
        return false;
      }

      const { status } = await Notifications.requestPermissionsAsync();
      return status === 'granted';
    } catch (error) {
      console.error('Error requesting notification permissions:', error);
      return false;
    }
  }

  async notifyNewWeatherAlerts(alerts: CaiyunWeatherAlert[]): Promise<void> {
    const pending = new Set(
      await alertTracker.filterNewAlerts(alerts.map((alert) => alert.alertId)),
    );
    if (!pending.size) return;

    // A scheduled check can run before the permission prompt is answered.
    // Only remember IDs whose notification was accepted.
    if (Platform.OS === 'android') {
      const permission = await Notifications.getPermissionsAsync().catch(
        () => null,
      );
      if (!permission?.granted) return;
    }

    const sent: string[] = [];
    for (const alert of alerts) {
      if (
        pending.delete(alert.alertId) &&
        (await this.showWeatherAlert(alert))
      ) {
        sent.push(alert.alertId);
      }
    }
    if (sent.length) await alertTracker.addMultipleAlertIds(sent);
  }

  async showWeatherAlert(alert: CaiyunWeatherAlert): Promise<boolean> {
    try {
      if (Platform.OS === 'web') {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification(`${alert.title}`, {
            body: alert.description,
            icon: '/assets/images/adaptive-icon-monochrome.png',
            tag: 'weather-alert',
          });
          return true;
        }
        return false;
      }

      await Notifications.scheduleNotificationAsync({
        content: {
          title: `${alert.title}`,
          body: alert.description,
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
        },
        trigger: null, // Show immediately
      });
      return true;
    } catch (error) {
      console.error('Error showing weather alert:', error);
      return false;
    }
  }

  async showGeneralNotification(title: string, body: string): Promise<void> {
    try {
      if (Platform.OS === 'web') {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification(title, {
            body,
            icon: '/assets/images/adaptive-icon-monochrome.png',
          });
        }
        return;
      }

      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          sound: true,
        },
        trigger: null,
      });
    } catch (error) {
      console.error('Error showing notification:', error);
    }
  }
}

export const notificationService = new NotificationService();
