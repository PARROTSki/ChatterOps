import { LogOut } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ConfirmDialog, toast } from '../../components';
import { signOut } from '../../lib/session';
import { appStore } from '../../lib/store';
import { clockOut } from './actions';

/**
 * Signing out, with a question first when a chatter is still clocked in (monitoring would stop).
 * Returns the function to call and the dialog to render.
 */
export function useSignOutFlow(): { requestSignOut: () => void; dialog: ReactNode } {
  const [confirm, setConfirm] = useState(false);
  const requestSignOut = () => {
    const { session, monitor } = appStore.getState();
    if (session?.me?.role === 'chatter' && monitor?.chatter?.shift) setConfirm(true);
    else void signOut();
  };
  const dialog = (
    <ConfirmDialog
      open={confirm}
      onClose={() => setConfirm(false)}
      icon={LogOut}
      tone="danger"
      title="You’re still clocked in"
      body="Clock out before signing out? If you only sign out, ChatterOps stops checking and the admins see your app as not reporting."
      confirmLabel="Clock out and sign out"
      onConfirm={async () => {
        const problem = await clockOut();
        if (problem) {
          // Still clocked in: the question stays open, with why (the chatter can try again or sign out anyway).
          toast.error('Couldn’t clock you out', problem);
          return false;
        }
        await signOut();
      }}
      extra={{ label: 'Sign out anyway', onClick: () => signOut() }}
    />
  );
  return { requestSignOut, dialog };
}
