/**
 * Whether the first-run journey was already shown on this device. It belongs to the installation, as the owner asked
 * ("whenever anybody installs the app"), so it is kept on the device and not with the account: a new phone shows it
 * again, once. Where nothing can be kept (private mode) it counts as seen, so it can never come back on every start.
 */
const WELCOME = "jewelos.welcome.v1";
const tourKey = (profileId: string) => `jewelos.tour.v1.${profileId}`;

const read = (key: string) => { try { return window.localStorage.getItem(key) === "1"; } catch { return true; } };
const write = (key: string) => { try { window.localStorage.setItem(key, "1"); } catch { /* counts as seen */ } };

export const welcomeSeen = () => read(WELCOME);
export const markWelcomeSeen = () => write(WELCOME);
export const tourSeen = (profileId: string) => read(tourKey(profileId));
export const markTourSeen = (profileId: string) => { write(tourKey(profileId)); write(WELCOME); };
