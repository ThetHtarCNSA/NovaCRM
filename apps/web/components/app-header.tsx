import type { AuthMe } from '@novacrm/shared';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { HOME_PATH } from '@/lib/auth-paths';
import { displayName, userInitials } from '@/lib/user-name';
import { GlobalSearch } from './search/global-search';
import { LocaleSwitch } from './locale-switch';
import { LogoutButton } from './logout-button';
import { SetupMenu } from './setup-menu';

type Props = {
  user: AuthMe['user'];
  /** Admin profiles get the ⚙ Setup menu (the API also refuses others with 403). */
  isAdmin: boolean;
};

/** Top bar of every signed-in page (prototype: "Enterprise Classic" header). */
export function AppHeader({ user, isAdmin }: Props) {
  const t = useTranslations('Header');
  const name = displayName(user);

  return (
    <header className="flex flex-wrap items-center gap-x-[18px] gap-y-2.5 bg-primary px-5 py-2.5 text-primary-foreground">
      <Link
        href={HOME_PATH}
        aria-label={t('homeLink')}
        className="flex items-center gap-2 text-lg font-bold text-white"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-7 items-center justify-center rounded-md bg-white text-sm text-primary"
        >
          N
        </span>
        NovaCRM
      </Link>
      <GlobalSearch />
      <div className="grow" />
      <LocaleSwitch variant="dark" />
      {isAdmin && <SetupMenu />}
      <span
        role="img"
        aria-label={t('signedInAs', { name })}
        title={name}
        data-testid="user-initials"
        className="flex size-8 items-center justify-center rounded-full bg-white text-xs font-bold text-primary"
      >
        {userInitials(user)}
      </span>
      <LogoutButton />
    </header>
  );
}
