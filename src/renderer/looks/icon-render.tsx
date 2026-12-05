import type { ReactNode } from 'react';

/** Draws an icon by name at `size` px in `colour`. The modal takes it as a prop (App passes `renderLookIcon`; tests pass a stub). */
export type RenderIcon = (name: string, size: number, colour: string) => ReactNode;
