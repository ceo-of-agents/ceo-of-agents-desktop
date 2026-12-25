// The values of the placeholders that name a button, each from the string key the button itself uses.
// Functions, so a change of language is followed. Used where two or more places show the same texts.
import { t } from './strings';

/** "Check again" under the Get ready screen and the banner of an open org. */
export const checkAgainVars = () => ({ check: t('prereq.checkAgain') });

/** A failed add-on step: the setup screen and the top bar do not have the same buttons. */
export const pluginErrorVars = (shownIn: 'setup' | 'topBar'): Record<string, string> =>
  shownIn === 'topBar' ? { retry: t('plugin.retry') } : { retry: t('prereq.plugin.tryAgain'), copy: t('prereq.plugin.copyDetails') };

/** A failed sign-in: the sign-in button then reads as a retry. */
export const signInErrorVars = () => ({ retry: t('prereq.signIn.again') });
