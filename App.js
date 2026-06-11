import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dimensions,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { BarChart } from 'react-native-chart-kit';

const DAILY_TARGET_ML = 1500;
const STORAGE_KEY = '@hydration_history';
const REMINDERS_KEY = '@reminder_response_count';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

function getDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function normalizeHour(timestamp) {
  const date = new Date(timestamp);
  return date.getHours();
}

function intervalLabel(hour) {
  return `${hour}:00-${hour + 1}:00`;
}

export default function App() {
  const [todayIntake, setTodayIntake] = useState(0);
  const [drinkEvents, setDrinkEvents] = useState([]);
  const [history, setHistory] = useState({});
  const [remindersResponded, setRemindersResponded] = useState(0);
  const [autoRemindersEnabled, setAutoRemindersEnabled] = useState(true);
  const [nextReminder, setNextReminder] = useState(null);
  const reminderIntervalRef = useRef(null);

  useEffect(() => {
    loadData();
    requestNotificationPermission();
  }, []);

  useEffect(() => {
    const todayKey = getDateKey();
    const currentDay = history[todayKey];
    setTodayIntake(currentDay?.total || 0);
    setDrinkEvents(currentDay?.events || []);
  }, [history]);

  useEffect(() => {
    if (autoRemindersEnabled) {
      scheduleDailyReminders();
    } else {
      clearScheduledReminders();
    }
    return clearScheduledReminders;
  }, [autoRemindersEnabled]);

  async function requestNotificationPermission() {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      await Notifications.requestPermissionsAsync();
    }
  }

  async function loadData() {
    try {
      const savedHistory = await AsyncStorage.getItem(STORAGE_KEY);
      const savedReminders = await AsyncStorage.getItem(REMINDERS_KEY);
      if (savedHistory) {
        setHistory(JSON.parse(savedHistory));
      }
      if (savedReminders) {
        setRemindersResponded(Number(savedReminders));
      }
    } catch (error) {
      console.warn('Error loading hydration data', error);
    }
  }

  async function persistHistory(updatedHistory) {
    setHistory(updatedHistory);
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updatedHistory));
  }

  async function persistReminderCount(count) {
    setRemindersResponded(count);
    await AsyncStorage.setItem(REMINDERS_KEY, String(count));
  }

  async function addDrink(amountMl) {
    const timestamp = new Date().toISOString();
    const todayKey = getDateKey();
    const currentDay = history[todayKey] || { total: 0, events: [] };
    const updatedDay = {
      total: currentDay.total + amountMl,
      events: [...currentDay.events, { amountMl, timestamp }]
    };
    const updatedHistory = { ...history, [todayKey]: updatedDay };
    await persistHistory(updatedHistory);
  }

  function computeDailyProgress(total) {
    return Math.min(100, Math.round((total / DAILY_TARGET_ML) * 100));
  }

  function buildWeeklyChart() {
    const today = new Date();
    const labels = [];
    const values = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const date = new Date(today);
      date.setDate(today.getDate() - offset);
      const key = getDateKey(date);
      labels.push(date.toLocaleDateString(undefined, { weekday: 'short' }));
      values.push(history[key]?.total || 0);
    }
    return { labels, values };
  }

  function computeWeeklySummary() {
    const keys = Object.keys(history).sort();
    const totals = keys.map(key => history[key].total);
    const succeeded = totals.filter(total => total >= DAILY_TARGET_ML).length;
    const average = totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length) : 0;
    return { daysTracked: totals.length, succeeded, average };
  }

  function computeTimeIntervals(events) {
    const buckets = {};
    for (let hour = 7; hour <= 20; hour += 1) {
      buckets[hour] = 0;
    }
    events.forEach((event) => {
      const hour = normalizeHour(event.timestamp);
      if (hour >= 7 && hour <= 20) {
        buckets[hour] += 1;
      }
    });
    return Object.entries(buckets).map(([hour, count]) => ({ label: intervalLabel(Number(hour)), count }));
  }

  function scheduleDailyReminders() {
    clearScheduledReminders();
    if (!autoRemindersEnabled) {
      return;
    }
    const now = new Date();
    const firstReminder = new Date(now);
    firstReminder.setHours(9, 0, 0, 0);
    if (now > firstReminder) {
      firstReminder.setHours(now.getHours() + 1, 0, 0, 0);
    }
    if (firstReminder.getHours() > 20) {
      return;
    }
    reminderIntervalRef.current = setInterval(async () => {
      const next = new Date();
      const hour = next.getHours();
      if (hour >= 7 && hour <= 20) {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: 'Hydration reminder',
            body: 'Time to drink a glass of water and stay on track for 1.5L today.',
          },
          trigger: null,
        });
        setNextReminder(new Date().toLocaleTimeString());
      }
    }, 1000 * 60 * 60);
  }

  function clearScheduledReminders() {
    if (reminderIntervalRef.current) {
      clearInterval(reminderIntervalRef.current);
      reminderIntervalRef.current = null;
    }
  }

  const summary = computeWeeklySummary();
  const chartData = buildWeeklyChart();
  const intervalData = computeTimeIntervals(drinkEvents);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Hydration Monitor</Text>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Today</Text>
          <Text style={styles.metric}>Total consumed: {todayIntake} ml</Text>
          <Text style={styles.metric}>Progress: {computeDailyProgress(todayIntake)}%</Text>
          <View style={styles.progressBarBackground}>
            <View style={[styles.progressBarFill, { width: `${computeDailyProgress(todayIntake)}%` }]} />
          </View>
          <Text style={styles.metric}>Goal: 1.5 L (1500 ml)</Text>
          <Text style={styles.metric}>Reminders responded: {remindersResponded}</Text>
          <Text style={styles.metric}>Next auto-reminder: {nextReminder || 'Scheduled hourly between 7 and 20'}</Text>
          <View style={styles.buttonRow}>
            {[150, 250, 350].map((amount) => (
              <TouchableOpacity key={amount} style={styles.tankButton} onPress={() => addDrink(amount)}>
                <Text style={styles.buttonText}>+{amount} ml</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Button
            title={autoRemindersEnabled ? 'Disable Auto Reminders' : 'Enable Auto Reminders'}
            onPress={() => setAutoRemindersEnabled(!autoRemindersEnabled)}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Daily intake summary</Text>
          <Text style={styles.metric}>Days tracked: {summary.daysTracked}</Text>
          <Text style={styles.metric}>Weekly average: {summary.average} ml</Text>
          <Text style={styles.metric}>Hydration goals met: {summary.succeeded} / 7</Text>
          <Text style={styles.metric}>Current day: {todayIntake >= DAILY_TARGET_ML ? 'Achieved' : 'Missed / In progress'}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Weekly progress chart</Text>
          <BarChart
            data={{ labels: chartData.labels, datasets: [{ data: chartData.values }] }}
            width={Dimensions.get('window').width - 32}
            height={220}
            yAxisSuffix="ml"
            chartConfig={chartConfig}
            style={styles.chart}
            fromZero
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Time intervals consumed most frequently</Text>
          {intervalData.map((item) => (
            <View key={item.label} style={styles.intervalRow}>
              <Text style={styles.intervalLabel}>{item.label}</Text>
              <Text style={styles.intervalCount}>{item.count} drinks</Text>
            </View>
          ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Response report</Text>
          <Button
            title="Log reminder response"
            onPress={() => persistReminderCount(remindersResponded + 1)}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const chartConfig = {
  backgroundGradientFrom: '#f5faff',
  backgroundGradientTo: '#eff9ff',
  decimalPlaces: 0,
  color: (opacity = 1) => `rgba(18, 110, 205, ${opacity})`,
  labelColor: (opacity = 1) => `rgba(60, 60, 60, ${opacity})`,
  style: {
    borderRadius: 16,
  },
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#eef6ff',
  },
  content: {
    padding: 16,
    paddingBottom: 48,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    marginBottom: 16,
    color: '#1241a3',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 12,
    color: '#0f3763',
  },
  metric: {
    fontSize: 16,
    marginBottom: 8,
    color: '#344054',
  },
  progressBarBackground: {
    height: 16,
    backgroundColor: '#e2e8f0',
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 12,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#28a745',
  },
  buttonRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  tankButton: {
    backgroundColor: '#2563eb',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  buttonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  chart: {
    borderRadius: 16,
    marginVertical: 8,
  },
  intervalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  intervalLabel: {
    color: '#1f2937',
    fontSize: 15,
  },
  intervalCount: {
    color: '#0f172a',
    fontWeight: '700',
  },
});
