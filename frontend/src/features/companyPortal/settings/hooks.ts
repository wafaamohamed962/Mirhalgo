import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { errorKey } from '../../../lib/apiClient';
import { companyKeys } from '../../../services/api/companyQueries';

/** A save mutation: toast, refresh the company queries (and `extraKeys`). */
export function useSave<TInput, TResult>(
  mutationFn: (input: TInput) => Promise<TResult>,
  {
    success = 'companyPortal.settings.saved',
    onDone,
  }: { success?: string; onDone?: (r: TResult) => void } = {},
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (result) => {
      toast.success(t(success));
      await queryClient.invalidateQueries({ queryKey: companyKeys.all });
      onDone?.(result);
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
}

/** Field error text from a react-hook-form error (an i18n key). */
export function useFieldError() {
  const { t } = useTranslation();
  return (error: { message?: unknown } | undefined) =>
    error?.message ? t(String(error.message)) : undefined;
}
