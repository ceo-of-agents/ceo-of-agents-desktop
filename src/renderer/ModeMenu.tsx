import { useEffect, useState } from 'react';
import { Button, Icon, Menu, type MenuEntry } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { PermissionMode } from '../shared/types';
import { PERMISSION_MODES, chatModeShown } from './logic';

/**
 * The permission mode in the composer footer: the design system's Menu from a quiet button, like the model picker beside
 * it. It only reports the choice (the current mode too); the chat decides what it does.
 */
export function ModeMenu({ mode, disabled, onChoose }: { mode: PermissionMode; disabled: boolean; onChoose(mode: PermissionMode): void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const label = t('thread.mode.label');
  const items: MenuEntry[] = [
    {
      id: 'modes',
      group: label,
      items: PERMISSION_MODES.map((m) => ({
        id: m,
        label: t(`settings.mode.${m}`),
        description: t(`settings.mode.${m}.hint`),
        mark: m === 'auto' ? t('settings.mode.recommended') : undefined,
        checked: m === mode,
        onSelect: () => onChoose(m),
      })),
    },
  ];

  return (
    <Menu
      label={label}
      items={items}
      open={open && !disabled}
      onOpenChange={setOpen}
      align="end"
      placement="above"
      width="md"
      trigger={
        <Button variant="quiet" size="sm" disabled={disabled}>
          {chatModeShown(mode)}
          <Icon name="chevron-down" size={12} className="mode-menu-chevron" />
        </Button>
      }
    />
  );
}
