import { useTranslation } from 'react-i18next';

export function useRoleLabels() {
  const { t } = useTranslation('player');
  return {
    'Entry Fragger': t('role-entry', 'Entry Fragger'), 'Second Entry': t('role-second', 'Second Entry'),
    Support: t('role-support', 'Support'), Lurker: t('role-lurk', 'Lurker'), Anchor: t('role-anchor', 'Anchor'),
    Rotator: t('role-rotate', 'Rotator'), Flex: t('role-flex', 'Flex'), 'Bomb Carrier': t('role-carrier', 'Bomb Carrier'),
    AWPer: t('role-awp', 'AWPer'), Rifler: t('role-rifle', 'Rifler'),
  };
}
