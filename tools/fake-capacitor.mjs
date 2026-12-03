// A stand-in for @capacitor/core in tools/focus-reconcile-check.mjs.
export const phone = { actions: [], clears: true, asked: 0 };
export const Capacitor = { isNativePlatform: () => true };
export const registerPlugin = () => ({
  notificationActions: async () => {
    if (++phone.asked > 50) throw new Error('reconcile is looping');
    return { actions: [...phone.actions] };
  },
  acknowledgeNotificationActions: async ({ through }) => {
    if (phone.clears) phone.actions = phone.actions.filter((a) => a.id > through);
  },
});
