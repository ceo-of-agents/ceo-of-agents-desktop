// The words of the look features: problems, hints, contrast. Pure; the strings are in `strings/en.json` (`looks.*`).
import { formatContrast, type HueHint, type LookProblem, type LooksFileProblem } from './looks';
import { t } from './strings';

/** One entry problem as a sentence, for a tooltip or a menu: `Look problem: unknown icon "cod"`. */
export const lookProblemText = (p: LookProblem): string => t(`looks.problem.${p.code}`, { value: p.value ?? '' });

/** One file-level problem or note as a sentence. */
export const lookFileProblemText = (p: LooksFileProblem): string => t(`looks.file.${p.code}`);

/** The soft hint for a custom colour near a colour the app uses; `looks.colour.hint` filled with who or what uses it. */
export const hueHintText = (hint: HueHint): string => t('looks.colour.hint', { what: t(`looks.colour.hint.${hint}`) });

/** `Icon contrast 7.0:1`. */
export const contrastText = (ratio: number): string => t('looks.colour.contrast', { ratio: formatContrast(ratio) });
