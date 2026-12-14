/*
  The admin window's pages: which component each route shows, and the sidebar's entries.
  A page component takes { params } (RouteParams: e.g. { id: 12 } for one shift) and draws everything below the
  sidebar, starting with <Page><PageHeader …/>…</Page>. To open a page: useStore((s) => s.navigate)('shift', { id }).
*/
import {
  Activity,
  AppWindow,
  CalendarClock,
  Layers,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { AdminPage, RouteParams } from '../../lib/store';
import { Account } from '../Account';
import { Admins } from './Admins';
import { Apps } from './Apps';
import { Chatters } from './Chatters';
import { Live } from './Live';
import { Settings } from './Settings';
import { Shift } from './Shift';
import { Shifts } from './Shifts';
import { Teams } from './Teams';
import { Violation } from './Violation';
import { Violations } from './Violations';

export interface PageProps {
  params: RouteParams;
}

export const ADMIN_PAGES: Record<AdminPage, ComponentType<PageProps>> = {
  live: Live,
  violations: Violations,
  violation: Violation,
  shifts: Shifts,
  shift: Shift,
  chatters: Chatters,
  teams: Teams,
  apps: Apps,
  admins: Admins,
  settings: Settings,
  account: () => <Account />,
};

export interface NavEntry {
  page: AdminPage;
  label: string;
  icon: LucideIcon;
  /** Detail pages that light up this entry (a violation → Violations). */
  also?: AdminPage[];
  /** Only the Head Admin sees it. */
  headOnly?: boolean;
}

export const NAV: NavEntry[] = [
  { page: 'live', label: 'Live', icon: Activity },
  { page: 'violations', label: 'Violations', icon: ShieldAlert, also: ['violation'] },
  { page: 'shifts', label: 'Shifts', icon: CalendarClock, also: ['shift'] },
  { page: 'chatters', label: 'Chatters', icon: Users },
  { page: 'teams', label: 'Teams', icon: Layers },
  { page: 'apps', label: 'Apps & sites', icon: AppWindow },
  { page: 'admins', label: 'Admins', icon: ShieldCheck, headOnly: true },
  { page: 'settings', label: 'Settings', icon: SettingsIcon },
];
