export const GENERATED_FILE: string;
export interface IconList {
  version: string;
  names: string[];
  aliases: Record<string, string>;
  deprecated: string[];
}
export function computeIconList(root?: string): IconList;
export function renderGenerated(list: IconList): string;
