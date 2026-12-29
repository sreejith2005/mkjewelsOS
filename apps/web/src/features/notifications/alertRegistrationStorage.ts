export const PHONE_ALERT_REGISTRATION_KEY = "jewelos.phoneAlerts";
export const BROWSER_ALERT_REGISTRATION_KEY = "jewelos.browserAlerts";

/** A new sign-in must register again even if the device was revoked remotely. */
export function forgetAlertRegistrations(): void {
  try {
    window.localStorage.removeItem(PHONE_ALERT_REGISTRATION_KEY);
    window.localStorage.removeItem(BROWSER_ALERT_REGISTRATION_KEY);
  } catch { /* The current browser may have storage disabled. */ }
}
