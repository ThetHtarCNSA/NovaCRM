'use client';

import { useTranslations } from 'next-intl';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { GearIcon } from '@/components/ui/icons';
import { Link } from '@/i18n/navigation';
import { SETUP_PATH } from '@/lib/auth-paths';

/**
 * ⚙ button of the header (Salesforce: Setup is in the gear menu, not a tab).
 * Rendered for admin profiles only; /setup and the Setup APIs check the
 * profile on their own. A menu, so more items can be added later.
 */
export function SetupMenu() {
  const t = useTranslations('Header');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('setupMenu')}
        title={t('setupMenu')}
        data-testid="setup-menu-button"
        className="flex size-8 items-center justify-center rounded-full text-white transition-colors outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white data-[state=open]:bg-white/20"
      >
        <GearIcon className="size-5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link href={SETUP_PATH} data-testid="setup-menu-setup">
            <GearIcon className="text-muted-foreground" />
            {t('setup')}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
