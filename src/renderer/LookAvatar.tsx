import { useState, type MouseEvent } from 'react';
import { CUSTOM_DEFAULT, resolveLook, type LookTarget, type ResolvedLook } from '../shared/looks';
import { lookProblemText } from '../shared/look-texts';
import { LookIcon, useLookIcon } from './look-icon';
import { useLooksContext } from './look-context';
import { useLookPicture } from './look-picture-cache';
import { Tooltip } from './ui/Tooltip';

export type LookAvatarSize = 20 | 24 | 28 | 96;

/** The glyph is about 0.57 of the tile (spec section 3). */
export const GLYPH_SIZE: Readonly<Record<LookAvatarSize, number>> = { 96: 56, 28: 16, 24: 14, 20: 12 };

export interface LookAvatarProps {
  /** What to draw (`ResolvedLook`); null or undefined: initials of `name` on the neutral default. */
  look: ResolvedLook | null | undefined;
  /** The display name: the accessible name, and the initials when there is no look. */
  name: string;
  size: LookAvatarSize;
  /** Whose look it is. The CEO and the chief of staff are circles; a department (or no target) a rounded square. With a target, and an app around it, the avatar is a button that opens the look modal. */
  target?: LookTarget;
  /** The shape when there is no target (the modal's preview). */
  shape?: 'square' | 'circle';
  /** Not a button even with a target (inside another control). */
  plain?: boolean;
  /** Tab order of the button; -1 inside the org chart, whose tree is one tab stop. */
  tabIndex?: number;
  className?: string;
}

const subjectOf = (target: LookTarget | undefined, shape: 'square' | 'circle' | undefined): 'ceo' | 'cos' | 'department' =>
  target ? (target.kind === 'department' ? 'department' : target.kind) : shape === 'circle' ? 'cos' : 'department';

/**
 * A look as a tile (the one avatar of every surface): picture, else icon, else initials, on the look's colour, in the
 * glyph colour. Sizes 96, 28, 24 and 20 px. A department is a rounded square with a 1 px border; the CEO and the chief of
 * staff are circles. A picture shows on the colour while it loads and falls back to the icon or the initials when it fails,
 * with no change of size. An icon that is still loading holds its space in the colour, never initials. A look with problems
 * carries a small attention dot at the top right whose tooltip says what is wrong.
 */
export function LookAvatar({ look, name, size, target, shape, plain, tabIndex, className }: LookAvatarProps) {
  const { orgId, openLook } = useLooksContext();
  const subject = subjectOf(target, shape);
  const resolved = look ?? resolveLook({ subject, name, entry: null, roleDefault: CUSTOM_DEFAULT, picture: null });
  const picture = useLookPicture(orgId, resolved.kind === 'picture' ? target : undefined, resolved.pictureStamp);
  const [badImage, setBadImage] = useState<string | null>(null);
  const icon = useLookIcon(resolved.icon);

  const showImage = resolved.kind === 'picture' && typeof picture === 'string' && badImage !== picture;
  // While a picture is on its way (and has not failed) the face is just the colour: no icon flashes before the picture.
  const waitingForPicture = resolved.kind === 'picture' && picture === undefined;
  const glyph = GLYPH_SIZE[size];
  let content: React.ReactNode = null;
  if (showImage) content = <img className="la-img" src={picture} alt="" draggable={false} onError={() => setBadImage(picture)} />;
  else if (waitingForPicture) content = null;
  else if (resolved.icon && !icon.failed) content = <LookIcon name={resolved.icon} size={glyph} />;
  else content = resolved.initials;

  const problem = resolved.problems.length > 0 ? resolved.problems.map(lookProblemText).join('; ') : '';
  const classes = `look-avatar ${subject === 'department' ? 'sq' : 'ci'} s${size}${className ? ` ${className}` : ''}`;
  const face = (
    <>
      <span className="la-face" style={{ background: resolved.fill, color: resolved.glyphColour }} aria-hidden="true">
        {content}
      </span>
      {problem && <span className="la-dot" aria-hidden="true" data-problem="" />}
    </>
  );
  const common = { 'aria-description': problem || undefined } as const;

  let el: React.ReactElement;
  if (target && openLook && !plain) {
    el = (
      <button
        type="button"
        className={classes}
        aria-label={name}
        tabIndex={tabIndex}
        data-look-target={target.kind === 'department' ? target.id : target.kind}
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          openLook(target);
        }}
        {...common}
      >
        {face}
      </button>
    );
  } else {
    el = (
      <span className={classes} role="img" aria-label={name} {...common}>
        {face}
      </span>
    );
  }
  return problem ? <Tooltip label={problem}>{el}</Tooltip> : el;
}
