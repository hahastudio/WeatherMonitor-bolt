import React, { useState, useEffect } from 'react';
import {
  AppState,
  Platform,
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import {
  Activity,
  CircleCheck as CheckCircle,
  Circle as XCircle,
  Clock,
  Trash2,
  RefreshCw,
  MousePointer,
  Smartphone,
  Cloud,
  Globe,
  Sparkles,
} from 'lucide-react-native';
import { useWeather } from '../contexts/WeatherContext';
import {
  getWeatherSchedulerStatus,
  type WeatherSchedulerStatus,
} from '../modules/weather-scheduler';
import { apiLogger, ApiLogEntry, ApiLogSummary } from '../services/apiLogger';
import {
  type BackgroundCheck,
  loadBackgroundCheck,
} from '../utils/weatherStorage';

const backgroundResults: Record<BackgroundCheck['result'], string> = {
  'registration-failed': 'Could not schedule background updates',
  started: 'Started, no completion recorded yet',
  foreground: 'Skipped while the app was open',
  busy: 'Another refresh was in progress',
  fresh: 'Weather was still fresh',
  'no-location': 'Location unavailable',
  'no-key': 'OpenWeather API key missing',
  updated: 'Weather updated and alerts checked',
  'weather-only': 'Weather updated, alert check failed',
  failed: 'Weather update failed',
  timeout: 'Background check timed out',
};

interface ApiLogViewerProps {
  onClear: () => void;
  logVersion: number;
}

export const ApiLogViewer: React.FC<ApiLogViewerProps> = ({
  onClear,
  logVersion,
}) => {
  const { theme } = useWeather();
  const [logs, setLogs] = useState<ApiLogEntry[]>([]);
  const [summary, setSummary] = useState<ApiLogSummary | null>(null);
  const [lastCheck, setLastCheck] = useState<BackgroundCheck | null>(null);
  const [scheduler, setScheduler] = useState<WeatherSchedulerStatus | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setRefresh((n) => n + 1);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [logsData, summaryData, check, status] = await Promise.all([
          apiLogger.getLogs(),
          apiLogger.getLogsSummary(),
          loadBackgroundCheck(),
          getWeatherSchedulerStatus(),
        ]);
        if (!active) return;
        setLogs(logsData);
        setSummary(summaryData);
        setLastCheck(check);
        setScheduler(status);
      } catch (error) {
        console.error('Failed to load API logs:', error);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [logVersion, refresh]);

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.background,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: theme.divider,
    },
    title: {
      color: theme.text,
      fontSize: 20,
      fontWeight: '600',
      flex: 1,
    },
    actionsSection: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      alignItems: 'center',
      paddingVertical: 12,
      marginBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: theme.divider,
    },
    actionButtonContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      paddingHorizontal: 20,
      backgroundColor: theme.surface,
      borderRadius: 20,
    },
    actionButtonText: {
      color: theme.text,
      marginLeft: 10,
      fontSize: 14,
      fontWeight: '600',
    },
    content: {
      flex: 1,
      paddingHorizontal: 20,
    },
    summaryCard: {
      backgroundColor: theme.surface,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      padding: 16,
      marginVertical: 16,
    },
    summaryTitle: {
      color: theme.text,
      fontSize: 16,
      fontWeight: '600',
      marginBottom: 12,
    },
    summaryGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
    },
    summaryItem: {
      width: '48%',
      marginBottom: 12,
    },
    summaryLabel: {
      color: theme.textSecondary,
      fontSize: 12,
      marginBottom: 4,
    },
    summaryValue: {
      color: theme.text,
      fontSize: 18,
      fontWeight: '700',
    },
    triggerSection: {
      marginTop: 16,
      paddingTop: 16,
      borderTopWidth: 1,
      borderTopColor: theme.divider,
    },
    triggerItem: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 4,
    },
    triggerLabel: {
      color: theme.textSecondary,
      fontSize: 14,
      flexDirection: 'row',
      alignItems: 'center',
    },
    triggerValue: {
      color: theme.text,
      fontSize: 14,
      fontWeight: '600',
    },
    providerSection: {
      marginTop: 16,
      paddingTop: 16,
      borderTopWidth: 1,
      borderTopColor: theme.divider,
    },
    sectionTitle: {
      color: theme.text,
      fontSize: 18,
      fontWeight: '600',
      marginBottom: 12,
    },
    logItem: {
      backgroundColor: theme.surface,
      borderRadius: 8,
      padding: 12,
      marginBottom: 8,
      borderLeftWidth: 4,
    },
    logItemSuccess: {
      borderLeftColor: '#4CAF50',
    },
    logItemError: {
      borderLeftColor: '#F44336',
    },
    logHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 4,
    },
    logEndpoint: {
      color: theme.text,
      fontSize: 14,
      fontWeight: '600',
      flex: 1,
    },
    logTime: {
      color: theme.textSecondary,
      fontSize: 12,
    },
    logDetails: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    logTrigger: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    logTriggerText: {
      color: theme.textSecondary,
      fontSize: 12,
      marginLeft: 4,
    },
    logProvider: {
      flexDirection: 'row',
      alignItems: 'center',
      marginLeft: 12,
    },
    logProviderText: {
      color: theme.textSecondary,
      fontSize: 12,
      marginLeft: 4,
    },
    logStatus: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    logStatusText: {
      fontSize: 12,
      marginLeft: 4,
      fontWeight: '500',
    },
    logStatusSuccess: {
      color: theme.text,
    },
    logStatusError: {
      color: theme.text,
    },
    emptyState: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 40,
    },
    emptyText: {
      color: theme.textSecondary,
      fontSize: 16,
      textAlign: 'center',
      marginTop: 12,
    },
    loadingText: {
      color: theme.textSecondary,
      fontSize: 16,
      textAlign: 'center',
      marginTop: 20,
    },
  });

  const getTriggerIcon = (trigger: ApiLogEntry['trigger']) => {
    switch (trigger) {
      case 'manual':
        return <MousePointer size={12} color={theme.textSecondary} />;
      case 'auto':
        return <Clock size={12} color={theme.textSecondary} />;
      case 'tab_switch':
        return <Activity size={12} color={theme.textSecondary} />;
      case 'app_start':
        return <Smartphone size={12} color={theme.textSecondary} />;
      default:
        return <Activity size={12} color={theme.textSecondary} />;
    }
  };

  const getProviderIcon = (provider: ApiLogEntry['provider']) => {
    switch (provider) {
      case 'openweather':
        return <Cloud size={12} color={theme.textSecondary} />;
      case 'caiyun':
        return <Globe size={12} color={theme.textSecondary} />;
      case 'gemini':
        return <Sparkles size={12} color={theme.textSecondary} />;
      default:
        return <Activity size={12} color={theme.textSecondary} />;
    }
  };

  const formatTriggerLabel = (trigger: ApiLogEntry['trigger']) => {
    switch (trigger) {
      case 'manual':
        return 'Manual Refresh';
      case 'auto':
        return 'Auto Refresh';
      case 'tab_switch':
        return 'Tab Switch';
      case 'app_start':
        return 'App Start';
      default:
        return trigger;
    }
  };

  const formatProviderLabel = (provider: ApiLogEntry['provider']) => {
    switch (provider) {
      case 'openweather':
        return 'OpenWeather';
      case 'caiyun':
        return 'Caiyun';
      case 'gemini':
        return 'Gemini AI';
      default:
        return provider;
    }
  };

  const formatTime = (timestamp: number) => {
    return new Date(timestamp).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  };

  const formatResponseTime = (responseTime?: number) => {
    if (!responseTime || isNaN(responseTime)) return '';
    return responseTime < 1000
      ? `${responseTime}ms`
      : `${(responseTime / 1000).toFixed(1)}s`;
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>API Request Log</Text>
        </View>
        <Text style={styles.loadingText}>Loading API logs...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>API Request Log</Text>
      </View>

      <ScrollView style={styles.content}>
        <View style={styles.actionsSection}>
          <TouchableOpacity
            testID="refresh-button"
            style={styles.actionButtonContainer}
            onPress={() => setRefresh((n) => n + 1)}
          >
            <RefreshCw size={20} color={theme.primary} />
            <Text style={styles.actionButtonText}>Refresh</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="clear-logs-button"
            style={styles.actionButtonContainer}
            onPress={onClear}
          >
            <Trash2 size={20} color={theme.accent} />
            <Text style={styles.actionButtonText}>Clear Logs</Text>
          </TouchableOpacity>
        </View>

        {Platform.OS !== 'web' && (
          <View>
            <Text style={styles.summaryLabel}>
              Background weather
              {lastCheck && ` · ${formatTime(lastCheck.timestamp)}`}
            </Text>
            <Text style={styles.triggerValue}>
              {lastCheck
                ? backgroundResults[lastCheck.result]
                : 'No background check recorded'}
            </Text>
            {scheduler?.scheduled != null && (
              <Text style={styles.triggerLabel}>
                {scheduler.scheduled
                  ? 'Android has a scheduled weather check'
                  : 'No weather check is scheduled in Android'}
              </Text>
            )}
            {scheduler?.restricted && (
              <Text style={styles.triggerLabel}>
                Android restricts background activity for this app. Check its
                battery settings.
              </Text>
            )}
            {scheduler?.dataRestricted && (
              <Text style={styles.triggerLabel}>
                Android blocks background data on this network. Check the app’s
                data usage settings.
              </Text>
            )}
            {scheduler?.notificationsEnabled === false && (
              <Text style={styles.triggerLabel}>
                Android notifications are off for this app.
              </Text>
            )}
          </View>
        )}

        {summary && (
          <View testID="summary-card" style={styles.summaryCard}>
            <Text style={styles.summaryTitle}>Last 48 Hours Summary</Text>

            <View style={styles.summaryGrid}>
              <View style={styles.summaryItem}>
                <Text style={styles.summaryLabel}>Total Requests</Text>
                <Text style={styles.summaryValue}>{summary.totalRequests}</Text>
              </View>

              <View style={styles.summaryItem}>
                <Text style={styles.summaryLabel}>Success Rate</Text>
                <Text style={styles.summaryValue}>
                  {summary.totalRequests > 0
                    ? Math.round(
                        (summary.successfulRequests / summary.totalRequests) *
                          100,
                      )
                    : 0}
                  %
                </Text>
              </View>

              <View style={styles.summaryItem}>
                <Text style={styles.summaryLabel}>Failed Requests</Text>
                <Text style={styles.summaryValue}>
                  {summary.failedRequests}
                </Text>
              </View>

              <View style={styles.summaryItem}>
                <Text style={styles.summaryLabel}>Avg Response</Text>
                <Text style={styles.summaryValue}>
                  {formatResponseTime(summary.averageResponseTime || 0)}
                </Text>
              </View>
            </View>

            <View style={styles.triggerSection}>
              <Text style={[styles.summaryLabel, { marginBottom: 8 }]}>
                Requests by Trigger
              </Text>

              {Object.entries(summary.requestsByTrigger).map(
                ([trigger, count]) => (
                  <View key={trigger} style={styles.triggerItem}>
                    <View style={styles.triggerLabel}>
                      {getTriggerIcon(trigger as ApiLogEntry['trigger'])}
                      <Text style={[styles.triggerLabel, { marginLeft: 6 }]}>
                        {formatTriggerLabel(trigger as ApiLogEntry['trigger'])}
                      </Text>
                    </View>
                    <Text style={styles.triggerValue}>{count}</Text>
                  </View>
                ),
              )}
            </View>

            <View style={styles.providerSection}>
              <Text style={[styles.summaryLabel, { marginBottom: 8 }]}>
                Requests by Provider
              </Text>

              {Object.entries(summary.requestsByProvider).map(
                ([provider, count]) => (
                  <View key={provider} style={styles.triggerItem}>
                    <View style={styles.triggerLabel}>
                      {getProviderIcon(provider as ApiLogEntry['provider'])}
                      <Text style={[styles.triggerLabel, { marginLeft: 6 }]}>
                        {formatProviderLabel(
                          provider as ApiLogEntry['provider'],
                        )}
                      </Text>
                    </View>
                    <Text style={styles.triggerValue}>{count}</Text>
                  </View>
                ),
              )}
            </View>
          </View>
        )}

        <Text style={styles.sectionTitle}>Recent Requests</Text>

        {logs.length === 0 ? (
          <View style={styles.emptyState}>
            <Activity size={48} color={theme.textSecondary} />
            <Text style={styles.emptyText}>
              No API requests logged yet.{'\n'}
              Requests will appear here as you use the app.
            </Text>
          </View>
        ) : (
          <View testID="log-list">
            {logs.slice(0, 50).map((log) => (
              <View
                key={log.id}
                style={[
                  styles.logItem,
                  log.status === 'success'
                    ? styles.logItemSuccess
                    : styles.logItemError,
                ]}
              >
                <View style={styles.logHeader}>
                  <Text style={styles.logEndpoint}>{log.endpoint}</Text>
                  <Text style={styles.logTime}>
                    {formatTime(log.timestamp)}
                  </Text>
                </View>

                <View style={styles.logDetails}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <View style={styles.logTrigger}>
                      {getTriggerIcon(log.trigger)}
                      <Text style={styles.logTriggerText}>
                        {formatTriggerLabel(log.trigger)}
                      </Text>
                    </View>

                    <View style={styles.logProvider}>
                      {getProviderIcon(log.provider)}
                      <Text style={styles.logProviderText}>
                        {formatProviderLabel(log.provider)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.logStatus}>
                    {log.status === 'success' ? (
                      <CheckCircle size={12} color={theme.success} />
                    ) : (
                      <XCircle size={12} color={theme.danger} />
                    )}
                    <Text
                      style={[
                        styles.logStatusText,
                        log.status === 'success'
                          ? styles.logStatusSuccess
                          : styles.logStatusError,
                      ]}
                    >
                      {log.status === 'success'
                        ? formatResponseTime(log.responseTime)
                        : 'Error'}
                    </Text>
                  </View>
                </View>

                {log.error && (
                  <Text
                    style={[
                      styles.logTriggerText,
                      { marginTop: 4, color: theme.text },
                    ]}
                  >
                    {log.error}
                  </Text>
                )}
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
};
