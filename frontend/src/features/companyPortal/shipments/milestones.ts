import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { MilestoneDefinition, ServiceCategory } from '@mirhalgo/shared';

/*
 * Milestone names (MW_006 §4.2): the lists live in the `shipment_milestones` reference table,
 * readable by anyone (RLS: active rows). Both portals read them once and name a code in the
 * current language.
 */

type Row = {
  category: ServiceCategory;
  code: string;
  position: number;
  label_ar: string;
  label_en: string;
};

async function loadMilestones(): Promise<Row[]> {
  const { supabase } = await import('../../../lib/supabase');
  const { data, error } = await supabase
    .from('shipment_milestones')
    .select('category, code, position, label_ar, label_en')
    .eq('active', true)
    .order('position');
  if (error) throw error;
  return (data ?? []) as Row[];
}

export const useMilestoneRows = () =>
  useQuery({
    queryKey: ['reference', 'milestones'],
    queryFn: loadMilestones,
    staleTime: 60 * 60 * 1000,
  });

/** "Departed origin" / "المغادرة من بلد المنشأ" for a category + code (the code if unknown). */
export function useMilestoneLabel() {
  const { i18n } = useTranslation();
  const rows = useMilestoneRows().data ?? [];
  return (category: ServiceCategory, code: string) => {
    const row = rows.find((r) => r.category === category && r.code === code);
    return row ? (i18n.language === 'ar' ? row.label_ar : row.label_en) : code;
  };
}

/** A definition from an API response in the current language. */
export function useMilestoneName() {
  const { i18n } = useTranslation();
  return (m: MilestoneDefinition) => (i18n.language === 'ar' ? m.labelAr : m.labelEn);
}
