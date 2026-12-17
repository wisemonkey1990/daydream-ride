const KEY = 'dr-settings';
const DEFAULTS = { music: 0.7, sfx: 0.8, quality: /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'medium' : 'high', paint: true, ao: true, bloom: true, shadows: true, shake: true, speedlines: true, fps: false, orbit: false, autoCenter: true };
export const settings = { ...DEFAULTS };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}'));
} catch (e) {}
export function saveSettings() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch (e) {}
}
export function resetSettings() {
  Object.assign(settings, DEFAULTS);
  saveSettings();
}
