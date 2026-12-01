import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CompanyRequestDetails } from '@mirhalgo/shared';
import { companyKeys } from '../../services/api/companyQueries';

/**
 * Opening a request marks it as viewed on the server (MW_005 spec §4.2): refresh the lists
 * that show "New" (requests + the overview), once.
 */
export function useRefreshListsWhenOpened(details: CompanyRequestDetails | undefined) {
  const queryClient = useQueryClient();
  const wasNew = details?.isNew;
  useEffect(() => {
    if (!wasNew) return;
    void queryClient.invalidateQueries({ queryKey: companyKeys.requests, exact: true });
    void queryClient.invalidateQueries({ queryKey: ['company', 'dashboard'] });
  }, [queryClient, wasNew]);
}
