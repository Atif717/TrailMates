export async function requestTeamNotifications() {
  if (!('Notification' in window)) {
    throw new Error('This browser does not support notifications.');
  }
  if (Notification.permission === 'denied') {
    throw new Error('Notifications are blocked by your browser. Enable them in this site’s browser settings.');
  }
  if (Notification.permission === 'granted') return true;
  return (await Notification.requestPermission()) === 'granted';
}

export async function notifyTeamActivity({ title, body, tag }) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const options = {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag,
    data: { url: '/' }
  };
  if ('serviceWorker' in navigator) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      await registration.showNotification(title, options);
      return true;
    }
  }
  new Notification(title, options);
  return true;
}
