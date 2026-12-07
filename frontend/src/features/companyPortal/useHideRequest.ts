import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { errorKey } from '../../lib/apiClient';
import { companyApi } from '../../services/api/company';
import { companyKeys } from '../../services/api/companyQueries';

/** "Not interested" (hide) or "Restore", shared by this page and the Overview. */
export function useHideRequest() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      companyApi.hideRequest(id, hidden),
    onSuccess: async ({ id, hidden }) => {
      toast.success(
        t(hidden ? 'companyPortal.requests.hidden' : 'companyPortal.requests.restored', { id }),
      );
      await queryClient.invalidateQueries({ queryKey: companyKeys.all });
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
}
