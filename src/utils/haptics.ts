import { Platform, Vibration } from 'react-native';

/**
 * Lightweight tactile feedback using React Native's built-in Vibration API
 * so it works across existing builds without extra native module changes.
 */
export const triggerLightHaptic = () => {
  if (Platform.OS === 'web') return;
  try {
    Vibration.vibrate(10);
  } catch {}
};

export const triggerSuccessHaptic = () => {
  if (Platform.OS === 'web') return;
  try {
    Vibration.vibrate(18);
  } catch {}
};

export const triggerWarningHaptic = () => {
  if (Platform.OS === 'web') return;
  try {
    Vibration.vibrate([0, 14, 40, 14]);
  } catch {}
};
