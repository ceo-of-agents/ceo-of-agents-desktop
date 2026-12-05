import { DynamicIcon, type IconName } from 'lucide-react/dynamic';
import type { ReactNode } from 'react';

/** Draws a Lucide icon by name at `size` px in `colour` (stroke 1.75). Loaded on demand. Swappable: the modal takes `renderIcon`. */
export type RenderIcon = (name: string, size: number, colour: string) => ReactNode;

export const defaultRenderIcon: RenderIcon = (name, size, colour) => <DynamicIcon name={name as IconName} size={size} color={colour} strokeWidth={1.75} aria-hidden="true" />;
