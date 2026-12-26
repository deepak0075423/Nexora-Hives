/**
 * Alerts — reached from the dashboard tiles and from Profile.
 *
 * Same mailbox as the Notifications tab, so it is the same screen rather than a
 * second copy to keep in step. See components/notifications/NotificationsScreen.
 */
import React from 'react';
import { Stack } from 'expo-router';
import NotificationsScreen from '@/components/notifications/NotificationsScreen';

export default function Alerts() {
  return (
    <>
      {/* The page has a heading of its own; the bar above it read "alerts", this file's name. */}
      <Stack.Screen options={{ title: '' }} />
      <NotificationsScreen />
    </>
  );
}
